/**
 * A live voice call the server holds for a device that can't (the Apple Watch).
 *
 * watchOS lets an app keep a live connection to a voice model only inside a CallKit VoIP call,
 * which needs push (not available to every owner's signing team), but it always lets an app make
 * plain HTTP requests. So the call runs here: Mercury connects to the realtime voice (Gemini Live
 * or OpenAI Realtime, the engine, voice, instructions and tools of a phone call), and the watch
 * trades audio with it in small requests (POST /api/voice/relay/:id, about eight a second):
 * G.711 µ-law at 8 kHz both ways, phone-call quality in 8 kB/s, light enough for the watch's
 * Bluetooth link through the iPhone.
 *
 * The voice's tools run here too, as a phone runs them: `ask_mercury` sends the question to the
 * call's chat (a "Voice call · <time>" thread, as the owner's own message, through this server's
 * own API with the device's token) and returns the answer; an approval Mercury asks for during
 * the call is put to the owner out loud and answered with `answer_approval`, only on their own
 * words; `end_conversation` ends the call after the goodbye.
 */
import WebSocket from 'ws';
import { randomUUID } from 'node:crypto';
import { realtimeCallSetup } from '../web/api/mobile-voice.js';
import { getWebPort } from '../web/auth.js';
import { logger } from '../utils/logger.js';

/** JSON from the voice models and this server's own API, read field by field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped wire JSON, narrowed where read
type Wire = Record<string, any>;

// ---- audio ------------------------------------------------------------------

/** G.711 µ-law byte → 16-bit sample. */
export function ulawDecode(u: number): number {
  u = ~u & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const sample = (((mantissa << 3) + 0x84) << exponent) - 0x84;
  return sign ? -sample : sample;
}

/** 16-bit sample → G.711 µ-law byte. */
export function ulawEncode(sample: number): number {
  const BIAS = 0x84;
  const sign = sample < 0 ? 0x80 : 0;
  const s = Math.min(Math.abs(sample), 32635) + BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

/** µ-law at 8 kHz → 16-bit little-endian PCM at `rate` (linear interpolation). */
export function ulawToPcm(bytes: Uint8Array, rate: number): Buffer {
  const factor = rate / 8000;
  const n = Math.floor(bytes.length * factor);
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const pos = i / factor;
    const a = ulawDecode(bytes[Math.floor(pos)] ?? 0xff);
    const b = ulawDecode(bytes[Math.min(Math.floor(pos) + 1, bytes.length - 1)] ?? 0xff);
    const v = Math.round(a + (b - a) * (pos - Math.floor(pos)));
    out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
  }
  return out;
}

/** 16-bit little-endian PCM at `rate` → µ-law at 8 kHz (box-filtered decimation). */
export function pcmToUlaw(pcm: Buffer, rate: number): Buffer {
  const samples = Math.floor(pcm.length / 2);
  const step = rate / 8000;
  const n = Math.floor(samples / step);
  const out = Buffer.alloc(n);
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = from; j < to && j < samples; j++) sum += pcm.readInt16LE(j * 2);
    out[i] = ulawEncode(Math.round(sum / (to - from)));
  }
  return out;
}

// ---- the call -----------------------------------------------------------------

export type RelayState = 'connecting' | 'listening' | 'speaking' | 'working' | 'ended';

export interface RelayPoll {
  /** The voice's audio since the last poll, µ-law 8 kHz, base64. */
  audio: string;
  /** 'interrupted': drop what's still playing (the owner talked over Mercury). */
  events: string[];
  state: RelayState;
  /** What the owner said last, and what Mercury said last. */
  heard: string;
  said: string;
  /** Why the call ended, when it did. */
  ended?: string;
}

interface Pending { id: string; name: string }

const YES = /\b(yes|yeah|yep|sure|ok(ay)?|go ahead|do it|approve[d]?|please do|confirm(ed)?|allow( it)?)\b/i;

export class WatchRelay {
  readonly id = randomUUID();
  state: RelayState = 'connecting';
  private ws: WebSocket | null = null;
  private engine: 'gemini' | 'openai';
  private out: Buffer[] = [];
  private events: string[] = [];
  private heard = '';
  private said = '';
  private heardNow = '';
  private saidNow = '';
  private endedWhy: string | undefined;
  private lastPoll = Date.now();
  private waiters: Array<() => void> = [];
  private threadId: string | undefined;
  private readonly callId = randomUUID();
  private approval: { id: string; askedAt: number } | null = null;
  private lastUserAt = 0;
  private endAfterSpeech = false;
  private readonly calls = new Map<string, Pending>();
  private readonly startedAt = Date.now();

