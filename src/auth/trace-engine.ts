import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { getUrlOpeners } from '../utils/open-url.js';

/**
 * Connect Trace: asks Trace Engine on this computer for a key, which the
 * owner approves there after comparing a code (OAuth device flow). Adapted
 * from Trace Engine's own kit (Apache-2.0):
 * https://github.com/YourTraceApps/trace-engine/tree/main/kit
 */
const APP_NAME = 'Mercury Agent';
const OPEN_URL = 'traceengine://connect';
const DOWNLOAD_URL = 'https://www.yourtraceapp.com/engine/';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const START_TIMEOUT_MS = 20_000;
/** Trace Engine holds each token request open for up to 10 seconds while the owner decides. */
const REQUEST_TIMEOUT_MS = 30_000;

export interface TraceEngineConnection { baseUrl: string; apiKey: string }
export interface TraceEngineRequest {
  /** Shown here and in Trace Engine, to compare. */
  code: string;
  /** Resolves once approved; rejects when denied, expired or aborted. */
  approved: () => Promise<TraceEngineConnection>;
}

type Opener = (url: string) => Promise<boolean>;

async function openApp(url: string): Promise<boolean> {
  for (const { command, args } of getUrlOpeners(url)) {
    try {
      await promisify(execFile)(command, args, { windowsHide: true, timeout: 10_000 });
      return true;
    } catch {
      // Try the next opener.
    }
  }
  return false;
}

function stateDirectory(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'TraceEngine');
  if (process.platform === 'win32') return join(process.env.APPDATA || homedir(), 'TraceEngine');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'TraceEngine');
}

/** Trace Engine records its port here while it is running. */
async function readPort(): Promise<number | null> {
  try {
    const { port } = JSON.parse(await readFile(join(stateDirectory(), 'gateway.json'), 'utf-8')) as { port?: unknown };
    return typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
  } catch {
    return null;
  }
}

async function findPort(signal: AbortSignal, open: Opener): Promise<number> {
  const running = await readPort();
  if (running) return running;
  if (await open(OPEN_URL)) {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await delay(500, undefined, { signal });
      const port = await readPort();
      if (port) return port;
    }
  }
  throw new Error(`Trace Engine is not running. Install it from ${DOWNLOAD_URL}, open it, then try again.`);
}

async function post(port: number, path: string, payload: Record<string, string>, signal: AbortSignal): Promise<{ status: number; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    });
  } catch (err) {
    signal.throwIfAborted();
    throw new Error('Could not reach Trace Engine. Check that it is running.', { cause: err });
  }
  const body: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  return { status: response.status, body: body && typeof body === 'object' ? (body as Record<string, unknown>) : {} };
}

function isThisComputer(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'http:' && hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

/** Starts a request. Opens Trace Engine first when it isn't running. */
export async function requestTraceEngineKey(signal: AbortSignal, open: Opener = openApp): Promise<TraceEngineRequest> {
  const port = await findPort(signal, open);
  signal.throwIfAborted();
  const { status, body } = await post(port, '/oauth/device_authorization', { client_name: APP_NAME }, signal);
  const { device_code: deviceCode, user_code: code } = body;
  if (status !== 200 || typeof deviceCode !== 'string' || typeof code !== 'string' || !deviceCode || !code) {
    throw new Error('Trace Engine did not accept the request.');
  }
  const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 300;
  const interval = typeof body.interval === 'number' ? Math.max(1, body.interval) : 1;
  return { code, approved: () => waitForApproval(port, deviceCode, expiresIn, interval, signal) };
}

async function waitForApproval(port: number, deviceCode: string, expiresIn: number, interval: number, signal: AbortSignal): Promise<TraceEngineConnection> {
  const deadline = Date.now() + expiresIn * 1000;
  let wait = interval * 1000;
  while (Date.now() < deadline) {
    const { status, body } = await post(port, '/oauth/token', { grant_type: DEVICE_GRANT, device_code: deviceCode }, signal);
    if (status === 200) {
      const { access_token: apiKey, base_url: baseUrl } = body;
      if (typeof apiKey !== 'string' || !/^\S+$/.test(apiKey) || typeof baseUrl !== 'string' || !isThisComputer(baseUrl)) {
        throw new Error('Trace Engine sent an invalid response.');
      }
      return { baseUrl, apiKey };
    }
    if (body.error === 'access_denied') throw new Error('The request was denied in Trace Engine.');
    if (body.error === 'expired_token') break;
    if (body.error === 'slow_down') wait += 1000;
    else if (body.error !== 'authorization_pending') throw new Error('Could not connect to Trace Engine.');
    await delay(wait, undefined, { signal });
  }
  throw new Error('The request was not approved in time. Try again.');
}
