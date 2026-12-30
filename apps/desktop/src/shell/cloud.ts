/* ═══════════════════════════════════════════════════════════════
   Cloud mode — this same app, opened in a browser at Mercury Cloud's /app.

   There is no runtime address and no device token here: every call goes to
   Mercury Cloud with the person's Cloud sign-in, and Cloud passes it to the
   chosen agent over its bridge. The agent still decides what is allowed (its
   own route list and owner approvals), and Cloud still applies the person's
   plan. A connection in this mode is one of their Cloud agents, with the
   address `cloud://<agent id>`.
   ═══════════════════════════════════════════════════════════════ */

const API_URL = (import.meta.env.VITE_MERCURY_CLOUD_API as string | undefined)?.replace(/\/+$/, "") ?? "";
const WS_URL = (import.meta.env.VITE_MERCURY_CLOUD_WS as string | undefined) ?? "";
const SCHEME = "cloud://";

/** True when this build is the one Mercury Cloud serves. */
export const isCloud: boolean = API_URL !== "";

export function cloudBaseUrl(agentId: string): string {
  return `${SCHEME}${agentId}`;
}

/** The agent a `cloud://` address names, or null for an ordinary address. */
export function cloudAgentId(baseUrl: string): string | null {
  return baseUrl.startsWith(SCHEME) ? baseUrl.slice(SCHEME.length) : null;
}

/** The Cloud sign-in, kept by Mercury Cloud's own pages on this origin. */
export function cloudToken(): string | null {
  try { return localStorage.getItem("jwt"); } catch { return null; }
}

/** Where to send someone who is not signed in to Mercury Cloud. */
export function cloudSignIn(): void {
  window.location.assign("/auth/login");
}

export interface CloudAgent {
  id: string;
  name: string;
  online?: boolean;
  status?: string;
}

async function cloudFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = cloudToken();
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers as Record<string, string> | undefined) },
  });
}

/** The person's agents, as Mercury Cloud lists them. */
export async function listCloudAgents(): Promise<CloudAgent[]> {
  const res = await cloudFetch("/v1/agents");
  if (res.status === 401) { cloudSignIn(); return []; }
  if (!res.ok) throw new Error(`Mercury Cloud did not list your agents (${res.status}).`);
  const data = (await res.json()) as unknown;
  return Array.isArray(data) ? (data as CloudAgent[]).filter((a) => a && typeof a.id === "string") : [];
}

/**
 * One call to the agent's API, through Cloud. The answer keeps the agent's
 * status and body, so callers read it exactly as a direct answer. Cloud's
 * own 401 means the Cloud sign-in ended; an agent's 401 arrives as 502.
 */
export async function bridgeRequest(agentId: string, path: string, init: RequestInit = {}): Promise<Response> {
  if (init.body instanceof FormData) {
    return new Response(JSON.stringify({ error: "Sending files isn\u2019t available from Mercury Cloud yet." }), { status: 501, headers: { "Content-Type": "application/json" } });
  }
  const approval = (init.headers as Record<string, string> | undefined)?.["X-Mercury-Approval"];
  let body: unknown;
  if (typeof init.body === "string" && init.body) {
    try { body = JSON.parse(init.body); } catch { body = init.body; }
  }
  const res = await cloudFetch(`/v1/agents/${encodeURIComponent(agentId)}/bridge`, {
    method: "POST",
    signal: init.signal,
    body: JSON.stringify({ method: (init.method ?? "GET").toUpperCase(), path, ...(body !== undefined ? { body } : {}), ...(approval ? { approval } : {}) }),
  });
  if (res.status === 401 && res.headers.get("X-Mercury-Bridge") !== "agent") cloudSignIn();
  return res;
}

/* ── Live events ─────────────────────────────────────────────────
   Cloud delivers an agent's event stream over its own WebSocket: the app
   asks for a stream (subscribe), renews it while it wants it, and reads
   `api.event` frames that carry its subscription id. One socket serves
   every stream. */

type Listener = (payload: Record<string, unknown>) => void;
const listeners = new Map<string, Listener>();
let socket: WebSocket | null = null;
let socketTimer: ReturnType<typeof setTimeout> | null = null;

function ensureSocket(): void {
  if (socket || listeners.size === 0) return;
  const token = cloudToken();
  if (!token || !WS_URL) return;
  const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
  socket = ws;
  ws.onmessage = (message) => {
    let frame: { type?: string; data?: { type?: string; payload?: Record<string, unknown> } };
    try { frame = JSON.parse(String(message.data)); } catch { return; }
    const payload = frame.type === "agent.event" && frame.data?.type === "api.event" ? frame.data.payload : undefined;
    const id = payload && typeof payload.subscriptionId === "string" ? payload.subscriptionId : "";
    if (payload && id) listeners.get(id)?.(payload);
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    if (listeners.size > 0 && !socketTimer) socketTimer = setTimeout(() => { socketTimer = null; ensureSocket(); }, 2000);
  };
  ws.onerror = () => { try { ws.close(); } catch { /* already closing */ } };
}

const RENEW_MS = 30_000;

export interface CloudStreamHandlers {
  onOpen?: () => void;
  onClose?: (reason: "error" | "unauthorized" | "closed") => void;
  onEvent: (event: string, data: string) => void;
}

/** An agent event stream through Cloud, with the same shape as a direct one. */
export function openCloudStream(agentId: string, path: string, handlers: CloudStreamHandlers): { close(): void; readonly open: boolean } {
  const subscriptionId = crypto.randomUUID();
  const base = `/v1/agents/${encodeURIComponent(agentId)}/bridge`;
  let open = false;
  let closed = false;

  const subscribe = async () => {
    if (closed) return;
    try {
      const res = await cloudFetch(`${base}/subscribe`, { method: "POST", body: JSON.stringify({ subscriptionId, path }) });
      if (res.status === 401) { closed = true; open = false; handlers.onClose?.("unauthorized"); cloudSignIn(); return; }
      if (!res.ok) { if (open) { open = false; handlers.onClose?.("error"); } return; }
      if (!open) { open = true; handlers.onOpen?.(); }
    } catch {
      if (open) { open = false; handlers.onClose?.("error"); }
    }
  };

  listeners.set(subscriptionId, (payload) => {
    if (payload.ended === true) { if (open) { open = false; handlers.onClose?.("error"); } return; }
    const data = payload.data;
    try {
      handlers.onEvent(typeof payload.event === "string" ? payload.event : "message", typeof data === "string" ? data : JSON.stringify(data ?? null));
    } catch { /* a handler's bug must not end the stream */ }
  });
  ensureSocket();
  void subscribe();
  const timer = setInterval(() => void subscribe(), RENEW_MS);

  return {
    close() {
      closed = true;
      open = false;
      clearInterval(timer);
      listeners.delete(subscriptionId);
      void cloudFetch(`${base}/unsubscribe`, { method: "POST", body: JSON.stringify({ subscriptionId }) }).catch(() => undefined);
      if (listeners.size === 0 && socket) { const ws = socket; socket = null; try { ws.close(); } catch { /* closed */ } }
      handlers.onClose?.("closed");
    },
    get open() { return open; },
  };
}
