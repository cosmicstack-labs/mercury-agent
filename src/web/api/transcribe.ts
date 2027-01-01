import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { cloudUpload, deleteCloudUpload } from '../../cloud/files.js';
import { currentSpeechEngine, NO_SPEECH_SERVICE } from '../../plugins/speech-choice.js';
import { audioExtension, transcribeBytes } from '../../plugins/transcribe.js';

/**
 * Dictation for every client: speak instead of typing.
 *
 *   GET  /api/transcribe              { available, engine } — which speech service would be used
 *   POST /api/transcribe[?language=]  raw audio body (audio/webm, audio/mp4, …) → { text, engine }
 *   POST /api/transcribe/cloud { fileId, language? } → { text, engine }: Mercury Cloud's dictation
 *
 * Uses a service the owner already set up (the voice chosen in Settings →
 * Voice when it has a key, else OpenAI, Gemini, Deepgram or ElevenLabs). With none, 412 { needs: 'speech' } so the app can
 * say how to turn it on. Audio is sent once and not kept.
 */

const MAX_BYTES = 25 * 1024 * 1024;

type Fetch = typeof fetch;
let doFetch: Fetch | undefined;
/** Test seam. */
export function setTranscribeFetch(f: Fetch | undefined): void { doFetch = f; }

function engine() {
  return currentSpeechEngine('listen');
}

const transcribe = new Hono();

transcribe.get('/api/transcribe', (c) => {
  const e = engine();
  return c.json({ available: !!e, engine: e?.label ?? null });
});

transcribe.post('/api/transcribe', async (c) => {
  const e = engine();
  if (!e) {
    return c.json({ error: `Voice typing needs ${NO_SPEECH_SERVICE}`, needs: 'speech' }, 412);
  }
  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > MAX_BYTES) return c.json({ error: 'That recording is too long (over 25 MB). Keep dictation under about 20 minutes.' }, 413);
  const mime = (c.req.header('content-type') ?? 'audio/webm').toLowerCase();
  if (!mime.startsWith('audio/') && !mime.startsWith('video/webm') && mime !== 'application/octet-stream') {
    return c.json({ error: 'Send the recording as audio.' }, 415);
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return c.json({ error: 'That recording is too long (over 25 MB).' }, 413);
  const language = c.req.query('language');
  const lang = language && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language) ? language : undefined;
  try {
    const text = await transcribeBytes(bytes, mime, `dictation.${audioExtension(mime)}`, e, { fetch: doFetch, language: lang });
    return c.json({ text, engine: e.label });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message === 'nothing was recorded' ? "Didn't catch anything. Check the microphone and try again." : `Couldn't transcribe: ${message}`, engine: e.label }, 502);
  }
});

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const isAudio = (mime: string) => mime.startsWith('audio/') || mime.startsWith('video/webm');

/**
 * Dictation from Mercury Cloud chat. Its bridge carries JSON, so the recording
 * comes first through Cloud's file relay (saved under cloud-attachments) and
 * this transcribes that upload by its id, then deletes it either way: the
 * audio isn't kept. Only an upload from Cloud qualifies, never a file the
 * agent shared.
 */
transcribe.post('/api/transcribe/cloud', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { fileId?: unknown; language?: unknown };
  const fileId = typeof body.fileId === 'string' && /^[0-9a-f-]{36}$/i.test(body.fileId) ? body.fileId : null;
  if (!fileId) return c.json({ error: 'fileId is required.' }, 400);
  const upload = cloudUpload(fileId);
  if (!upload) return c.json({ error: 'That recording isn\'t on this computer any more. Record it again.' }, 404);
  try {
    const e = engine();
    if (!e) return c.json({ error: `Voice typing needs ${NO_SPEECH_SERVICE}`, needs: 'speech' }, 412);
    const mime = upload.mimeType.toLowerCase();
    if (!isAudio(mime)) return c.json({ error: 'Send the recording as audio.' }, 415);
    if (upload.size > MAX_BYTES) return c.json({ error: 'That recording is too long (over 25 MB).' }, 413);
    const bytes = new Uint8Array(await readFile(upload.path));
    const lang = typeof body.language === 'string' && LANGUAGE.test(body.language) ? body.language : undefined;
    try {
      const text = await transcribeBytes(bytes, mime, `dictation.${audioExtension(mime)}`, e, { fetch: doFetch, language: lang });
      return c.json({ text, engine: e.label });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message === 'nothing was recorded' ? "Didn't catch anything. Check the microphone and try again." : `Couldn't transcribe: ${message}`, engine: e.label }, 502);
    }
  } finally {
    await deleteCloudUpload(fileId);
  }
});

export default transcribe;
