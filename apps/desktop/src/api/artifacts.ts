import { apiUrl, authHeaders, http } from "./client";

/** What Mercury made, by conversation (GET /api/artifacts*). */
export type ArtifactKind = "image" | "video" | "audio" | "pdf" | "document" | "text" | "file";

/** What a chat message carries about its artifacts. */
export interface ArtifactRef {
  id: string; name: string; kind: ArtifactKind; mime: string; size: number; path: string; tool?: string;
  /** Made together (several images for one ask): shown as one group. */
  batch?: string;
  /** What the media model was asked for. */
  prompt?: string;
}

export interface ArtifactItem {
  id: string;
  threadId: string;
  threadTitle: string | null;
  threadExists: boolean;
  name: string;
  kind: ArtifactKind;
  mime: string;
  size: number;
  originalPath: string;
  originalExists: boolean;
  /** Deleting it deletes the file itself; otherwise (a file in a project) only Mercury's copy goes. */
  owned?: boolean;
  createdAt: number;
  tool?: string;
  surface?: "chat" | "code";
  batch?: string;
  prompt?: string;
}

/** What deleting did: records gone, bytes the disk got back, originals left in place (project files). */
export interface RemoveResult { ok: boolean; removed: number; freed: number; keptOriginals: number }

/** Space the artifacts take (as the disk counts it) and what deleting them all would free. */
export interface ArtifactUsage {
  count: number;
  bytes: number;
  byKind: Partial<Record<ArtifactKind, { count: number; bytes: number }>>;
  freeable: number;
  /** Artifacts whose original is a file in a project: deleting keeps that file. */
  outside: number;
}

export type BulkDelete = { ids: string[] } | { kind?: ArtifactKind; olderThanDays?: number; threadId?: string; all?: boolean };

export interface ArtifactPage { items: ArtifactItem[]; nextCursor: string | null; counts: Record<string, number> }

