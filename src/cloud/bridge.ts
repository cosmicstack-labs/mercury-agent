import { matchBridgeRoute, bridgeAreas } from './bridge-allowlist.js';
import { audit } from '../security/audit.js';
import { loadConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';

/**
 * Mercury Cloud's bridge to this agent's own API (Task 19.0).
 *
 * Cloud sends `api.request {requestId, method, path, body?, approval?}`; the
 * request runs through the whole web app as the `cloud` caller (the guard and
 * every route check apply, with Cloud remote), and the response goes back as
 * `api.response` chunks. Live events: `api.subscribe {subscriptionId, path}`
 * opens a listed event stream and forwards each event as `api.event` until
 * Cloud unsubscribes, stops renewing it, or disconnects.
 *
 * Only routes in bridge-allowlist.ts can be reached, and the owner can turn
 * the bridge down to reads or off (`cloud.bridge`).
 */

export const BRIDGE_VERSION = 1;
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_STREAMS = 8;
const STREAM_LEASE_MS = 90_000;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
/** The host bridged requests are addressed to: not this machine's, so nothing treats them as local. */
const BRIDGE_ORIGIN = 'http://mercury-cloud.invalid';

export type BridgeMode = 'off' | 'read' | 'full';
export type BridgeSender = (type: 'api.response' | 'api.event', payload: Record<string, unknown>) => Promise<boolean>;
export type BridgeDispatch = (request: Request) => Promise<Response>;

/** What the owner allows (cloud.bridge), read each time so a change applies at once. */
export function bridgeMode(): BridgeMode {
  try {
    const mode = loadConfig().cloud?.bridge;
    return mode === 'off' || mode === 'read' ? mode : 'full';
  } catch {
    return 'full';
  }
}

/** For agent.state: what Cloud can use on this agent. */
export function bridgeCapabilities(): { version: number; mode: BridgeMode; areas: string[] } {
  const mode = bridgeMode();
  return { version: BRIDGE_VERSION, mode, areas: mode === 'off' ? [] : bridgeAreas() };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The pathname and query of a path Cloud sent, or null when it isn't a plain /api/ path. */
function parsePath(raw: string): URL | null {
  if (!raw.startsWith('/api/') || raw.length > 2048) return null;
  try {
    const url = new URL(raw, BRIDGE_ORIGIN);
    return url.origin === BRIDGE_ORIGIN ? url : null;
  } catch {
    return null;
  }
}

/**
 * This agent runs on Mercury's servers for its owner (the hosted image sets
 * MERCURY_HOSTED=1). Only then does a call Cloud marks as coming from the
 * owner's own app get the owner's full access: on anyone's own computer the
 * mark is ignored and the call is judged like any other from Cloud.
 */
export function isHostedAgent(): boolean {
  return process.env.MERCURY_HOSTED === '1';
}

function fromOwnersApp(request: Record<string, unknown>): boolean {
  return isHostedAgent() && typeof request.device === 'string' && request.device.length > 0;
}

/** Why Cloud can't make this call, or null when it can. */
function refusal(method: string, url: URL | null, stream: boolean): { status: number; error: string } | null {
  const mode = bridgeMode();
  if (mode === 'off') return { status: 403, error: 'The owner turned off Mercury Cloud\'s access to this agent (cloud.bridge: off).' };
  if (!url) return { status: 400, error: 'Not an API path.' };
  const route = matchBridgeRoute(method, url.pathname);
  if (!route) return { status: 403, error: 'Mercury Cloud can\'t use this on your agent.' };
  if (Boolean(route.stream) !== stream) return { status: 400, error: stream ? 'That isn\'t an event stream.' : 'Subscribe to event streams instead.' };
  if (mode === 'read' && method !== 'GET') return { status: 403, error: 'The owner allows Mercury Cloud only to read on this agent (cloud.bridge: read).' };
  return null;
}

async function sendResponse(send: BridgeSender, requestId: string, status: number, contentType: string, body: Buffer): Promise<void> {
  const chunks = Math.max(1, Math.ceil(body.length / CHUNK_BYTES));
  for (let seq = 0; seq < chunks; seq += 1) {
    const sent = await send('api.response', {
      requestId,
      seq,
      done: seq === chunks - 1,
      data: body.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES).toString('base64'),
      ...(seq === 0 ? { status, contentType, size: body.length } : {}),
    });
    if (!sent) {
      logger.warn({ requestId, seq }, 'Stopped sending a bridge response to Mercury Cloud: the connection is busy or closed');
      return;
    }
  }
}

function sendError(send: BridgeSender, requestId: string, status: number, error: string): Promise<void> {
  return sendResponse(send, requestId, status, 'application/json', Buffer.from(JSON.stringify({ error, ...(status === 403 ? { notAllowed: true } : {}) })));
}

/** Answer Cloud's api.request. */
export async function handleApiRequest(payload: unknown, send: BridgeSender, dispatch: BridgeDispatch, dispatchOwner?: BridgeDispatch): Promise<void> {
  const request = (payload ?? {}) as Record<string, unknown>;
  const requestId = text(request.requestId);
  if (!requestId) return;
  const method = text(request.method).toUpperCase();
  if (!METHODS.has(method)) return sendError(send, requestId, 400, 'Unsupported method.');
  const url = parsePath(text(request.path));
  const owner = dispatchOwner && fromOwnersApp(request) ? dispatchOwner : null;
  if (owner) dispatch = owner;
  const refused = owner ? null : refusal(method, url, false);
  if (refused || !url) return sendError(send, requestId, refused?.status ?? 400, refused?.error ?? 'Not an API path.');

  let body: string | undefined;
  if (method !== 'GET' && request.body !== undefined) {
    body = JSON.stringify(request.body);
    if (Buffer.byteLength(body) > MAX_REQUEST_BODY_BYTES) return sendError(send, requestId, 413, 'The request is too large.');
  }
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  // An owner's approval for a 428 route (owner-gate.ts), presented on the retry.
  const approval = text(request.approval);
  if (approval && /^[A-Za-z0-9_-]{1,100}$/.test(approval)) headers['x-mercury-approval'] = approval;

  let response: Response;
  try {
    response = await dispatch(new Request(`${BRIDGE_ORIGIN}${url.pathname}${url.search}`, { method, headers, body, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), method, path: url.pathname }, 'Mercury Cloud bridge request failed');
    return sendError(send, requestId, 502, 'The agent couldn\'t complete this request.');
  }
  if (method !== 'GET' && response.status < 400) audit('cloud.bridge', { who: owner ? 'the owner\'s app (through Mercury Cloud)' : 'Mercury Cloud', detail: `${method} ${url.pathname}` });

  const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
  if (contentType.startsWith('text/event-stream')) {
    await response.body?.cancel().catch(() => undefined);
    return sendError(send, requestId, 400, 'Subscribe to event streams instead.');
  }
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return sendError(send, requestId, 413, 'The response is too large for Mercury Cloud.');
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > MAX_RESPONSE_BYTES) return sendError(send, requestId, 413, 'The response is too large for Mercury Cloud.');
  await sendResponse(send, requestId, response.status, contentType, data);
}

