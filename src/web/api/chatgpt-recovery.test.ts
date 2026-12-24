import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

const home = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-chatgpt-'));
  delete process.env.ANTHROPIC_API_KEY;
  fs.writeFileSync(path.join(dir, 'mercury.yaml'), [
    'identity:',
    '  owner: Test',
    'providers:',
    '  default: chatgptWeb',
    '  chatgptWeb:',
    '    name: chatgptWeb',
    '    model: gpt-current',
    '    enabled: true',
  ].join('\n'));
  process.env.MERCURY_HOME = dir;
  return dir;
});

import {
  CHATGPT_OAUTH_TOKEN_URL, clearChatGPTSession, fetchWithChatGPTSession, loadChatGPTSession, saveChatGPTSession,
} from '../../auth/chatgpt-session.js';
import { ChatGPTWebProvider } from '../../providers/chatgpt-web.js';
import chat, { setCurrentProviderCallback } from './chat.js';
import providers from './providers.js';

const config = { name: 'chatgptWeb', model: 'gpt-current', enabled: true, apiKey: '', baseUrl: '' };
const original = {
  accountId: 'account', accessToken: 'old', refreshToken: 'original-refresh',
  authenticatedAt: '2026-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z',
};
const token = (id: string) => 'test.' + Buffer.from(JSON.stringify({ chatgpt_account_id: id })).toString('base64url') + '.test';
const renewed = () => Response.json({ access_token: token('account'), refresh_token: 'rotated' });
// The backend sometimes serves this JSON as text/plain before expiresAt.
const expired = (key = 'error') => new Response(JSON.stringify({ [key]: { code: 'token_expired' } }), { status: 401 });
const catalog = () => Response.json({ models: [{ slug: 'gpt-current' }, { slug: 'gpt-other' }] });
const stream = () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
const prompt = [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }];

async function picker(refresh = true) {
  const res = await chat.request('http://127.0.0.1/api/chat/models' + (refresh ? '?refresh=1' : ''));
  expect(res.status).toBe(200);
  const data = await res.json() as { providers: { name: string; model: string; available: boolean; isCurrent: boolean }[]; notices: string[] };
  return { rows: data.providers.filter(p => p.name === 'chatgptWeb'), notices: data.notices };
}

beforeEach(() => {
  saveChatGPTSession(original);
  setCurrentProviderCallback(() => ({ name: config.name, model: config.model }));
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(home, { recursive: true, force: true }));

it('renews once on early expiry, persists token rotation and caches the recovered list', async () => {
  const request = vi.fn().mockResolvedValueOnce(expired()).mockResolvedValueOnce(renewed()).mockResolvedValueOnce(catalog());
  vi.stubGlobal('fetch', request);
  const result = await picker();
  expect(result.notices).toEqual([]);
  expect(result.rows.map(row => row.model)).toEqual(['gpt-current', 'gpt-other']);
  expect(result.rows.every(row => row.available)).toBe(true);
  expect(await picker(false)).toEqual(result);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[1][0]).toBe(CHATGPT_OAUTH_TOKEN_URL);
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'original-refresh' });
  expect(request.mock.calls[2][1].headers.Authorization).toBe('Bearer ' + token('account'));
  expect(loadChatGPTSession()).toMatchObject({ refreshToken: 'rotated', authenticatedAt: original.authenticatedAt });
});

it('checks the dashboard connection with the account session even after a cached success', async () => {
  const request = vi.fn().mockResolvedValueOnce(catalog()).mockResolvedValueOnce(expired())
    .mockResolvedValueOnce(renewed()).mockResolvedValueOnce(catalog());
  vi.stubGlobal('fetch', request);
  await picker();
  const res = await providers.request('http://127.0.0.1/api/providers/chatgptWeb/test', { method: 'POST' });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    success: true, recommendedModel: 'gpt-current', models: ['gpt-current', 'gpt-other'],
  });
  expect(request).toHaveBeenCalledTimes(4);
  expect(loadChatGPTSession()?.refreshToken).toBe('rotated');
});

it.each(['signed out', 'network failure'])('shows account errors outside hidden desktop key and URL fields (%s)', async (failure) => {
  if (failure === 'signed out') clearChatGPTSession();
  const request = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', request);
  const res = await providers.request('http://127.0.0.1/api/providers/chatgptWeb/check', { method: 'POST' });
  const body = await res.json();
  expect(body).toMatchObject({ ok: false, error: expect.stringMatching(/mercury doctor|could not reach/i) });
  expect(body).not.toHaveProperty('field');
  expect(request).toHaveBeenCalledTimes(failure === 'signed out' ? 0 : 1);
});

it('still requires a key on the dashboard for a key-based provider', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const res = await providers.request('http://127.0.0.1/api/providers/anthropic/test', { method: 'POST' });
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: 'No API key configured' });
  expect(request).not.toHaveBeenCalled();
});

it('shares renewal between the picker and chat and replays the same sanitized request only once', async () => {
  let exchanges = 0;
  const bodies: string[] = [];
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (url === CHATGPT_OAUTH_TOKEN_URL) {
      exchanges++;
      await new Promise(resolve => setImmediate(resolve));
      return renewed();
    }
    const isChat = url.endsWith('/responses');
    if (isChat) bodies.push(String(init.body));
    const headers = new Headers(init.headers);
    expect(headers.get('ChatGPT-Account-Id')).toBe('account');
    if (headers.get('Authorization') === 'Bearer old') return expired('detail');
    expect(headers.get('Authorization')).toBe('Bearer ' + token('account'));
    return isChat ? stream() : catalog();
  });
  vi.stubGlobal('fetch', request);
  const model = new ChatGPTWebProvider(config).getModelInstance();
  const [result, response] = await Promise.all([picker(), model.doStream({ prompt })]);
  await response.stream.cancel();
  expect(result.rows).toHaveLength(2);
  expect(exchanges).toBe(1);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
  expect(JSON.parse(bodies[0])).toMatchObject({ store: false, stream: true });
  await (await model.doStream({ prompt })).stream.cancel();
  expect(bodies).toHaveLength(3);
  expect(exchanges).toBe(1);
});

