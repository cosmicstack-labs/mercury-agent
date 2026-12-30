import { afterEach, describe, expect, it, vi } from 'vitest';

let mode: string | undefined = 'full';
vi.mock('../utils/config.js', () => ({ loadConfig: () => ({ cloud: { bridge: mode } }) }));
const audit = vi.fn();
vi.mock('../security/audit.js', () => ({ audit: (...args: unknown[]) => audit(...args) }));
// The list has no event streams yet (19.0); one stands in for them here.
vi.mock('./bridge-allowlist.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bridge-allowlist.js')>();
  return {
    ...actual,
    matchBridgeRoute: (method: string, path: string) => (method === 'GET' && path === '/api/test/events'
      ? { method: 'GET', path, area: 'status', stream: true }
      : actual.matchBridgeRoute(method, path)),
  };
});

import { activeSubscriptions, bridgeCapabilities, endAllSubscriptions, handleApiRequest, handleApiSubscribe, handleApiUnsubscribe } from './bridge.js';
import { matchBridgeRoute } from './bridge-allowlist.js';

type Sent = { type: string; payload: Record<string, unknown> };

function recorder() {
  const sent: Sent[] = [];
  const send = vi.fn(async (type: Sent['type'], payload: Sent['payload']) => { sent.push({ type, payload }); return true; });
  return { sent, send };
}

const bodyOf = (sent: Sent[]) => Buffer.concat(sent.filter((m) => m.type === 'api.response').map((m) => Buffer.from(m.payload.data as string, 'base64')));

afterEach(() => {
  mode = 'full';
  audit.mockReset();
  endAllSubscriptions();
});

