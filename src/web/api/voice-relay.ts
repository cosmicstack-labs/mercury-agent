import { Hono } from 'hono';
import { endRelay, relay, startRelay } from '../../voice/watch-relay.js';

/**
 * Live voice calls held by the server for a device that can't hold one itself (the Apple Watch;
 * src/voice/watch-relay.ts).
 *
 *   POST   /api/voice/relay      { engine? }  → { id, engine }   start a call (the voice greets first)
 *   POST   /api/voice/relay/:id  µ-law 8 kHz audio body (may be empty)
 *                                → { audio (µ-law 8 kHz, base64), events, state, heard, said, ended? }
 *          about every 120 ms; waits up to 200 ms when there's nothing to send back
 *   DELETE /api/voice/relay/:id  hang up
 */
const voiceRelay = new Hono();

voiceRelay.post('/api/voice/relay', async (c) => {
  const token = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return c.json({ error: 'A device token is needed for a call.' }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { engine?: unknown };
  const r = startRelay(token, typeof body.engine === 'string' ? body.engine : undefined);
  if ('error' in r) return c.json({ error: r.error }, 409);
  return c.json({ id: r.id }, 200, { 'Cache-Control': 'no-store' });
});

voiceRelay.post('/api/voice/relay/:id', async (c) => {
  const r = relay(c.req.param('id'));
  if (!r) return c.json({ error: 'That call has ended.', state: 'ended', ended: '' }, 404);
  const bytes = new Uint8Array(await c.req.arrayBuffer().catch(() => new ArrayBuffer(0)));
  return c.json(await r.poll(bytes.subarray(0, 64_000)), 200, { 'Cache-Control': 'no-store' });
});

voiceRelay.delete('/api/voice/relay/:id', (c) => {
  endRelay(c.req.param('id'));
  return c.json({ ok: true });
});

export default voiceRelay;