it('refreshes a locally expired login before sending a chat request', async () => {
  saveChatGPTSession({ ...original, expiresAt: original.authenticatedAt });
  const request = vi.fn().mockResolvedValueOnce(renewed()).mockResolvedValueOnce(stream());
  vi.stubGlobal('fetch', request);
  const provider = new ChatGPTWebProvider(config);
  expect(provider.isAvailable()).toBe(true);
  await (await provider.getModelInstance().doStream({ prompt })).stream.cancel();
  expect(request.mock.calls[0][0]).toBe(CHATGPT_OAUTH_TOKEN_URL);
  expect(new Headers(request.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer ' + token('account'));
});

it.each([
  [401, 'broken JSON'], [401, '{"error":{"code":"permission_denied"}}'],
  [403, '{"error":{"code":"token_expired"}}'], [429, 'busy'], [503, 'down'],
] as const)('keeps an unverified selection disabled without refreshing on %i %s', async (status, body) => {
  const request = vi.fn().mockResolvedValueOnce(new Response(body, { status }));
  vi.stubGlobal('fetch', request);
  const result = await picker();
  expect(result.rows).toEqual([expect.objectContaining({ model: config.model, isCurrent: true, available: false })]);
  expect(result.notices).toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(1);
  expect(loadChatGPTSession()).toEqual(original);
});

it('stops on a second expiry', async () => {
  const request = vi.fn().mockResolvedValueOnce(expired()).mockResolvedValueOnce(renewed()).mockResolvedValueOnce(expired());
  vi.stubGlobal('fetch', request);
  expect((await picker()).notices[0]).toContain('sign-in');
  expect(request).toHaveBeenCalledTimes(3);
});

it('drops a cached catalog error once chat has renewed the same login', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(expired()).mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(expired()).mockResolvedValueOnce(renewed()).mockResolvedValueOnce(stream())
    .mockResolvedValueOnce(catalog());
  vi.stubGlobal('fetch', request);
  expect((await picker()).rows[0].available).toBe(false);
  expect((await picker(false)).rows[0].available).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
  const model = new ChatGPTWebProvider(config).getModelInstance();
  await (await model.doStream({ prompt })).stream.cancel();
  const result = await picker(false);
  expect(result.notices).toEqual([]);
  expect(result.rows).toHaveLength(2);
  expect(request).toHaveBeenCalledTimes(6);
});

it('suggests retrying a temporary renewal failure without exposing the endpoint response', async () => {
  const request = vi.fn().mockResolvedValueOnce(expired())
    .mockResolvedValueOnce(new Response('sensitive details', { status: 503 }));
  vi.stubGlobal('fetch', request);
  const result = await picker();
  expect(result.notices[0]).toContain('Try again');
  expect(result.notices[0]).toContain('HTTP 503');
  expect(result.notices[0]).not.toContain('sensitive details');
  expect(loadChatGPTSession()).toEqual(original);
  expect(request).toHaveBeenCalledTimes(2);
});

it('reuses a rotation that finished before a late 401 arrived', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const newer = { ...original, accessToken: 'new', refreshToken: 'rotated' };
  const send = vi.fn().mockImplementationOnce(async () => {
    saveChatGPTSession(newer);
    return expired();
  }).mockResolvedValueOnce(catalog());
  expect((await fetchWithChatGPTSession(original, send)).ok).toBe(true);
  expect(send).toHaveBeenLastCalledWith(newer);
  expect(request).not.toHaveBeenCalled();
});

it('does not replay a cancelled turn or an error inside an accepted stream', async () => {
  const controller = new AbortController();
  const send = vi.fn().mockResolvedValueOnce(expired());
  const request = vi.fn(async () => {
    controller.abort();
    return renewed();
  });
  vi.stubGlobal('fetch', request);
  await fetchWithChatGPTSession(original, send, controller.signal);
  expect(send).toHaveBeenCalledTimes(1);
  const started = new Response('data: {"error":{"code":"token_expired"}}\n\n');
  send.mockResolvedValueOnce(started);
  expect(await fetchWithChatGPTSession(original, send)).toBe(started);
  expect(send).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledTimes(1);
});

it.each(['denied', 'logout', 'new login', 'wrong account'])('preserves session state during renewal (%s)', async (change) => {
  const next = { ...original, authenticatedAt: '2026-02-01T00:00:00Z', accessToken: 'replacement' };
  const request = vi.fn().mockResolvedValueOnce(expired()).mockImplementationOnce(async () => {
    if (change === 'denied') return new Response('sensitive details', { status: 400 });
    if (change === 'logout') clearChatGPTSession();
    if (change === 'new login') saveChatGPTSession(next);
    if (change === 'wrong account') return Response.json({ access_token: token('other') });
    return renewed();
  });
  vi.stubGlobal('fetch', request);
  const result = await picker();
  expect(result.rows[0].available).toBe(false);
  if (change === 'denied') expect(result.notices[0]).toContain('Sign in again');
  expect(result.notices[0]).not.toContain('sensitive details');
  expect(request).toHaveBeenCalledTimes(2);
  expect(loadChatGPTSession()).toEqual(change === 'logout' ? null : change === 'new login' ? next : original);
});