describe('the bridge route list', () => {
  it('matches listed routes only, by method and path', () => {
    expect(matchBridgeRoute('GET', '/api/status')).toMatchObject({ area: 'status' });
    expect(matchBridgeRoute('put', '/api/budget')).toMatchObject({ area: 'budget' });
    expect(matchBridgeRoute('DELETE', '/api/budget')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/terminal/exec')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/status/../security')).toBeNull();
    expect(matchBridgeRoute('GET', '//api/status')).toBeNull();
    // A UUID parameter only takes a UUID: /api/artifacts/folder (a host path) is not an artifact.
    expect(matchBridgeRoute('GET', '/api/artifacts/0b0c8a52-3f2e-4c1a-9d7e-1f2a3b4c5d6e/file')).toMatchObject({ area: 'artifacts' });
    expect(matchBridgeRoute('GET', '/api/artifacts/folder')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/chat/research/plan/rp_123')).toMatchObject({ area: 'research' });
    // Bots: a bot id, never one of /api/bots/'s own routes (folder returns a host path).
    expect(matchBridgeRoute('GET', '/api/bots/researcher')).toMatchObject({ area: 'bots' });
    expect(matchBridgeRoute('GET', '/api/bots/folder')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/bots/events')).toMatchObject({ stream: true });
    expect(matchBridgeRoute('GET', '/api/bots/researcher/outputs/drafts%2Freport%20v2.md/download')).toMatchObject({ area: 'bots' });
    expect(matchBridgeRoute('POST', '/api/bots/researcher/permissions')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/bots')).toBeNull();
    // Settings: the permission mode and model jobs; tool permissions to read only; no keys.
    expect(matchBridgeRoute('GET', '/api/usage/history')).toMatchObject({ area: 'budget' });
    expect(matchBridgeRoute('PUT', '/api/chat/settings')).toMatchObject({ area: 'settings' });
    expect(matchBridgeRoute('GET', '/api/permissions')).toMatchObject({ area: 'settings' });
    expect(matchBridgeRoute('PUT', '/api/permissions')).toBeNull();
    expect(matchBridgeRoute('PUT', '/api/providers/roles')).toMatchObject({ area: 'settings' });
    expect(matchBridgeRoute('POST', '/api/providers/openrouter/check')).toMatchObject({ area: 'settings' });
    // Saving a provider: on or off, model, routing (the route refuses keys and addresses from Cloud).
    expect(matchBridgeRoute('POST', '/api/providers/openrouter')).toMatchObject({ area: 'settings' });
    expect(matchBridgeRoute('DELETE', '/api/providers/openrouter/key')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/providers')).toBeNull();
    // Schedules: Mercury's own; a bot's routines (bot:<bot>:<routine>) stay the bot's.
    expect(matchBridgeRoute('POST', '/api/schedules')).toMatchObject({ area: 'schedules' });
    expect(matchBridgeRoute('POST', '/api/schedules/task-0b0c8a52-3f2e-4c1a-9d7e-1f2a3b4c5d6e/run')).toMatchObject({ area: 'schedules' });
    expect(matchBridgeRoute('PUT', '/api/schedules/bot:researcher:daily')).toBeNull();
    expect(matchBridgeRoute('DELETE', '/api/schedules/bot%3Aresearcher%3Adaily')).toBeNull();
    // Running now, and boards: never a board's context folders, generation or attachments.
    expect(matchBridgeRoute('POST', '/api/bg/bg_12/cancel')).toMatchObject({ area: 'tasks' });
    expect(matchBridgeRoute('POST', '/api/agents/stop')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/boards/b1/events')).toMatchObject({ area: 'boards', stream: true });
    expect(matchBridgeRoute('PATCH', '/api/boards/b1/cards/c4')).toMatchObject({ area: 'boards' });
    expect(matchBridgeRoute('POST', '/api/boards/b1/feedback/fb_1_ab12cd/respond')).toMatchObject({ area: 'boards' });
    expect(matchBridgeRoute('POST', '/api/boards/b1/context/directory')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/boards/b1/generate')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/boards/b1/cards/c4/attachments/att_1/content')).toBeNull();
    // Plugins: on, off, update and settings; never removal, rollback or update-all (pairing is under channels).
    expect(matchBridgeRoute('POST', '/api/plugins/weather/disable')).toMatchObject({ area: 'plugins' });
    expect(matchBridgeRoute('POST', '/api/plugins/install')).toMatchObject({ area: 'plugins' });
    expect(matchBridgeRoute('POST', '/api/plugins/whatsapp/pair')).toMatchObject({ area: 'channels' });
    expect(matchBridgeRoute('DELETE', '/api/plugins/weather')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/plugins/weather/rollback')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/plugins/update')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/skills/install')).toBeNull();
    expect(matchBridgeRoute('DELETE', '/api/skills/pdf-reader')).toBeNull();
    // Voice: dictation by upload and read-aloud; never raw audio, keys, the host mic or calls.
    expect(matchBridgeRoute('POST', '/api/transcribe/cloud')).toMatchObject({ area: 'voice' });
    expect(matchBridgeRoute('POST', '/api/transcribe')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/speak')).toMatchObject({ area: 'voice' });
    expect(matchBridgeRoute('PUT', '/api/voice/providers/deepgram')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/voice/control')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/mobile/voice/session')).toBeNull();
    // Channels, Spotify and Google: never checking a token, unlinking, devices, or the login callback.
    expect(matchBridgeRoute('PUT', '/api/channels/telegram')).toMatchObject({ area: 'channels' });
    expect(matchBridgeRoute('POST', '/api/channels/telegram/check')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/plugins/whatsapp/channel')).toMatchObject({ area: 'channels' });
    expect(matchBridgeRoute('POST', '/api/plugins/whatsapp/unlink')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/spotify/pause')).toMatchObject({ area: 'spotify' });
    expect(matchBridgeRoute('GET', '/api/spotify/devices')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/google/connect')).toMatchObject({ area: 'google' });
    // Brain: beliefs by UUID (not "learned"), people, never memories themselves or the quarantine.
    expect(matchBridgeRoute('POST', '/api/brain/beliefs/0b0c8a52-3f2e-4c1a-9d7e-1f2a3b4c5d6e/correct')).toMatchObject({ area: 'brain' });
    expect(matchBridgeRoute('POST', '/api/brain/beliefs/learned/confirm')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/brain/persons/per_lx9k2abc/merge')).toMatchObject({ area: 'brain' });
    expect(matchBridgeRoute('GET', '/api/brain/persons/checks')).toBeNull();
    expect(matchBridgeRoute('DELETE', '/api/brain/memory/m1')).toBeNull();
    expect(matchBridgeRoute('POST', '/api/brain/quarantine/q1/restore')).toBeNull();
  });

  it('opens chat to the app at Cloud, never uploads or another thread shape', () => {
    expect(matchBridgeRoute('POST', '/api/chat/send')).toMatchObject({ area: 'chat' });
    expect(matchBridgeRoute('GET', '/api/chat/events')).toMatchObject({ area: 'chat', stream: true });
    expect(matchBridgeRoute('GET', '/api/chat/threads/0b0c8a52-3f2e-4c1a-9d7e-1f2a3b4c5d6e')).toMatchObject({ area: 'chat' });
    expect(matchBridgeRoute('GET', '/api/chat/threads/not-a-uuid')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/chat/uploads/2026-12/a.png')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/chat/favicon')).toBeNull();
    expect(matchBridgeRoute('GET', '/api/health')).toMatchObject({ area: 'chat' });
  });

  it('gives the owner\'s own app full access on a hosted agent, and never anywhere else', async () => {
    const asCloud = vi.fn(async () => new Response('{}', { headers: { 'content-type': 'application/json' } }));
    const asOwner = vi.fn(async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
    // /api/terminal is on no list: Cloud itself can never call it.
    const call = { requestId: 'r1', method: 'POST', path: '/api/terminal/exec', body: { command: 'pwd' }, device: 'd1' };

    // On someone's own computer the mark means nothing.
    delete process.env.MERCURY_HOSTED;
    let { sent, send } = recorder();
    await handleApiRequest(call, send, asCloud, asOwner);
    expect(sent[0].payload.status).toBe(403);
    expect(asOwner).not.toHaveBeenCalled();
    expect(asCloud).not.toHaveBeenCalled();

    process.env.MERCURY_HOSTED = '1';
    try {
      ({ sent, send } = recorder());
      await handleApiRequest(call, send, asCloud, asOwner);
      expect(sent[0].payload.status).toBe(200);
      expect(asOwner).toHaveBeenCalledTimes(1);
      expect(asCloud).not.toHaveBeenCalled();

      // Without the mark it is Cloud asking, hosted or not.
      ({ sent, send } = recorder());
      await handleApiRequest({ ...call, device: undefined }, send, asCloud, asOwner);
      expect(sent[0].payload.status).toBe(403);
      expect(asOwner).toHaveBeenCalledTimes(1);
    } finally {
      delete process.env.MERCURY_HOSTED;
    }
  });

  it('reports what Cloud can use, and nothing when the owner turned it off', () => {
    expect(bridgeCapabilities()).toEqual({ version: 1, mode: 'full', areas: ['status', 'budget', 'settings', 'research', 'artifacts', 'media', 'bots', 'schedules', 'tasks', 'boards', 'plugins', 'voice', 'channels', 'spotify', 'google', 'brain', 'chat'] });
    mode = 'off';
    expect(bridgeCapabilities()).toMatchObject({ mode: 'off', areas: [] });
  });
});

describe('api.request', () => {
  it('runs a listed route and sends the response back in chunks', async () => {
    const big = JSON.stringify({ items: 'x'.repeat(600_000) });
    const dispatch = vi.fn(async (request: Request) => {
      expect(request.method).toBe('GET');
      expect(new URL(request.url).pathname).toBe('/api/status');
      expect(new URL(request.url).search).toBe('?verbose=1');
      return new Response(big, { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { sent, send } = recorder();

    await handleApiRequest({ requestId: 'r1', method: 'GET', path: '/api/status?verbose=1' }, send, dispatch);

    expect(sent.length).toBeGreaterThan(1);
    expect(sent[0].payload).toMatchObject({ requestId: 'r1', seq: 0, status: 200, contentType: 'application/json', size: big.length, done: false });
    expect(sent.at(-1)?.payload.done).toBe(true);
    expect(bodyOf(sent).toString()).toBe(big);
  });

  it('passes a JSON body and the owner\'s approval on a write, and records it', async () => {
    const dispatch = vi.fn(async (request: Request) => {
      expect(request.headers.get('x-mercury-approval')).toBe('appr_1');
      expect(await request.json()).toEqual({ dailyBudget: 500000 });
      return Response.json({ ok: true });
    });
    const { sent, send } = recorder();

    await handleApiRequest({ requestId: 'r2', method: 'PUT', path: '/api/budget', body: { dailyBudget: 500000 }, approval: 'appr_1' }, send, dispatch);

    expect(sent[0].payload).toMatchObject({ status: 200 });
    expect(audit).toHaveBeenCalledWith('cloud.bridge', { who: 'Mercury Cloud', detail: 'PUT /api/budget' });
  });

  it('refuses unlisted routes, writes in read mode, everything when off, and odd paths — without running them', async () => {
    const dispatch = vi.fn();
    const { sent, send } = recorder();

    await handleApiRequest({ requestId: 'a', method: 'POST', path: '/api/terminal/exec', body: { command: 'ls' } }, send, dispatch);
    await handleApiRequest({ requestId: 'b', method: 'GET', path: 'https://evil.test/api/status' }, send, dispatch);
    mode = 'read';
    await handleApiRequest({ requestId: 'c', method: 'PUT', path: '/api/budget', body: {} }, send, dispatch);
    mode = 'off';
    await handleApiRequest({ requestId: 'd', method: 'GET', path: '/api/status' }, send, dispatch);

    expect(dispatch).not.toHaveBeenCalled();
    expect(sent.map((m) => [m.payload.requestId, m.payload.status])).toEqual([['a', 403], ['b', 400], ['c', 403], ['d', 403]]);
  });

  it('doesn\'t send an event stream as a response, or a request that is too large', async () => {
    const { sent, send } = recorder();
    await handleApiRequest({ requestId: 'e', method: 'PUT', path: '/api/budget', body: { x: 'y'.repeat(1_100_000) } }, send, vi.fn());
    expect(sent[0].payload).toMatchObject({ requestId: 'e', status: 413 });
  });
});

describe('api.subscribe', () => {
  function sseResponse(signal: AbortSignal) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': keepalive\n\nevent: tick\ndata: {"n":1}\n\n'));
        controller.enqueue(encoder.encode('event: tick\ndata: {"n":'));
        controller.enqueue(encoder.encode('2}\n\n'));
        signal.addEventListener('abort', () => { try { controller.error(new Error('aborted')); } catch { /* closed */ } });
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  }

  it('refuses a stream that isn\'t listed', async () => {
    const { sent, send } = recorder();
    await handleApiSubscribe({ subscriptionId: 's0', path: '/api/voice/events' }, send, vi.fn());
    expect(sent).toEqual([{ type: 'api.event', payload: expect.objectContaining({ subscriptionId: 's0', ended: true, status: 403 }) }]);
  });

  it('forwards each event of a listed stream until Cloud unsubscribes', async () => {
    const { sent, send } = recorder();
    let signal: AbortSignal | undefined;

    const running = handleApiSubscribe({ subscriptionId: 's1', path: '/api/test/events' }, send, async (request) => { signal = request.signal; return sseResponse(request.signal); });
    await vi.waitFor(() => expect(sent.filter((m) => m.payload.event === 'tick')).toHaveLength(2));
    expect(activeSubscriptions()).toBe(1);
    handleApiUnsubscribe({ subscriptionId: 's1' });
    await running;

    expect(sent.map((m) => m.payload.data)).toEqual([{ n: 1 }, { n: 2 }]);
    expect(signal?.aborted).toBe(true);
    expect(activeSubscriptions()).toBe(0);
  });

  it('ends a stream the agent closes, and tells Cloud', async () => {
    const { sent, send } = recorder();
    await handleApiSubscribe({ subscriptionId: 's2', path: '/api/test/events' }, send, async () => new Response('event: tick\ndata: 1\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    expect(sent.map((m) => m.payload)).toEqual([
      { subscriptionId: 's2', event: 'tick', data: 1 },
      { subscriptionId: 's2', ended: true, status: 200 },
    ]);
  });

  it('keeps nothing open after unsubscribe of an unknown id', () => {
    handleApiUnsubscribe({ subscriptionId: 'nope' });
    expect(activeSubscriptions()).toBe(0);
  });
});
