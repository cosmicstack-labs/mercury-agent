import { describe, expect, it } from 'vitest';
import { synthesizeSpeech } from './speak.js';

const MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 1, 2, 3]);
const engine = { kind: 'openai' as const, label: 'OpenAI', apiKey: 'k' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const modelNotFound = () => json({ error: { message: 'model_not_found' } }, 404);

/** A fake fetch that records every request and answers speech or chat audio by the path. */
function recorder(handlers: { speech: (body: Record<string, unknown>) => Response; chat?: (body: Record<string, unknown>) => Response }) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url, body });
    if (url.endsWith('/chat/completions')) return handlers.chat ? handlers.chat(body) : modelNotFound();
    return handlers.speech(body);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

/**
 * The OpenAI speech default (#335): OpenAI retires gpt-4o-mini-tts and tts-1
 * on 2027-01-06, and the chat audio model is the speech output that outlives
 * them.
 */
describe('OpenAI speech', () => {
  it('reads through gpt-4o-mini-tts while that model is still served', async () => {
    const { calls, fetchImpl } = recorder({ speech: () => new Response(MP3) });
    expect(await synthesizeSpeech('Hello', engine, { fetch: fetchImpl })).toEqual(MP3);
    expect(calls.map((c) => c.body.model)).toEqual(['gpt-4o-mini-tts']);
    expect(calls[0].url).toBe('https://api.openai.com/v1/audio/speech');
  });

  it('once the speech models are refused, it reads the text through chat audio', async () => {
    const { calls, fetchImpl } = recorder({
      speech: modelNotFound,
      chat: () => json({ choices: [{ message: { audio: { data: Buffer.from(MP3).toString('base64') } } }] }),
    });
    expect(await synthesizeSpeech('Hello there.', engine, { fetch: fetchImpl })).toEqual(MP3);
    expect(calls.map((c) => c.body.model)).toEqual(['gpt-4o-mini-tts', 'tts-1', 'gpt-audio-1.5']);
    const chat = calls[2];
    expect(chat.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(chat.body.modalities).toEqual(['text', 'audio']);
    expect(chat.body.audio).toEqual({ voice: 'coral', format: 'mp3' });
    const messages = chat.body.messages as Array<{ role: string; content: string }>;
    expect(messages[0].role).toBe('developer');
    expect(messages[0].content).toContain('Read the user');
    expect(messages[0].content).toContain('aloud');
    expect(messages[1]).toEqual({ role: 'user', content: 'Hello there.' });
  });

  it('a voice note asks chat audio for opus, the same container it asks speech for', async () => {
    const { calls, fetchImpl } = recorder({
      speech: modelNotFound,
      chat: () => json({ choices: [{ message: { audio: { data: Buffer.from(MP3).toString('base64') } } }] }),
    });
    await synthesizeSpeech('Hi', engine, { fetch: fetchImpl, format: 'ogg' });
    expect(calls[0].body.response_format).toBe('opus');
    expect(calls[2].body.audio).toEqual({ voice: 'coral', format: 'opus' });
  });

  it('a mood carries over as words in the developer message', async () => {
    const { calls, fetchImpl } = recorder({
      speech: modelNotFound,
      chat: () => json({ choices: [{ message: { audio: { data: Buffer.from(MP3).toString('base64') } } }] }),
    });
    await synthesizeSpeech('Hi', engine, { fetch: fetchImpl, instructions: 'calm and warm' });
    const messages = calls[2].body.messages as Array<{ role: string; content: string }>;
    expect(messages[0].content).toContain('calm and warm');
  });

  it('an endpoint offering neither keeps the speech error, which says what it refused', async () => {
    const { fetchImpl } = recorder({ speech: modelNotFound, chat: () => json({ choices: [{ message: {} }] }) });
    await expect(synthesizeSpeech('Hi', engine, { fetch: fetchImpl })).rejects.toThrow('OpenAI: model_not_found');
  });

  it('a chosen model is asked for as it is, and never retried elsewhere', async () => {
    const { calls, fetchImpl } = recorder({ speech: (_b) => modelNotFound() });
    await expect(synthesizeSpeech('Hi', { ...engine, model: 'kokoro' }, { fetch: fetchImpl })).rejects.toThrow('OpenAI: model_not_found');
    expect(calls.map((c) => c.body.model)).toEqual(['kokoro']);
  });
});
