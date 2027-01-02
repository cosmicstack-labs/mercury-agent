import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// mercury.yaml and Trace Engine's folder both live in a temp dir.
const home = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-trace-engine-'));
  fs.writeFileSync(path.join(dir, 'mercury.yaml'), 'identity:\n  owner: Test\n');
  process.env.MERCURY_HOME = dir;
  process.env.APPDATA = dir;
  process.env.XDG_CONFIG_HOME = dir;
  return dir;
});
vi.mock('node:os', async (original) => ({ ...(await original<typeof import('node:os')>()), homedir: () => home }));

import { requestTraceEngineKey } from '../../auth/trace-engine.js';
import { loadConfig } from '../../utils/config.js';
import traceEngine from './trace-engine.js';

const stateDir = process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'TraceEngine') : join(home, 'TraceEngine');
const PATH = 'http://127.0.0.1/api/providers/traceEngine/connect';
const call = async (method: string) => (await traceEngine.request(PATH, { method })).json() as Promise<{ status?: string; code?: string; error?: string }>;
const yaml = () => readFileSync(join(home, 'mercury.yaml'), 'utf-8');
const noOpen = async () => false;

type Reply = { status: number; body?: unknown; location?: string };
let server: Server;
let port: number;
let requests: string[];
let deviceReply: Reply | null;
let tokenReply: Reply | null;
/** Answers the token request being held open, as an approval does. */
let release: ((reply: Reply) => void) | null;

const approved = (baseUrl = `http://127.0.0.1:${port}/v1`): Reply => ({ status: 200, body: { access_token: 'issued-key', base_url: baseUrl } });

beforeEach(async () => {
  requests = [];
  deviceReply = { status: 200, body: { device_code: 'device-1', user_code: 'TULIP-42', expires_in: 300, interval: 1 } };
  tokenReply = null;
  release = null;
  server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const send = (r: Reply) => { res.writeHead(r.status, r.location ? { Location: r.location } : {}).end(JSON.stringify(r.body ?? {})); };
    const reply = req.url === '/oauth/device_authorization' ? deviceReply : tokenReply;
    if (reply) send(reply);
    else release = send;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, 'gateway.json'), JSON.stringify({ port }));
});

afterEach(async () => {
  await call('DELETE');
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe('Connect Trace', () => {
  it('stopping while waiting, or before the code arrives, saves nothing', async () => {
    expect(await call('POST')).toMatchObject({ code: 'TULIP-42', status: 'pending' });
    await vi.waitFor(() => expect(release).not.toBeNull());
    await call('DELETE');
    release!(approved());
    expect(await call('GET')).toEqual({ status: 'none' });

    deviceReply = null;
    const starting = call('POST');
    await vi.waitFor(() => expect(requests.at(-1)).toBe('/oauth/device_authorization'));
    await call('DELETE');
    expect(await starting).toEqual({ status: 'none' });
    expect(loadConfig().providers.traceEngine.apiKey).toBe('');
    expect(yaml()).not.toContain('issued-key');
  });

  it('a client that closed without stopping saves nothing, even after a late approval', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      await call('POST');
      await vi.waitFor(() => expect(release).not.toBeNull());
      vi.advanceTimersByTime(14_000);
      expect(await call('GET')).toMatchObject({ status: 'pending' });
      vi.advanceTimersByTime(14_000);
      expect(await call('GET')).toMatchObject({ status: 'pending' });
      vi.advanceTimersByTime(16_000);
      release!(approved());
      expect(await call('GET')).toEqual({ status: 'none' });
      expect(yaml()).not.toContain('issued-key');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the code, then saves the address and key without returning the key', async () => {
    await call('POST');
    await vi.waitFor(() => expect(release).not.toBeNull());
    release!(approved());
    await vi.waitFor(async () => expect(await call('GET')).toMatchObject({ status: 'done' }));
    expect(JSON.stringify(await call('GET'))).not.toContain('issued-key');
    expect(loadConfig().providers.traceEngine).toMatchObject({
      apiKey: 'issued-key', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'default', enabled: false,
    });
  });

  it.each([['access_denied', 'denied'], ['expired_token', 'not approved in time'], ['other', 'Could not connect']])('explains %s', async (error, message) => {
    tokenReply = { status: 400, body: { error } };
    await call('POST');
    await vi.waitFor(async () => expect((await call('GET')).error).toContain(message));
  });

  it.each(['https://example.com/v1', 'http://127.0.0.1.example.com/v1', 'http://192.168.1.5/v1'])('refuses the address %s', async (baseUrl) => {
    tokenReply = approved(baseUrl);
    const request = await requestTraceEngineKey(new AbortController().signal, noOpen);
    await expect(request.approved()).rejects.toThrow('invalid response');
  });

  it('never follows a redirect with the device code', async () => {
    tokenReply = { status: 307, location: '/elsewhere' };
    const request = await requestTraceEngineKey(new AbortController().signal, noOpen);
    await expect(request.approved()).rejects.toThrow('Could not reach Trace Engine');
    expect(requests).not.toContain('/elsewhere');
  });

  it('opens Trace Engine when it is not running, then says where to get it', async () => {
    rmSync(join(stateDir, 'gateway.json'));
    const open = vi.fn(noOpen);
    await expect(requestTraceEngineKey(new AbortController().signal, open)).rejects.toThrow('https://www.yourtraceapp.com/engine/');
    expect(open).toHaveBeenCalledWith('traceengine://connect');
  });
});