  constructor(private readonly token: string, setup: NonNullable<ReturnType<typeof realtimeCallSetup>>) {
    this.engine = setup.engine;
    this.connect(setup);
  }

  // -- the voice model --

  private connect(setup: NonNullable<ReturnType<typeof realtimeCallSetup>>): void {
    const greeting = '[The owner just called you from their Apple Watch. Greet them in a few words and ask what they need.]';
    if (setup.engine === 'gemini') {
      const ws = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(setup.apiKey)}`);
      this.ws = ws;
      ws.on('open', () => {
        this.send({ setup: {
          model: `models/${setup.model}`,
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: setup.voice } } } },
          systemInstruction: { parts: [{ text: `${setup.instructions}\n\nThe owner is talking to you through their Apple Watch.` }] },
          tools: [{ functionDeclarations: setup.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          // As a phone call: clear, sustained speech starts a turn; a short pause ends it.
          realtimeInputConfig: {
            automaticActivityDetection: { disabled: false, startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH', prefixPaddingMs: 100, silenceDurationMs: 600 },
            activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
          },
          contextWindowCompression: { slidingWindow: {} },
        } });
      });
      ws.on('message', (data) => this.onGemini(data.toString(), greeting));
    } else {
      const base = (setup.baseUrl ?? 'https://api.openai.com/v1').replace(/^http/, 'ws').replace(/\/$/, '');
      const ws = new WebSocket(`${base}/realtime?model=${encodeURIComponent(setup.model)}`, { headers: { Authorization: `Bearer ${setup.apiKey}` } });
      this.ws = ws;
      ws.on('open', () => {
        // µ-law 8 kHz both ways: the watch's own format, no conversion here.
        this.send({ type: 'session.update', session: {
          type: 'realtime', model: setup.model, instructions: `${setup.instructions}\n\nThe owner is talking to you through their Apple Watch.`,
          tools: setup.tools,
          audio: {
            input: { format: { type: 'audio/pcmu' }, turn_detection: { type: 'server_vad', interrupt_response: true, create_response: true }, transcription: { model: 'gpt-4o-mini-transcribe' } },
            output: { format: { type: 'audio/pcmu' }, voice: setup.voice },
          },
        } });
        this.instruct(greeting);
        this.state = 'listening';
      });
      ws.on('message', (data) => this.onOpenAI(data.toString()));
    }
    this.ws.on('error', (err) => { logger.warn({ err: err.message }, 'Watch call: voice connection error'); this.end(`couldn't reach the voice model (${err.message})`); });
    this.ws.on('close', (code, reason) => { if (this.state !== 'ended') this.end(reason.toString() || `the voice model closed the call (${code})`); });
  }

