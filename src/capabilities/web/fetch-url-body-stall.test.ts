import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The SSRF guard refuses loopback, so route the guarded fetch to a plain fetch for this test.
vi.mock('../../utils/ssrf.js', () => ({
  guardedFetch: (url: string, signal: AbortSignal) => fetch(url, { signal }),
}));

import { createFetchUrlTool } from './fetch-url.js';

let server: Server | undefined;

afterEach(async () => {
  vi.useRealTimers();
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
  server = undefined;
});

describe('fetch_url — peer that stalls after the headers', () => {
  it('gives up after the 30s budget instead of waiting on the body forever', async () => {
    let headersSent: () => void = () => {};
    const sent = new Promise<void>((resolve) => { headersSent = resolve; });
    // Sends 200 + the first bytes of a page, then goes silent without closing the socket.
    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html><body>partial', () => headersSent());
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const tool = createFetchUrlTool();
    const run = (tool as unknown as { execute(input: { url: string }, ctx: object): Promise<string> }).execute({ url: `http://127.0.0.1:${port}/` }, {});
    await sent;
    // Let the client observe the headers, then move past the 30s budget.
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(30_000);

    vi.useRealTimers();
    const outcome = await Promise.race([
      run,
      new Promise<string>((resolve) => setTimeout(() => resolve('STILL HANGING'), 3000)),
    ]);
    expect(outcome).toContain('timed out');
  });
});