export const artifactsApi = {
  list: (q: { kind?: string; q?: string; threadId?: string; cursor?: string | null; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (q.kind && q.kind !== "all") p.set("kind", q.kind);
    if (q.q) p.set("q", q.q);
    if (q.threadId) p.set("threadId", q.threadId);
    if (q.cursor) p.set("cursor", q.cursor);
    p.set("limit", String(q.limit ?? 40));
    return http.get<ArtifactPage>(`/api/artifacts?${p}`);
  },
  get: (id: string) => http.get<{ artifact: ArtifactItem }>(`/api/artifacts/${encodeURIComponent(id)}`).then((r) => r.artifact),
  /** Mercury's copy, and the original when Mercury owns it (its output folder, a generated picture or sound). */
  remove: (id: string) => http.delete<RemoveResult>(`/api/artifacts/${encodeURIComponent(id)}`),
  usage: () => http.get<ArtifactUsage>("/api/artifacts/usage"),
  removeMany: (what: BulkDelete) => http.post<RemoveResult>("/api/artifacts/delete", what),
  /** Save a copy to a folder on the computer Mercury runs on. */
  /** Where Mercury saves what it makes (~/mercury-artifacts), and files it left loose in the home folder. */
  folder: () => http.get<{ path: string; display: string; exists: boolean; strays: Array<{ id: string; name: string; path: string; threadId: string; threadTitle: string | null }> }>("/api/artifacts/folder"),
  /** Move those loose files into their chats' folders. */
  tidy: () => http.post<{ moved: Array<{ name: string; to: string }>; failed: Array<{ name: string; error: string }> }>("/api/artifacts/folder/tidy", {}),
  /** Save a copy on this computer; `as` makes a Markdown/text artifact a PDF or Word document. */
  exportTo: (id: string, dest: string, as?: "pdf" | "docx") => http.post<{ ok: boolean; path: string }>(`/api/artifacts/${encodeURIComponent(id)}/export`, { dest, ...(as ? { as } : {}) }),
};

/**
 * The file, as a blob URL (an <img> or <video> can't send the auth header).
 * Kept for the session, the oldest released past 40 so memory stays bounded.
 * While it downloads, artifactProgress / onArtifactProgress say how far it got.
 */
const cache = new Map<string, Promise<string | null>>();
const progress = new Map<string, number | null>();
const listeners = new Map<string, Set<(p: number | null) => void>>();

function setProgress(id: string, p: number | null): void {
  progress.set(id, p);
  for (const fn of listeners.get(id) ?? []) fn(p);
}

/** How far a download got: 0..1, or null when the size isn't known (or it hasn't started). */
export function artifactProgress(id: string): number | null {
  return progress.get(id) ?? null;
}

export function onArtifactProgress(id: string, fn: (p: number | null) => void): () => void {
  const set = listeners.get(id) ?? new Set();
  set.add(fn);
  listeners.set(id, set);
  return () => { set.delete(fn); if (!set.size) listeners.delete(id); };
}

/** Drop a failed (or stale) download so the next request fetches it again. */
export function forgetArtifactBlob(id: string): void {
  const hit = cache.get(id);
  cache.delete(id);
  progress.delete(id);
  void hit?.then((u) => { if (u) URL.revokeObjectURL(u); });
}

async function download(id: string): Promise<string | null> {
  const r = await fetch(apiUrl(`/api/artifacts/${encodeURIComponent(id)}/file`), { headers: authHeaders() });
  if (!r.ok) return null;
  const total = Number(r.headers.get("content-length")) || 0;
  const type = r.headers.get("content-type") ?? "";
  if (!r.body || !total) return URL.createObjectURL(await r.blob());
  const reader = r.body.getReader();
  const parts: BlobPart[] = [];
  let got = 0;
  setProgress(id, 0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    setProgress(id, Math.min(1, got / total));
  }
  return URL.createObjectURL(new Blob(parts, { type }));
}

export function artifactBlobUrl(id: string): Promise<string | null> {
  let hit = cache.get(id);
  if (!hit) {
    hit = download(id).catch(() => null).then((u) => {
      // A failure isn't kept: the next look tries again.
      if (!u) { cache.delete(id); progress.delete(id); }
      return u;
    });
    cache.set(id, hit);
    if (cache.size > 40) {
      const [oldest, url] = cache.entries().next().value as [string, Promise<string | null>];
      cache.delete(oldest);
      progress.delete(oldest);
      void url.then((u) => { if (u) URL.revokeObjectURL(u); });
    }
  }
  return hit;
}

export async function artifactText(id: string, max = 400_000): Promise<string> {
  const r = await fetch(apiUrl(`/api/artifacts/${encodeURIComponent(id)}/file`), { headers: authHeaders() });
  if (!r.ok) throw new Error(`Couldn't load it (${r.status})`);
  const t = await r.text();
  return t.length > max ? `${t.slice(0, max)}\n\n… (cut off here; save the file to read the rest)` : t;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export const KIND_LABEL: Record<ArtifactKind, string> = { image: "Image", video: "Video", audio: "Audio", pdf: "PDF", document: "Document", text: "Notes", file: "File" };

/** Markdown and text can also be saved as a PDF or a Word document. */
export function canExportAsDocument(a: { name: string; mime: string }): boolean {
  return /^text\/(markdown|plain)$/.test(a.mime) || /\.(md|markdown|txt)$/i.test(a.name);
}

export type ExportFormat = "original" | "pdf" | "docx";

const FORMAT_LABEL: Record<Exclude<ExportFormat, "original">, string> = { pdf: "PDF", docx: "Word document" };

export function exportName(name: string, format: ExportFormat): string {
  return format === "original" ? name : `${name.replace(/\.(md|markdown|txt)$/i, "")}.${format}`;
}

/**
 * Save an artifact as itself, a PDF or a Word document: a Save dialog when
 * Mercury runs on this computer (the runtime writes the file), a download
 * otherwise. Resolves where it went ("" for a download), or null when the
 * dialog was cancelled.
 */
export async function exportArtifact(a: { id: string; name: string }, format: ExportFormat, local: boolean, tauri: boolean): Promise<string | null> {
  const as = format === "original" ? undefined : format;
  const name = exportName(a.name, format);
  if (tauri && local) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const ext = name.split(".").pop() ?? "";
    const dest = await save({ defaultPath: name, title: `Save ${as ? FORMAT_LABEL[as] : name}`, filters: ext ? [{ name: as ? FORMAT_LABEL[as] : ext.toUpperCase(), extensions: [ext] }] : undefined });
    if (!dest) return null;
    await artifactsApi.exportTo(a.id, dest, as);
    return dest;
  }
  const r = await fetch(apiUrl(`/api/artifacts/${encodeURIComponent(a.id)}/file${as ? `?as=${as}` : "?download=1"}`), { headers: authHeaders() });
  if (!r.ok) {
    let message = `Couldn't make the file (${r.status})`;
    try { message = ((await r.json()) as { error?: string }).error ?? message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  const url = URL.createObjectURL(await r.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "";
}

/**
 * A site's icon as a blob URL, through the runtime (GET /api/chat/favicon):
 * the app itself never loads anything from a third party. null = no icon.
 */
const icons = new Map<string, Promise<string | null>>();
export function faviconUrl(domain: string): Promise<string | null> {
  const key = domain.toLowerCase();
  let hit = icons.get(key);
  if (!hit) {
    hit = fetch(apiUrl(`/api/chat/favicon?domain=${encodeURIComponent(key)}`), { headers: authHeaders() })
      .then(async (r) => (r.status === 200 ? URL.createObjectURL(await r.blob()) : null))
      .catch(() => null);
    icons.set(key, hit);
    if (icons.size > 300) {
      const [oldest, url] = icons.entries().next().value as [string, Promise<string | null>];
      icons.delete(oldest);
      void url.then((u) => { if (u) URL.revokeObjectURL(u); });
    }
  }
  return hit;
}
