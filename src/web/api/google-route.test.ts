import { describe, expect, it, vi } from 'vitest';

// No gws on this computer: the routes say so and never install it.
vi.mock('../../google/gws-binary.js', () => ({ findGws: () => null, GWS_VERSION: '0.0.0', installGws: vi.fn() }));

import google from './google.js';
import { installGws } from '../../google/gws-binary.js';

const call = (method: string, path: string, body?: unknown) => google.request(`http://127.0.0.1${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

describe('Google Workspace routes', () => {
  it('report gws missing, and connecting asks for it to be installed on the computer', async () => {
    expect(await (await call('GET', '/api/google')).json()).toMatchObject({ installed: false, signedIn: false, login: null });
    const res = await call('POST', '/api/google/connect', {});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ needs: 'gws' });
    expect(installGws).not.toHaveBeenCalled();
  });

  it('refuse to finish a sign-in nobody started, or an address that isn\'t one', async () => {
    expect((await call('POST', '/api/google/connect', { address: 'not an address' })).status).toBe(400);
    expect((await call('POST', '/api/google/connect', { address: 'http://localhost:8080/?code=abc' })).status).toBe(409);
  });

  it('disconnect with nothing installed', async () => {
    expect(await (await call('POST', '/api/google/disconnect')).json()).toMatchObject({ ok: true, removed: 0 });
  });
});
