/* ═══════════════════════════════════════════════════════════════
   The runtime's endpoints the desktop uses. Paths are the contract;
   see docs/api-contract.md.
   ═══════════════════════════════════════════════════════════════ */

import { http, ApiError } from "./client";
import type { ChatEffort, ImageIntent, MediaModelsResponse, SaveCollection, TurnsInfo, VoiceReplies } from "./types";
import type { CommandEntry } from "~/views/chat/picker";
import type { SkillDraft,
  BotActivityEvent, BotApproval, BotInboxEntry, BotManifest, BotPlan, CrewSpec, BotRunRecord, BotStatus, BotTier, BotTierId, ChatMessage, ChatSettings, ChatThread, CodeStatus, HealthInfo,
  McpServer, ModelsResponse, CodeMode, CostReport, Deliverable, RunTranscript, OwnerApproval, OwnerTask, PluginItem, ReasoningChoice, Skill, DeviceSummary, PairShown, PairStatus,
} from "./types";

export const health = {
  get: () => http.get<HealthInfo>("/api/health"),
  /** Probe any runtime with an explicit token, before it is configured. */
  probe: async (baseUrl: string, token: string | null, timeoutMs = 5000): Promise<HealthInfo> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/health`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: controller.signal });
      if (!res.ok) throw new ApiError(res.status === 404 || res.status === 401 ? "Unauthorized" : `Health check failed (${res.status})`, res.status);
      return (await res.json()) as HealthInfo;
    } finally {
      clearTimeout(timer);
    }
  },
};

export const auth = {
  /** Sign a device out on a runtime it may not be connected to right now (removing a remote connection). */
  revokeAt: async (baseUrl: string, token: string): Promise<void> => {
    await fetch(`${baseUrl.replace(/\/+$/, "")}/api/auth/token/revoke`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4000) });
  },
  devices: () => http.get<{ devices: DeviceSummary[]; current: string | null }>("/api/auth/devices"),
  revokeDevice: (id: string) => http.delete<{ success: boolean }>(`/api/auth/devices/${encodeURIComponent(id)}`),
  revokeSelf: () => http.post<{ success: boolean }>("/api/auth/token/revoke"),
};

/** Owner tasks (ADR-048): what only the owner can do, answered from any of their apps. */
export const ownerTasks = {
  pending: () => http.get<{ pending: OwnerTask[] }>("/api/owner/tasks").then((r) => r.pending),
  answer: (id: string, answer: string) => http.post<{ task: OwnerTask }>(`/api/owner/tasks/${encodeURIComponent(id)}`, { answer }),
  decline: (id: string) => http.post<{ task: OwnerTask }>(`/api/owner/tasks/${encodeURIComponent(id)}`, { decline: true }),
};

export interface RemoteSettings { enabled: boolean; allowIps: string[]; allowShell: boolean; maxDevices: number; idleDays: number }
export interface SecurityFinding { level: "ok" | "info" | "warn" | "risk"; title: string; detail?: string; fix?: string }
export interface PairedDevice { id: string; name: string; platform: string; createdAt: string; lastSeenAt: string | null; lastIp?: string; approvedBy?: string; expiresAt?: string | null }
export interface SecurityStatus {
  remote: RemoteSettings;
  devices: PairedDevice[];
  browsers: number;
  pending: OwnerApproval[];
  approvalRoutes: string[];
  lastRemote: { at: number; proxied: boolean; clientIpKnown: boolean; ip: string } | null;
  check: { summary: string; findings: SecurityFinding[] };
  /** The address pairing QR codes carry (Mercury 1.5.6+). */
  phone?: { saved: string | null; address: string | null; source: "saved" | "tailscale" | null; problem: string | null };
}

/** Remote access and its security (/server), on the runtime's own computer only. */
export const server = {
  status: () => http.get<SecurityStatus>("/api/security/status"),
  setRemote: (patch: Partial<RemoteSettings>) => http.put<unknown>("/api/security/remote", patch),
  createDevice: (name: string) => http.post<{ token: string; device: PairedDevice }>("/api/security/devices", { name, platform: "manual" }),
  revokeDevice: (id: string) => http.delete<{ success: boolean }>(`/api/security/devices/${encodeURIComponent(id)}`),
  revokeAll: () => http.delete<{ revoked: number }>("/api/security/devices"),
  /** The address pairing QR codes send phones to; null clears it (Mercury finds Tailscale Serve itself). */
  /** A one-time link that signs this computer's browser into the dashboard (this computer only). */
  browserLink: () => http.post<{ url: string }>("/api/security/browser-link", {}),
  setAddress: (address: string | null) => http.put<{ ok: boolean; address: string | null; message: string }>("/api/security/address", { address, by: "desktop" }),
};

/** The owner's security questions, on the runtime's own computer. */
export const security = {
  approvals: () => http.get<{ pending: OwnerApproval[]; routes: string[] }>("/api/security/approvals"),
  decide: (id: string, decision: "allow" | "deny") => http.post<{ approval: OwnerApproval }>(`/api/security/approvals/${encodeURIComponent(id)}`, { decision, by: "desktop" }),
  /** A question this device asked (a 428): how it stands. */
  status: (id: string) => http.get<{ status: OwnerApproval["status"]; code?: string }>(`/api/security/approvals/${encodeURIComponent(id)}/status`),
  pair: (address?: string) => http.post<PairShown>("/api/security/pair", { address, by: "desktop" }),
  pairStatus: (id: string) => http.get<PairStatus>(`/api/security/pair/${encodeURIComponent(id)}`),
  cancelPair: () => http.delete<{ cancelled: boolean }>("/api/security/pair"),
  setRemote: (patch: { enabled?: boolean }) => http.put<unknown>("/api/security/remote", patch),
};

export const chat = {
  threads: () => http.get<{ threads: ChatThread[] }>("/api/chat/threads"),
  thread: (id: string) => http.get<ChatThread>(`/api/chat/threads/${encodeURIComponent(id)}`),
  createThread: (title?: string) => http.post<ChatThread>("/api/chat/threads", { title }),
  renameThread: (id: string, title: string) => http.put<{ id: string; title: string }>(`/api/chat/threads/${encodeURIComponent(id)}/title`, { title }),
  deleteThread: (id: string) => http.post<{ deleted: boolean }>(`/api/chat/threads/${encodeURIComponent(id)}/delete`, { confirmSessionId: id }),
  send: (content: string, sessionId?: string, attachments?: Array<{ name: string; data: string }>, code?: { programming: string; cwd?: string }, media?: ImageIntent) =>
    http.post<{ sent: boolean; sessionId: string }>("/api/chat/send", { content, sessionId, ...(attachments?.length ? { attachments } : {}), ...(code ?? {}), ...(media ? { media } : {}) }),
  /**
   * Interrupt a running turn (same as /stop). With a thread, only that chat's
   * turn stops (runtimes that run chats at once); without one, everything.
   * Needs the "chat.stop" feature.
   */
  stop: (threadId?: string | null, opts?: { keepQueued?: boolean }) =>
    http.post<{ ok: boolean; note?: string }>("/api/chat/stop", threadId ? { threadId, ...(opts?.keepQueued ? { keepQueued: true } : {}) } : {}),
  /** Take back your last message and the reply (stop the turn first); returns your text. */
  save: (threadId: string, saved: boolean, collectionId?: string) => http.post<{ id: string; saved: boolean; savedAt: string | null; collectionId?: string | null }>(`/api/chat/threads/${encodeURIComponent(threadId)}/save`, collectionId ? { saved, collectionId } : { saved }),
  /** Collections of saved chats, "Saved" (the default) first. Needs a runtime with collections. */
  collections: () => http.get<{ collections: SaveCollection[] }>("/api/chat/collections"),
  createCollection: (name: string) => http.post<{ collection: SaveCollection; collections: SaveCollection[] }>("/api/chat/collections", { name }),
  renameCollection: (id: string, name: string) => http.put<{ collections: SaveCollection[] }>(`/api/chat/collections/${encodeURIComponent(id)}`, { name }),
  deleteCollection: (id: string) => http.delete<{ moved: number; collections: SaveCollection[] }>(`/api/chat/collections/${encodeURIComponent(id)}`),
  undo: (threadId: string, content: string) => http.post<{ ok: boolean; content: string; removed: number }>(`/api/chat/threads/${encodeURIComponent(threadId)}/undo`, { content }),
  answer: (promptId: string, action: string, targetId?: string) => http.post<{ resolved: boolean }>(`/api/chat/permission/${encodeURIComponent(promptId)}`, { action, targetId }),
  /** Which chats are working now, which wait for a slot, and how many may run at once. */
  running: () => http.get<TurnsInfo>("/api/chat/running"),
  /** How many chats may run at once: 0 = automatic, else 1–16. Applies at once. */
  setConcurrency: (maxTurns: number) => http.put<TurnsInfo>("/api/chat/concurrency", { maxTurns }),
  /** Put this chat's waiting message first in line. */
  queueFirst: (threadId: string) => http.post<{ moved: number }>(`/api/chat/threads/${encodeURIComponent(threadId)}/queue/first`, {}),
  /** This chat's research: on for the next message, the run going now, or its last one. */
  research: (threadId: string) => http.get<{ armed: boolean; planFirst?: boolean; topic?: string | null; run: import("./types").ResearchSnapshot | null }>(`/api/chat/threads/${encodeURIComponent(threadId)}/research`),
  /** Stop searching and write the report from what was read. */
  finishResearch: (threadId: string) => http.post<{ ok: boolean }>(`/api/chat/threads/${encodeURIComponent(threadId)}/research/finish`, {}),
  /** Research off for this chat's next message. */
  researchOff: (threadId: string) => http.post<{ ok: boolean }>(`/api/chat/threads/${encodeURIComponent(threadId)}/research/off`, {}),
  /** Start (with these sub-questions) or cancel a proposed research plan. */
  answerResearchPlan: (id: string, action: "start" | "cancel", questions?: string[]) => http.post<{ ok: boolean }>(`/api/chat/research/plan/${encodeURIComponent(id)}`, { action, questions }),
  /** Every slash command with what it does (the "/" picker). */
  commands: () => http.get<{ commands: CommandEntry[] }>("/api/chat/commands").then((r) => r.commands),
  settings: () => http.get<ChatSettings>("/api/chat/settings"),
  updateSettings: (patch: Partial<ChatSettings>) => http.put<ChatSettings>("/api/chat/settings", patch),
  models: (sessionId?: string | null) => http.get<ModelsResponse>(`/api/chat/models${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ""}`),
  /** The reply this chat is working on now, as far as it got (runtimes from ADR-041 on). */
  live: (id: string) => http.get<{ running: boolean; startedAt?: number; activity?: string; trace?: unknown; text?: string }>(`/api/chat/threads/${encodeURIComponent(id)}/live`),
  /** This chat's effort: a level, "auto", or null for the model's default (#188). */
  setEffort: (sessionId: string, level: ReasoningChoice | null) => http.post<{ ok: boolean; effort: ChatEffort }>("/api/chat/effort", { sessionId, level }),
  switchModel: (provider: string, model?: string) => http.post<{ ok: boolean; message: string }>("/api/chat/models/switch", { provider, model }),
  setReasoning: (provider: string, model: string, reasoning: ReasoningChoice | null) => http.post<{ ok: boolean }>("/api/chat/models/prefs", { provider, model, reasoning }),
};

export const workspace = {
  info: () => http.get<{ cwd: string; projectName: string; projectType: string; isGit: boolean; branch: string; remoteUrl: string }>("/api/workspace/info"),
  setRoot: (path: string) => http.put<{ success: boolean; workspace: string }>("/api/workspace/root", { path }),
  tree: (path?: string) => http.get<{ root: string; currentPath: string; items: Array<{ name: string; path: string; isDirectory: boolean; type: string; size?: number; ext?: string }> }>(`/api/workspace/tree${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  file: (path: string) => http.get<{ path: string; name: string; size: number; truncated: boolean; content: string; ext: string }>(`/api/workspace/file?path=${encodeURIComponent(path)}`),
};

export const git = {
  status: () => http.get<{ branch: string; upstream: string; ahead: number; behind: number; files: Array<{ path: string; status: string; staged: boolean }>; cwd: string }>("/api/git/status"),
  diff: (file: string) => http.get<{ diff: string }>(`/api/git/diff?file=${encodeURIComponent(file)}`),
};

export const code = {
  status: () => http.get<CodeStatus>("/api/code/status"),
  set: (state: CodeMode) => http.post<{ state: string; active: boolean }>("/api/code/set", { state }),
};

export const bots = {
  list: () => http.get<{ bots: BotStatus[]; available: boolean; unread?: number }>("/api/bots"),
  get: (id: string) => http.get<{ bot: BotManifest; state: BotStatus | null; journal: BotRunRecord[] }>(`/api/bots/${encodeURIComponent(id)}`),
  message: (id: string, message: string) => http.post<{ accepted: boolean; jobId?: string; reasonCode?: string }>(`/api/bots/${encodeURIComponent(id)}/message`, { message }),
  enable: (id: string) => http.post<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/enable`),
  disable: (id: string) => http.post<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/disable`),
  stop: (id: string) => http.post<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/stop`),
  remove: (id: string) => http.delete<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}`),
  /** The live feed's recent past, oldest first (the bots stream sends what happens next). */
  activity: (bots: string[], limit = 400) => http.get<{ events: BotActivityEvent[]; now: number }>(`/api/bots/activity?bots=${encodeURIComponent(bots.join(","))}&limit=${limit}`),
  journal: (id: string, limit = 60) => http.get<{ journal: BotRunRecord[] }>(`/api/bots/${encodeURIComponent(id)}/journal?limit=${limit}`),
  run: (id: string, runId: string) => http.get<RunTranscript>(`/api/bots/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`),
  outputs: (id: string) => http.get<{ outputs: Deliverable[] }>(`/api/bots/${encodeURIComponent(id)}/outputs`),
  outputPreview: (id: string, name: string) => http.get<{ preview: string; truncated: boolean }>(`/api/bots/${encodeURIComponent(id)}/outputs/${encodeURIComponent(name)}/preview`),
  outputDownloadPath: (id: string, name: string) => `/api/bots/${encodeURIComponent(id)}/outputs/${encodeURIComponent(name)}/download`,
  deleteOutput: (id: string, name: string) => http.delete<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/outputs/${encodeURIComponent(name)}`),
  cost: (days: number) => http.get<CostReport>(`/api/bots-cost?days=${days}`),
  avatarUrl: (id: string) => `/api/bots/${encodeURIComponent(id)}/avatar`,
  runNow: (id: string) => http.post<{ accepted: boolean }>(`/api/bots/${encodeURIComponent(id)}/run`, {}),
  /** Resume a stopped bot (and its switched-off routines). */
  start: (id: string) => http.post<{ ok: boolean; message: string }>(`/api/bots/${encodeURIComponent(id)}/start`, {}),
  create: (input: { id: string; name: string; description?: string; persona?: string; tier?: BotTierId; manifest?: Partial<BotManifest> }) =>
    http.post<{ bot: BotManifest }>("/api/bots", input),
  update: (id: string, patch: Partial<BotManifest>) => http.patch<{ bot: BotManifest }>(`/api/bots/${encodeURIComponent(id)}`, patch),
  persona: (id: string) => http.get<{ persona: string }>(`/api/bots/${encodeURIComponent(id)}/persona`).then((r) => r.persona),
  setPersona: (id: string, persona: string) => http.put<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/persona`, { persona }),
  tiers: () => http.get<{ tiers: BotTier[] }>("/api/bots/tiers").then((r) => r.tiers),
  setTier: (id: string, tier: BotTierId) => http.put<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/permissions`, { tier }),
  inbox: (opts: { unread?: boolean; bot?: string; limit?: number } = {}) =>
    http.get<{ entries: BotInboxEntry[]; unread: number }>(`/api/bots/inbox?limit=${opts.limit ?? 100}${opts.unread ? "&unread=1" : ""}${opts.bot ? `&bot=${encodeURIComponent(opts.bot)}` : ""}`),
  markRead: (ids?: string[]) => http.post<{ ok: boolean; unread: number }>("/api/bots/inbox/read", ids ? { ids } : {}),
  /** The persona builder: rough instructions → the structured persona. Nothing is saved. */
  buildPersona: (text: string, name: string) => http.post<{ persona: string }>("/api/bots/persona-builder", { text, name }).then((r) => r.persona),
  /** Solo or fleet for this job, with a proposed crew. fleet: true = you already chose a fleet. */
  plan: (input: { name: string; description: string; persona: string; fleet?: boolean }) => http.post<{ plan: BotPlan; maxCrew: number }>("/api/bots/plan", input),
  promote: (id: string) => http.post<{ ok: boolean }>(`/api/bots/${encodeURIComponent(id)}/promote`, {}),
  /** Mercury designs and adds crew to a lead, in the background (roster updates arrive live). */
  autoCrew: (id: string) => http.post<{ accepted: boolean }>(`/api/bots/${encodeURIComponent(id)}/autocrew`, {}),
  addCrew: (leadId: string, crew: CrewSpec & { tier?: BotTierId }) => http.post<{ bot: BotManifest }>(`/api/bots/${encodeURIComponent(leadId)}/crew`, crew),
  approvals: () => http.get<{ approvals: BotApproval[] }>("/api/bots/approvals").then((r) => r.approvals),
  answer: (approvalId: string, answer: "yes" | "always" | "no") => http.post<{ ok: boolean }>(`/api/bots/approvals/${encodeURIComponent(approvalId)}`, { answer }),
  dlq: (id: string) => http.get<{ dlq: Array<{ id: string; prompt: string; reasonCode?: string; createdAt: number }> }>(`/api/bots/${encodeURIComponent(id)}/dlq`),
  replay: (id: string, jobId: string) => http.post<{ accepted: boolean }>(`/api/bots/${encodeURIComponent(id)}/replay/${encodeURIComponent(jobId)}`, {}),
};

export const plugins = {
  list: (refresh = false) => http.get<{ items: PluginItem[]; catalogError?: string; stale: boolean; safeMode: boolean }>(`/api/plugins${refresh ? "?refresh=1" : ""}`),
  install: (source: string, opts: { enable?: boolean; force?: boolean } = {}) =>
    http.post<{ id: string; name: string; version: string; unchanged?: boolean; tier?: string; verified?: boolean }>("/api/plugins/install", { source, ...opts }),
  /** Full detail: settings with values (secrets as isSet), groups, what's missing. */
  info: (id: string) => http.get<{ plugin: PluginItem | null }>(`/api/plugins/${encodeURIComponent(id)}`).then((r) => r.plugin),
  setSetting: (id: string, key: string, value: unknown) => http.post<{ ok: boolean }>(`/api/plugins/${encodeURIComponent(id)}/settings`, { key, value }),
  rollback: (id: string) => http.post<{ from: string; to: string }>(`/api/plugins/${encodeURIComponent(id)}/rollback`),
  enable: (id: string) => http.post<{ ok: boolean }>(`/api/plugins/${encodeURIComponent(id)}/enable`),
  disable: (id: string) => http.post<{ ok: boolean }>(`/api/plugins/${encodeURIComponent(id)}/disable`),
  update: (id: string) => http.post<{ changed: Array<{ id: string; from: string; to: string }> }>(`/api/plugins/${encodeURIComponent(id)}/update`),
  uninstall: (id: string, purge = false) => http.delete<{ ok: boolean }>(`/api/plugins/${encodeURIComponent(id)}${purge ? "?purge=1" : ""}`),
};

export const mcp = {
  list: () => http.get<{ available: boolean; servers: McpServer[] }>("/api/mcp"),
};

export const skills = {
  list: () => http.get<{ skills: Skill[]; total: number }>("/api/skills"),
  activate: (name: string) => http.post<{ success: boolean }>(`/api/skills/${encodeURIComponent(name)}/activate`),
  deactivate: (name: string) => http.post<{ success: boolean }>(`/api/skills/${encodeURIComponent(name)}/deactivate`),
  remove: (name: string) => http.delete<{ success: boolean }>(`/api/skills/${encodeURIComponent(name)}`),
  installFromRegistry: (id: string) => http.post<{ success: boolean; id: string; version: string; status: string }>("/api/skills/install-from-registry", { id, force: false }),
  install: (url: string) => http.post<{ success: boolean; name: string }>("/api/skills/install", { url }),
  /** The skill builder: Mercury's model writes a skill from a description (or revises one). Nothing is saved. */
  draft: (request: string, previous?: { draft: SkillDraft; feedback: string }) =>
    http.post<{ draft: SkillDraft; problem: string | null; clash: string | null; model: string; tools: string[] }>("/api/skills/draft", { request, previous }),
  saveSelfMade: (draft: SkillDraft) => http.post<{ success: boolean; name: string; updated: boolean }>("/api/skills/self-made", { draft }),
};

export type { ChatMessage };

/** Image models on the configured providers, and the default (ADR-042). */
export const media = {
  models: (refresh = false) => http.get<MediaModelsResponse>(`/api/media/models${refresh ? "?refresh=1" : ""}`),
  setDefault: (ref: string | null, kind: "image" | "video" | "music" = "image") => http.put<{ ok: boolean }>("/api/media/default", { kind, ref }),
  /** Speaking: what speaks, the voice, and when chat-app replies come as voice notes. null clears. */
  setSpeech: (update: { choice?: string | null; voice?: string | null; replies?: VoiceReplies }) => http.put<{ ok: boolean }>("/api/media/speech", update),
};

/** What the owner might want next, for a new chat (GET /api/suggestions). */
export interface Suggestion { id: string; title: string; prompt: string; why?: string; kind: "continue" | "create" | "plan" | "check" | "learn" | "explore" }
export interface SuggestionPick { greeting: string; subtitle?: string; items: Suggestion[]; generatedAt: number }

export const suggestions = {
  pick: (n = 4) => http.get<SuggestionPick>(`/api/suggestions?n=${n}`),
  used: (id: string) => http.post<{ ok: boolean }>(`/api/suggestions/${encodeURIComponent(id)}/used`, {}),
};


/** Undo what a task changed (ADR-054, feature "undo.tasks"). */
export interface UndoTask { id: string; title: string; summary: string; channelType: string; channelId: string; startedAt: string; undoneAt: string | null }
export interface UndoOutcome { task: UndoTask; text: string; skipped: Array<{ path: string; why: string }>; git: string[]; notes: string[] }

export const undo = {
  tasks: (threadId?: string) => http.get<{ tasks: UndoTask[] }>(`/api/undo/tasks${threadId ? `?channelId=${encodeURIComponent(threadId)}` : ""}`),
  /** What undoing it would do, in words. */
  plan: (id: string) => http.get<UndoOutcome & { restore: string[]; remove: string[] }>(`/api/undo/tasks/${encodeURIComponent(id)}`),
  run: (id: string) => http.post<UndoOutcome & { restored: string[]; removed: string[] }>(`/api/undo/tasks/${encodeURIComponent(id)}`, {}),
};