  private send(v: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(v));
  }

  private instruct(text: string): void {
    if (this.engine === 'gemini') this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } });
    else { this.send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } }); this.send({ type: 'response.create' }); }
  }

  private toolResult(id: string, output: string): void {
    if (this.engine === 'gemini') {
      const name = this.calls.get(id)?.name ?? '';
      this.send({ toolResponse: { functionResponses: [{ id, name, response: { result: output } }] } });
    } else {
      this.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: id, output } });
      this.send({ type: 'response.create' });
    }
    this.calls.delete(id);
  }

  private onGemini(text: string, greeting: string): void {
    let v: Wire;
    try { v = JSON.parse(text); } catch { return; }
    if (v.setupComplete) { this.state = 'listening'; this.instruct(greeting); return; }
    if (v.goAway) { this.end('the voice session reached its time limit'); return; }
    for (const c of v.toolCall?.functionCalls ?? []) this.tool(String(c.id ?? ''), String(c.name ?? ''), c.args ?? {});
    const sc = v.serverContent;
    if (!sc) return;
    if (sc.interrupted) this.interrupted();
    if (sc.inputTranscription?.text) { this.heardNow += sc.inputTranscription.text; this.lastUserAt = Date.now(); }
    if (sc.outputTranscription?.text) this.saidNow += sc.outputTranscription.text;
    for (const part of sc.modelTurn?.parts ?? []) {
      const d = part.inlineData?.data;
      if (typeof d === 'string') this.audio(pcmToUlaw(Buffer.from(d, 'base64'), 24_000));
    }
    if (sc.turnComplete) this.turnDone();
  }

  private onOpenAI(text: string): void {
    let v: Wire;
    try { v = JSON.parse(text); } catch { return; }
    switch (v.type) {
      case 'response.output_audio.delta': case 'response.audio.delta':
        this.audio(Buffer.from(String(v.delta ?? ''), 'base64')); break;
      case 'input_audio_buffer.speech_started': this.interrupted(); this.lastUserAt = Date.now(); break;
      case 'conversation.item.input_audio_transcription.completed': this.heardNow = String(v.transcript ?? ''); this.lastUserAt = Date.now(); break;
      case 'response.output_audio_transcript.done': case 'response.audio_transcript.done': this.saidNow = String(v.transcript ?? ''); break;
      case 'response.done': this.turnDone(); break;
      case 'response.function_call_arguments.done': {
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(String(v.arguments ?? '{}')); } catch { /* none */ }
        this.tool(String(v.call_id ?? ''), String(v.name ?? ''), args);
        break;
      }
      case 'error': logger.warn({ error: v.error }, 'Watch call: voice model error'); break;
    }
  }

  private audio(ulaw: Buffer): void {
    if (!ulaw.length) return;
    if (this.state === 'listening') this.state = 'speaking';
    this.out.push(ulaw);
    this.wake();
  }

  private interrupted(): void {
    this.out = [];
    this.events.push('interrupted');
    if (this.state === 'speaking') this.state = 'listening';
    this.wake();
  }

  private turnDone(): void {
    if (this.heardNow.trim()) this.heard = this.heardNow.trim();
    if (this.saidNow.trim()) this.said = this.saidNow.trim();
    this.heardNow = '';
    this.saidNow = '';
    if (this.state === 'speaking') this.state = 'listening';
    if (this.endAfterSpeech) setTimeout(() => this.end(), 2500);
    this.wake();
  }

  // -- tools --

  private tool(id: string, name: string, args: Record<string, unknown>): void {
    this.calls.set(id, { id, name });
    if (name === 'end_conversation' || name === 'end_call') {
      this.endAfterSpeech = true;
      this.toolResult(id, 'Goodbye said; the call ends now.');
      return;
    }
    if (name === 'answer_approval') {
      const a = this.approval;
      if (!a) { this.toolResult(id, 'No approval is waiting right now.'); return; }
      // Only the owner's own words count: a yes needs a yes in what they said since being asked.
      const yes = args.approved === true && this.lastUserAt > a.askedAt && YES.test(this.heardNow || this.heard);
      this.approval = null;
      void this.api('POST', `/api/chat/permission/${encodeURIComponent(a.id)}`, { action: yes ? 'yes' : 'no', targetId: this.threadId })
        .then(() => this.toolResult(id, yes ? 'Approved. Mercury is carrying on; tell the user briefly.' : 'Declined. Tell the user it won\'t be done.'))
        .catch((e) => this.toolResult(id, `Couldn't reach Mercury: ${(e as Error).message}`));
      return;
    }
    if (name === 'ask_mercury') {
      const q = String(args.question ?? '').trim();
      if (!q) { this.toolResult(id, 'No question was given: ask the user what they need, then call ask_mercury with a clear request.'); return; }
      this.state = 'working';
      this.events.push('working');
      this.wake();
      void this.ask(q).then((answer) => {
        if (this.state === 'ended') return;
        this.state = 'listening';
        this.toolResult(id, answer);
        this.wake();
      });
      return;
    }
    this.toolResult(id, `There's no tool called ${name}.`);
  }

  /** This server's own API, as the watch's device (its token), so it's the owner asking. */
  private async api(method: string, path: string, body?: unknown): Promise<Wire> {
    const res = await fetch(`http://127.0.0.1:${getWebPort()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const j = await res.json().catch(() => ({})) as Wire;
    if (!res.ok) throw new Error(String(j.error ?? `Mercury answered ${res.status}`));
    return j;
  }

  /** Ask Mercury in the call's chat and wait for the answer (approvals it asks for go to the owner out loud). */
  private async ask(question: string): Promise<string> {
    try {
      if (!this.threadId) this.threadId = String((await this.api('POST', '/api/chat/threads', {})).id);
      const thread = this.threadId;
      const before = new Set(((await this.api('GET', `/api/chat/threads/${thread}`)).messages ?? []).map((m: Wire) => m.id));
      await this.api('POST', '/api/chat/send', { content: question, sessionId: thread, voiceCall: this.callId });
      const asked = new Set<string>();
      const deadline = Date.now() + 300_000;
      while (Date.now() < deadline && this.state !== 'ended') {
        await new Promise((r) => setTimeout(r, 1000));
        const pending = (await this.api('GET', `/api/chat/pending?sessionId=${thread}`).catch(() => ({ prompts: [] }))).prompts ?? [];
        for (const p of pending) {
          if (p.type !== 'permission_request' || asked.has(p.id)) continue;
          asked.add(p.id);
          this.approval = { id: p.id, askedAt: Date.now() };
          const what = String(p.prompt ?? '').split('\n')[0].slice(0, 200);
          this.instruct(`[Approval request from Mercury: ${what}. Ask the user plainly whether to go ahead, wait for their answer, then call answer_approval.]`);
        }
        const messages = (await this.api('GET', `/api/chat/threads/${thread}`)).messages ?? [];
        const reply = [...messages].reverse().find((m: Wire) => m.role === 'assistant' && (m.kind ?? 'message') === 'message' && !before.has(m.id));
        if (reply?.content) return spoken(String(reply.content));
      }
      return "Mercury didn't answer in time. It will send the answer to the chat.";
    } catch (err) {
      return `Mercury couldn't do it: ${(err as Error).message}. Tell the user plainly.`;
    }
  }

  // -- the watch's side --

  /** Audio from the watch in, the voice's audio and news out. Waits up to `waitMs` for something to say. */
  async poll(ulaw: Uint8Array, waitMs = 200): Promise<RelayPoll> {
    this.lastPoll = Date.now();
    if (ulaw.length && this.state !== 'ended' && this.state !== 'connecting') {
      if (this.engine === 'gemini') this.send({ realtimeInput: { audio: { data: ulawToPcm(ulaw, 16_000).toString('base64'), mimeType: 'audio/pcm;rate=16000' } } });
      else this.send({ type: 'input_audio_buffer.append', audio: Buffer.from(ulaw).toString('base64') });
    }
    if (!this.out.length && !this.events.length && this.state !== 'ended') {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, waitMs);
        this.waiters.push(() => { clearTimeout(t); resolve(); });
      });
    }
    const audio = Buffer.concat(this.out).toString('base64');
    this.out = [];
    const events = this.events;
    this.events = [];
    return { audio, events, state: this.state, heard: (this.heardNow || this.heard).trim(), said: (this.saidNow || this.said).trim(), ...(this.endedWhy !== undefined ? { ended: this.endedWhy } : {}) };
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  end(why?: string): void {
    if (this.state === 'ended') return;
    this.state = 'ended';
    this.endedWhy = why ?? '';
    try { this.ws?.close(); } catch { /* gone */ }
    this.wake();
  }

  /** Nobody polled for a while (the watch went away), or the call ran too long. */
  stale(now = Date.now()): boolean {
    return now - this.lastPoll > 20_000 || now - this.startedAt > 30 * 60_000;
  }
}