interface Subscription {
  controller: AbortController;
  lease: ReturnType<typeof setTimeout>;
}

const subscriptions = new Map<string, Subscription>();

function renew(id: string, sub: Subscription): void {
  clearTimeout(sub.lease);
  sub.lease = setTimeout(() => endSubscription(id), STREAM_LEASE_MS);
}

/** Stop forwarding one stream. */
export function endSubscription(id: string): void {
  const sub = subscriptions.get(id);
  if (!sub) return;
  clearTimeout(sub.lease);
  subscriptions.delete(id);
  sub.controller.abort();
}

/** Cloud disconnected: stop every stream. */
export function endAllSubscriptions(): void {
  for (const id of [...subscriptions.keys()]) endSubscription(id);
}

export function activeSubscriptions(): number {
  return subscriptions.size;
}

/** Parse server-sent events from a stream, calling `onEvent` for each complete one. */
async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: string, data: unknown) => Promise<void>): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let end = buffer.indexOf('\n\n');
    while (end >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue; // a comment (keepalive)
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length > 0) {
        const raw = data.join('\n');
        let parsed: unknown = raw;
        try { parsed = JSON.parse(raw); } catch { /* plain text */ }
        await onEvent(event, parsed);
      }
      end = buffer.indexOf('\n\n');
    }
  }
}

/**
 * Answer Cloud's api.subscribe: forward a listed event stream until Cloud
 * unsubscribes or stops renewing (it repeats api.subscribe within the lease).
 */
export async function handleApiSubscribe(payload: unknown, send: BridgeSender, dispatch: BridgeDispatch, dispatchOwner?: BridgeDispatch): Promise<void> {
  const request = (payload ?? {}) as Record<string, unknown>;
  const subscriptionId = text(request.subscriptionId);
  if (!subscriptionId || subscriptionId.length > 100) return;
  const existing = subscriptions.get(subscriptionId);
  if (existing) return renew(subscriptionId, existing);

  const ended = (status: number, error?: string) => send('api.event', { subscriptionId, ended: true, status, ...(error ? { error } : {}) });
  const url = parsePath(text(request.path));
  const owner = dispatchOwner && fromOwnersApp(request) ? dispatchOwner : null;
  if (owner) dispatch = owner;
  const refused = owner ? null : refusal('GET', url, true);
  if (refused || !url) { await ended(refused?.status ?? 400, refused?.error); return; }
  if (subscriptions.size >= MAX_STREAMS) { await ended(429, 'Too many live views of this agent are open.'); return; }

  const sub: Subscription = { controller: new AbortController(), lease: setTimeout(() => undefined, 0) };
  subscriptions.set(subscriptionId, sub);
  renew(subscriptionId, sub);
  try {
    const response = await dispatch(new Request(`${BRIDGE_ORIGIN}${url.pathname}${url.search}`, { method: 'GET', signal: sub.controller.signal }));
    if (!response.ok || !response.body || !(response.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
      let error = 'The agent didn\'t open this event stream.';
      try { const parsed = await response.json() as { error?: unknown }; if (typeof parsed.error === 'string') error = parsed.error; } catch { /* not JSON */ }
      endSubscription(subscriptionId);
      await ended(response.ok ? 502 : response.status, error);
      return;
    }
    await readEvents(response.body, async (event, data) => {
      if (subscriptions.get(subscriptionId) !== sub) return;
      await send('api.event', { subscriptionId, event, data });
    });
    if (subscriptions.get(subscriptionId) === sub) {
      endSubscription(subscriptionId);
      await ended(200);
    }
  } catch (err) {
    const wasOpen = subscriptions.get(subscriptionId) === sub;
    endSubscription(subscriptionId);
    // Ending a stream on purpose (unsubscribe, lease, disconnect) aborts it: nothing to report.
    if (wasOpen) {
      logger.warn({ err: err instanceof Error ? err.message : String(err), path: url.pathname }, 'Mercury Cloud bridge stream failed');
      await ended(502, 'The event stream stopped.');
    }
  }
}

/** Answer Cloud's api.unsubscribe. */
export function handleApiUnsubscribe(payload: unknown): void {
  const subscriptionId = text((payload as Record<string, unknown> | undefined)?.subscriptionId);
  if (subscriptionId) endSubscription(subscriptionId);
}
