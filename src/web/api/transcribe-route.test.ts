import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const home = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'DEEPGRAM_API_KEY', 'ELEVENLABS_API_KEY']) delete process.env[k];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-transcribe-'));
  fs.writeFileSync(path.join(dir, 'mercury.yaml'), 'identity:\n  owner: Test\n');
  process.env.MERCURY_HOME = dir;
  return dir;
});

import transcribe, { setTranscribeFetch } from './transcribe.js';

const audio = new Uint8Array(4000).fill(7);
const post = (body: Uint8Array = audio, type = 'audio/webm;codecs=opus', q = '') =>
  transcribe.request(`http://127.0.0.1/api/transcribe${q}`, { method: 'POST', headers: { 'Content-Type': type }, body });
const withOpenAI = () => writeFileSync(join(home, 'mercury.yaml'), [
  'identity:', '  owner: Test', 'providers:', '  openai:', '    name: openai', '    apiKey: sk-test-openai-000000000000', '    baseUrl: https://api.openai.com/v1', '    model: gpt-4o-mini', '    enabled: true', '',
].join('\n'));

afterEach(() => {
  setTranscribeFetch(undefined); delete process.env.DEEPGRAM_API_KEY; delete process.env.GEMINI_API_KEY;
  writeFileSync(join(home, 'mercury.yaml'), 'identity:\n  owner: Test\n');
});

describe('dictation', () => {
  it('with no speech service, says how to turn one on', async () => {
    expect(await (await transcribe.request('http://127.0.0.1/api/transcribe')).json()).toEqual({ available: false, engine: null });
    const res = await post();
    expect(res.status).toBe(412);
    expect(await res.json()).toMatchObject({ needs: 'speech' });
  });

  it('falls back to a Deepgram voice key', async () => {
    process.env.DEEPGRAM_API_KEY = 'dg-key';
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ results: { channels: [{ alternatives: [{ transcript: 'hello from deepgram' }] }] } }) });
    setTranscribeFetch(f as never);
    const body: unknown = await (await post()).json();
    expect(body).toEqual({ text: 'hello from deepgram', engine: 'Deepgram' });
    expect(f.mock.calls[0][0]).toContain('api.deepgram.com/v1/listen');
    expect(f.mock.calls[0][1].headers['Content-Type']).toBe('audio/webm');
  });

  it('prefers the OpenAI provider, sends the recording as a file, and passes the language', async () => {
    withOpenAI();
    process.env.DEEPGRAM_API_KEY = 'dg-key';
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ text: ' Remind me to call Heer. ' }) });
    setTranscribeFetch(f as never);
    const body: unknown = await (await post(audio, 'audio/mp4', '?language=en')).json();
    expect(body).toEqual({ text: 'Remind me to call Heer.', engine: 'OpenAI' });
    const form = f.mock.calls[0][1].body as FormData;
    expect(form.get('model')).toBe('gpt-4o-mini-transcribe');
    expect(form.get('language')).toBe('en');
    expect((form.get('file') as File).name).toBe('dictation.m4a');
  });

  it('a rejected key and an empty recording read plainly', async () => {
    withOpenAI();
    setTranscribeFetch(vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: { message: 'bad key' } }) }) as never);
    expect(await (await post()).json()).toMatchObject({ error: expect.stringMatching(/rejected the key/) });
    expect(await (await post(new Uint8Array(10))).json()).toMatchObject({ error: expect.stringMatching(/Didn't catch anything/) });
  });

  it('refuses non-audio bodies', async () => {
    withOpenAI();
    expect((await post(audio, 'application/json')).status).toBe(415);
  });

  it('listens with a Gemini key: the recording goes inline, the transcript comes back', async () => {
    process.env.GEMINI_API_KEY = 'gm-test-key';
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: ' Hello from Mercury \n' }] } }] }) });
    setTranscribeFetch(f as never);
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ text: 'Hello from Mercury', engine: 'Gemini' });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/models\/gemini-2\.5-flash-lite:generateContent$/);
    const part = JSON.parse(String(init.body)).contents[0].parts[0];
    expect(part.inlineData.mimeType).toBe('audio/webm');
    expect(Buffer.from(part.inlineData.data, 'base64')).toEqual(Buffer.from(audio));
  });

  it('a Gemini model that is busy or gone falls through to the next', async () => {
    process.env.GEMINI_API_KEY = 'gm-test-key';
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: { message: 'overloaded' } }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) });
    setTranscribeFetch(f as never);
    expect(await (await post()).json()).toMatchObject({ text: 'ok' });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('dictation from Mercury Cloud (an uploaded recording)', () => {
  const uploaded = async (bytes: Uint8Array = audio, mime = 'audio/webm') => {
    const { mkdirSync } = await import('node:fs');
    const { randomUUID } = await import('node:crypto');
    const { cloudAttachmentsDir, shareFileWithCloud } = await import('../../cloud/files.js');
    const dir = join(cloudAttachmentsDir(), randomUUID());
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'dictation.webm');
    writeFileSync(path, bytes);
    const ref = await shareFileWithCloud(path, mime, 'dictation.webm');
    return { id: ref!.id, path };
  };
  const postCloud = (body: unknown) => transcribe.request('http://127.0.0.1/api/transcribe/cloud', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('transcribes the upload, then deletes it', async () => {
    process.env.DEEPGRAM_API_KEY = 'dg-key';
    setTranscribeFetch(vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ results: { channels: [{ alternatives: [{ transcript: 'note to self' }] }] } }) }) as never);
    const { existsSync } = await import('node:fs');
    const { id, path } = await uploaded();
    const res = await postCloud({ fileId: id });
    expect(await res.json()).toEqual({ text: 'note to self', engine: 'Deepgram' });
    expect(existsSync(path)).toBe(false);
    expect((await postCloud({ fileId: id })).status).toBe(404);
  });

  it('deletes it with no speech service too, and says how to turn one on', async () => {
    const { existsSync } = await import('node:fs');
    const { id, path } = await uploaded();
    const res = await postCloud({ fileId: id });
    expect(res.status).toBe(412);
    expect(await res.json()).toMatchObject({ needs: 'speech' });
    expect(existsSync(path)).toBe(false);
  });

  it('never touches a file the agent shared, only an upload from Cloud', async () => {
    const { existsSync } = await import('node:fs');
    const { shareFileWithCloud } = await import('../../cloud/files.js');
    const own = join(home, 'voice-memo.webm');
    writeFileSync(own, audio);
    const ref = await shareFileWithCloud(own, 'audio/webm');
    expect((await postCloud({ fileId: ref!.id })).status).toBe(404);
    expect(existsSync(own)).toBe(true);
    expect((await postCloud({ fileId: '../../etc/passwd' })).status).toBe(400);
  });
});