/** What the voice reads of Mercury's answer: no code, links or tables; the rest stays in the chat. */
export function spoken(reply: string): string {
  let t = reply.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, ' ');
  t = t.split('\n').filter((l) => !l.trim().startsWith('|')).join('\n').replace(/[*_#>`]/g, '').trim();
  const cut = t.length > 1200;
  t = t.slice(0, 1200).trim() || 'Done.';
  return cut || t.length < reply.length * 0.8 ? `${t}\n[The links and details are in the user's Mercury chat: say you've put them there, don't read them out.]` : t;
}

// ---- the calls running now ----------------------------------------------------

const relays = new Map<string, WatchRelay>();

setInterval(() => {
  for (const [id, r] of relays) {
    if (r.state === 'ended' || r.stale()) { r.end('the watch went quiet'); relays.delete(id); }
  }
}, 5_000).unref();

export function startRelay(token: string, engine?: string): WatchRelay | { error: string } {
  const setup = realtimeCallSetup(engine);
  if (!setup) return { error: 'No live voice is set up. Add a Gemini or OpenAI key in Mercury\'s Settings › Voice.' };
  // One call per device at a time.
  for (const [id, r] of relays) if ((r as unknown as { token: string }).token === token) { r.end('a new call started'); relays.delete(id); }
  const r = new WatchRelay(token, setup);
  relays.set(r.id, r);
  return r;
}

export function relay(id: string): WatchRelay | undefined {
  return relays.get(id);
}

export function endRelay(id: string): void {
  relays.get(id)?.end();
  relays.delete(id);
}
