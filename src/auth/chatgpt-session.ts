import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { getMercuryHome } from '../utils/config.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ChatGPTSession {
  accessToken: string;
  refreshToken: string;
  /** ISO-8601 timestamp when the access token expires */
  expiresAt: string;
  /** ChatGPT account ID extracted from JWT (needed for API headers) */
  accountId: string;
  userEmail?: string;
  plan?: string;
  authenticatedAt: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const CHATGPT_OAUTH_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const CHATGPT_OAUTH_TOKEN_URL = 'https://auth.openai.com/oauth/token';
export const CHATGPT_DEVICE_AUTH_URL = 'https://auth.openai.com/api/accounts/deviceauth/usercode';
export const CHATGPT_DEVICE_TOKEN_URL = 'https://auth.openai.com/api/accounts/deviceauth/token';
export const CHATGPT_DEVICE_UI_URL = 'https://auth.openai.com/codex/device';
export const CHATGPT_BACKEND_API = 'https://chatgpt.com/backend-api';

// ---------------------------------------------------------------------------
// Session persistence
// ---------------------------------------------------------------------------

function getSessionPath(): string {
  return join(getMercuryHome(), 'chatgpt-session.json');
}

export function loadChatGPTSession(): ChatGPTSession | null {
  const path = getSessionPath();
  if (!existsSync(path)) return null;

  try {
    const raw = readFileSync(path, 'utf-8');
    const session = JSON.parse(raw) as ChatGPTSession;
    if (!session.accessToken || !session.refreshToken) return null;
    return session;
  } catch {
    return null;
  }
}

export function saveChatGPTSession(session: ChatGPTSession): void {
  // A rotating token pair must reach disk together. Keep the temporary
  // file under keys/ so Mercury's file tools cannot read credentials.
  const dir = join(getMercuryHome(), 'keys');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `chatgpt-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, JSON.stringify(session, null, 2), { flag: 'wx', mode: 0o600 });
    renameSync(temp, getSessionPath());
  } finally {
    try { unlinkSync(temp); } catch { /* already renamed */ }
  }
}

export function clearChatGPTSession(): void {
  const path = getSessionPath();
  if (existsSync(path)) {
    writeFileSync(path, '{}', 'utf-8');
  }
}

// ---------------------------------------------------------------------------
// Token validity
// ---------------------------------------------------------------------------

export function isChatGPTSessionValid(session: ChatGPTSession | null): boolean {
  if (!session || !session.accessToken) return false;
  if (!session.expiresAt) return true;
  // Consider expired 60s early to avoid edge-case failures
  return Date.now() < new Date(session.expiresAt).getTime() - 60_000;
}

// ---------------------------------------------------------------------------
// JWT helpers
// ---------------------------------------------------------------------------

/**
 * Decode a JWT payload without verifying signature.
 */
export function decodeJwtPayload(token: string): Record<string, any> {
  const parts = token.split('.');
  if (parts.length < 2) throw new Error('Invalid JWT');
  const payload = parts[1]!;
  // base64url → base64
  const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
  const json = Buffer.from(base64, 'base64').toString('utf-8');
  return JSON.parse(json);
}

/**
 * Extract the ChatGPT account ID from an OAuth access token JWT.
 */
export function extractAccountId(accessToken: string): string {
  try {
    const claims = decodeJwtPayload(accessToken);
    // Try multiple known claim paths
    const authClaim = claims['https://api.openai.com/auth'] as Record<string, any> | undefined;
    if (authClaim?.chatgpt_account_id) return authClaim.chatgpt_account_id;
    if (claims.chatgpt_account_id) return claims.chatgpt_account_id;
    // Fallback: organizations array
    if (Array.isArray(claims.organizations) && claims.organizations[0]?.id) {
      return claims.organizations[0].id;
    }
    throw new Error('Could not find chatgpt_account_id in JWT claims');
  } catch (err: any) {
    throw new Error(`Failed to extract account ID from token: ${err.message}`);
  }
}

/**
 * Extract email from an OAuth access token or id_token JWT.
 */
export function extractEmail(token: string): string | undefined {
  try {
    const claims = decodeJwtPayload(token);
    const profile = claims['https://api.openai.com/profile'] as Record<string, any> | undefined;
    return profile?.email ?? claims.email;
  } catch {
    return undefined;
  }
}

/**
 * Extract plan type from an OAuth access token JWT.
 */
export function extractPlan(token: string): string | undefined {
  try {
    const claims = decodeJwtPayload(token);
    const authClaim = claims['https://api.openai.com/auth'] as Record<string, any> | undefined;
    return authClaim?.chatgpt_plan_type ?? claims.chatgpt_plan_type;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Token refresh
// ---------------------------------------------------------------------------

// The picker, Settings and a turn can all see the same expired token.
// A rotating refresh token must only be exchanged once.
let pending: { session: ChatGPTSession; result: Promise<ChatGPTSession | null> } | undefined;

function sameLogin(a: ChatGPTSession, b: ChatGPTSession): boolean {
  return a.accountId === b.accountId && a.authenticatedAt === b.authenticatedAt;
}

function sameTokens(a: ChatGPTSession, b: ChatGPTSession): boolean {
  return a.accessToken === b.accessToken && a.refreshToken === b.refreshToken;
}

export class ChatGPTRefreshError extends Error {
  constructor(status?: number) {
    super(status === 400 || status === 401 || status === 403
      ? 'ChatGPT rejected session renewal. Sign in again with `mercury doctor`.'
      : `ChatGPT could not renew this session${status ? ` (HTTP ${status})` : ''}. Try again or sign in with \`mercury doctor\`.`);
  }
}

