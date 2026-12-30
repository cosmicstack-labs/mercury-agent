/* ═══════════════════════════════════════════════════════════════
   Connecting to a Mercury on another machine with what its owner
   was shown there: a pairing code (from `/server pair` on a computer,
   or "Connect a device" for an agent hosted on Mercury Cloud) or a
   device token (mdt_…). The phone apps take the same two.
   A code is traded for a device token at POST /api/auth/pair; this is
   not a password: a code works once, for a few minutes (ADR-050).
   ═══════════════════════════════════════════════════════════════ */

import { ApiError } from "./client";

/** The runtime's pairing alphabet (Crockford base32, no I L O U). */
const PAIR_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PAIR_CODE_LENGTH = 25;

/** What was typed, read the way the runtime reads it: letters and digits only, upper case, O as 0, I and L as 1. */
export function normalizePairCode(typed: string): string {
  return typed
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

export type ConnectSecret = { kind: "token"; token: string; deviceId: string | null } | { kind: "code"; code: string };

/**
 * A device token or a pairing code, told apart by what was pasted.
 * Throws a message to show when it is neither.
 */
export function readConnectSecret(typed: string): ConnectSecret {
  const compact = typed.replace(/\s+/g, "");
  if (/^mdt_/i.test(compact)) {
    const token = compact;
    // mdt_<8 hex device id>_<64 hex>, as a Mercury or Mercury Cloud makes it.
    const m = /^mdt_([0-9a-f]{8})_[0-9a-f]{64}$/.exec(token);
    if (!m) throw new Error("That device token isn't complete. Copy the whole line that starts with mdt_.");
    return { kind: "token", token, deviceId: m[1]! };
  }
  const code = normalizePairCode(compact);
  if (code.length === PAIR_CODE_LENGTH && [...code].every((c) => PAIR_ALPHABET.includes(c))) return { kind: "code", code };
  if (code.length >= 5 && code.length < PAIR_CODE_LENGTH && [...code].every((c) => PAIR_ALPHABET.includes(c))) {
    throw new Error(`That pairing code is ${code.length} characters; a whole one has ${PAIR_CODE_LENGTH}. Copy all of it.`);
  }
  throw new Error("Enter a pairing code (25 letters and numbers) or a device token (mdt_…).");
}

/** "7K3MQ-…": groups of five, as the code is shown. */
export function displayPairCode(code: string): string {
  return (code.match(/.{1,5}/g) ?? []).join("-");
}

export interface PairResult {
  token: string;
  deviceId: string | null;
}

/**
 * POST /api/auth/pair: trades a one-time code for a device token.
 * A hosted agent first needs the owner to allow the device in Mercury
 * Cloud (403 with waitingForOwner); the same code then works again.
 */
export async function pairWithCode(baseUrl: string, code: string, deviceName: string, timeoutMs = 15000): Promise<PairResult> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/auth/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: normalizePairCode(code), deviceName, platform: "desktop" }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const said = typeof body.error === "string" ? body.error : null;
  if (res.ok) {
    if (typeof body.token !== "string") throw new ApiError("Mercury didn't send a device token.", res.status);
    const device = body.device as { id?: unknown } | undefined;
    const fromToken = /^mdt_([0-9a-f]{8})_/.exec(body.token)?.[1] ?? null;
    return { token: body.token, deviceId: typeof device?.id === "string" ? device.id : fromToken };
  }
  const retry = res.headers.get("Retry-After");
  if (res.status === 401) throw new ApiError(said ?? "That pairing code isn't valid or has run out. Make a new one and try again.", 401, null, body);
  if (res.status === 404) throw new ApiError("That Mercury is too old to pair with a code. Update it, or connect with a device token.", 404, null, body);
  if (res.status === 403 && body.waitingForOwner === true) {
    throw new ApiError(said ?? "Allow this device first in Mercury Cloud, then press Connect again with the same code.", 403, null, body);
  }
  if (res.status === 403) {
    throw new ApiError(
      said ?? (body.remoteOff !== undefined ? "Remote access is turned off on that Mercury. Turn it on with /server on the computer it runs on." : "That Mercury didn't allow this connection."),
      403, null, body,
    );
  }
  throw new ApiError(said ?? `Pairing failed (${res.status})`, res.status, retry ? Number(retry) : null, body);
}

/** How this computer introduces itself to the Mercury it pairs with. */
export function desktopDeviceName(): string {
  const p = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const os = /Mac/i.test(p) ? "Mac" : /Windows/i.test(p) ? "Windows" : /Linux/i.test(p) ? "Linux" : "";
  return os ? `Mercury Desktop on ${os}` : "Mercury Desktop";
}
