import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authGuard, cloudCallerEnv, isThisComputer, principalLabel, principalOf, requireThisComputer } from './middleware.js';
import { requireOwner } from './owner-gate.js';
import { tempHome } from '../plugins/test-fixtures.js';

/**
 * Mercury Cloud through its bridge (src/cloud/bridge.ts) is the `cloud` caller:
 * only listed routes, always remote for route checks (owner-gated routes ask
 * the owner, this-computer-only routes refuse), and nothing an HTTP request
 * carries can make a caller `cloud`.
 */

let env: ReturnType<typeof tempHome>;
beforeEach(() => { env = tempHome(); });
afterEach(() => env.restore());

function testApp() {
  const app = new Hono();
  app.use('*', authGuard);
  app.get('/api/status', (c) => c.json({ here: isThisComputer(c), who: principalLabel(principalOf(c)) }));
  // Listed routes standing in for an owner-gated and a this-computer-only route.
  app.put('/api/budget', (c) => requireOwner(c, { id: 'test.budget', title: 'Change the budget' }) ?? c.json({ ok: true }));
  app.get('/api/budget', (c) => requireThisComputer(c, 'This') ?? c.json({ ok: true }));
  // Not listed for Cloud.
  app.get('/api/permissions', (c) => c.json({ reached: true }));
  return app;
}

const asCloud = (app: Hono, path: string, init: RequestInit = {}) => app.request(`http://mercury-cloud.invalid${path}`, init, cloudCallerEnv());

describe('the Mercury Cloud caller', () => {
  it('reaches a listed route as a remote caller named Mercury Cloud, even with remote access off', async () => {
    const res = await asCloud(testApp(), '/api/status');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ here: false, who: 'Mercury Cloud' });
  });

  it('is refused anything not on the bridge list', async () => {
    const res = await asCloud(testApp(), '/api/permissions');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ notAllowed: true });
  });

  it('waits for the owner on an owner-gated route, and is refused a this-computer-only one', async () => {
    const gated = await asCloud(testApp(), '/api/budget', { method: 'PUT', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(gated.status).toBe(428);
    expect(await gated.json()).toMatchObject({ approvalRequired: true, approvalId: expect.any(String), code: expect.any(String) });

    const local = await asCloud(testApp(), '/api/budget');
    expect(local.status).toBe(403);
    expect(await local.json()).toMatchObject({ thisComputerOnly: true });
  });

  it('can\'t be claimed by an ordinary request', async () => {
    const res = await testApp().request('http://mercury-cloud.invalid/api/status', { headers: { 'x-mercury-cloud': '1', authorization: 'Bearer cloud' } });
    expect(res.status).not.toBe(200);
  });
});