// Preserve the nullable result expected by setup and local expiry checks.
export function refreshChatGPTToken(session: ChatGPTSession): Promise<ChatGPTSession | null> {
  return renew(session).catch(() => null);
}

async function renew(session: ChatGPTSession): Promise<ChatGPTSession | null> {
  const current = loadChatGPTSession();
  if (!current || !sameLogin(current, session)) return null;
  // A late 401 can arrive after another request finished refreshing.
  if (!sameTokens(current, session)) return isChatGPTSessionValid(current) ? current : null;
  if (pending && sameLogin(pending.session, session) && sameTokens(pending.session, session)) {
    return pending.result;
  }
  const result = exchangeRefreshToken(session);
  pending = { session, result };
  try {
    return await result;
  } finally {
    if (pending?.result === result) pending = undefined;
  }
}

async function exchangeRefreshToken(session: ChatGPTSession): Promise<ChatGPTSession | null> {
  try {
    const response = await fetch(CHATGPT_OAUTH_TOKEN_URL, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken,
        client_id: CHATGPT_OAUTH_CLIENT_ID,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) throw new ChatGPTRefreshError(response.status);

    const data = (await response.json()) as Record<string, any>;
    const accessToken = data.access_token;
    if (typeof accessToken !== 'string' || !accessToken) return null;
    const refreshToken = data.refresh_token || session.refreshToken;
    if (typeof refreshToken !== 'string') return null;
    const expiresIn = (data.expires_in as number) || 3600;

    const accountId = extractAccountId(accessToken);
    if (accountId !== session.accountId) return null;
    const email = extractEmail(accessToken);
    const plan = extractPlan(accessToken);

    const newSession: ChatGPTSession = {
      accessToken,
      refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      accountId,
      userEmail: email ?? session.userEmail,
      plan: plan ?? session.plan,
      authenticatedAt: session.authenticatedAt,
    };

    // Never resurrect a logout or overwrite a newer login during the exchange.
    const current = loadChatGPTSession();
    if (!current || !sameLogin(current, session)) return null;
    if (!sameTokens(current, session)) return isChatGPTSessionValid(current) ? current : null;
    saveChatGPTSession(newSession);
    return newSession;
  } catch (err) {
    if (err instanceof ChatGPTRefreshError) throw err;
    return null;
  }
}

/** Replay a repeatable request once, only on an explicit pre-stream expiry. */
export async function fetchWithChatGPTSession(
  session: ChatGPTSession,
  send: (session: ChatGPTSession) => Promise<Response>,
  signal?: AbortSignal | null,
): Promise<Response> {
  const response = await send(session);
  if (response.status !== 401 || signal?.aborted) return response;
  // The backend also sends JSON with a text/plain content type. Leave the
  // original body intact for the SDK on unrelated authentication errors.
  const body = await response.clone().json().catch(() => null) as {
    error?: { code?: string }; detail?: { code?: string };
  } | null;
  if (body?.error?.code !== 'token_expired' && body?.detail?.code !== 'token_expired') return response;
  if (signal?.aborted) return response;

  const refreshed = await renew(session);
  if (signal?.aborted) return response;
  if (!refreshed) throw new ChatGPTRefreshError();
  return send(refreshed);
}

/**
 * Get a valid session, refreshing the token if needed.
 * Returns null if no session exists or refresh fails.
 */
export async function getValidChatGPTSession(): Promise<ChatGPTSession | null> {
  const session = loadChatGPTSession();
  if (!session) return null;

  if (isChatGPTSessionValid(session)) return session;

  // Try refreshing
  if (session.refreshToken) {
    return refreshChatGPTToken(session);
  }

  return null;
}
