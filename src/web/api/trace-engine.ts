import { requireOwner } from '../owner-gate.js';
import { Hono } from 'hono';
import { requestTraceEngineKey } from '../../auth/trace-engine.js';
import { updateConfig } from '../../utils/config.js';

/**
 * Connect Trace from any client: the runtime asks Trace Engine on its own
 * computer for a key and waits for the approval there.
 *
 *   POST   /api/providers/traceEngine/connect   start → { code, status }
 *   GET    /api/providers/traceEngine/connect   progress: none | pending | done | failed
 *   DELETE /api/providers/traceEngine/connect   stop waiting; nothing is saved
 *
 * The key is saved and never returned. The provider is turned on by the
 * normal save, after the client's connection test.
 */
interface Attempt { code: string; status: 'starting' | 'pending' | 'done' | 'failed'; error: string | null; abort: AbortController; seen: number }
/** Clients ask for progress every second. One silent for this long has closed, so the wait ends. */
const GONE_MS = 15_000;
let attempt: Attempt | null = null;

function publicAttempt() {
  if (!attempt) return { status: 'none' as const };
  const { code, status, error } = attempt;
  return { code, status, error };
}

const traceEngine = new Hono();

traceEngine.post('/api/providers/traceEngine/connect', async (c) => {
  const wait = requireOwner(c, { id: 'providers.traceEngine', title: 'Connect Mercury to Trace Engine' });
  if (wait) return wait;
  attempt?.abort.abort();
  const current: Attempt = { code: '', status: 'starting', error: null, abort: new AbortController(), seen: Date.now() };
  attempt = current;
  const { signal } = current.abort;
  try {
    const request = await requestTraceEngineKey(signal);
    current.code = request.code;
    current.status = 'pending';
    current.seen = Date.now();
    const gone = setInterval(() => {
      if (Date.now() - current.seen < GONE_MS) return;
      current.abort.abort();
      if (attempt === current) attempt = null;
    }, 1000);
    signal.addEventListener('abort', () => clearInterval(gone), { once: true });
    void request.approved().then(({ baseUrl, apiKey }) => {
      if (signal.aborted) return;
      updateConfig((latest) => {
        const p = latest.providers.traceEngine;
        p.baseUrl = baseUrl;
        p.apiKey = apiKey;
      });
      current.status = 'done';
    }).catch((err) => {
      current.status = 'failed';
      current.error = err instanceof Error ? err.message : String(err);
    }).finally(() => clearInterval(gone));
  } catch (err) {
    if (signal.aborted) return c.json({ status: 'none' });
    attempt = null;
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
  return c.json(publicAttempt());
});

traceEngine.get('/api/providers/traceEngine/connect', (c) => {
  if (attempt) attempt.seen = Date.now();
  return c.json(publicAttempt());
});

traceEngine.delete('/api/providers/traceEngine/connect', (c) => {
  attempt?.abort.abort();
  attempt = null;
  return c.json({ ok: true });
});

export default traceEngine;
