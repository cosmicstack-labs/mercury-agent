import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { artifactStore } from '../artifacts/store.js';
import { listRenderers, readRendererAsset } from '../plugins/renderers.js';
import { getMercuryHome } from '../utils/config.js';
import { logger } from '../utils/logger.js';

/**
 * Files Mercury Cloud chat shows (media the agent makes, owner-task images,
 * files the owner attaches) stay on this computer. Cloud keeps no copy: when a
 * chat shows a file it asks for it by id (file.read) and this computer sends
 * it back in chunks (file.data); an attachment arrives the same way
 * (file.write) and is saved here (file.saved). Only files registered here
 * under a random id, or kept in the artifact store, can be sent, never an
 * arbitrary path.
 */

/** Largest attachment Cloud chat sends to this computer. */
export const CLOUD_FILE_MAX_BYTES = 25 * 1024 * 1024;
/** Largest file this computer sends to Cloud chat (a video, say), read a chunk at a time. */
export const CLOUD_FILE_MAX_READ_BYTES = 200 * 1024 * 1024;
/** File bytes per message (sent base64-encoded, so about 340 KB on the wire). */
export const CLOUD_FILE_CHUNK_BYTES = 256 * 1024;
const MAX_SHARED_FILES = 2000;
const MAX_INCOMING = 10;
const INCOMING_IDLE_MS = 60_000;

export interface CloudFileRef {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

/** Sends a file message to Cloud; resolves false when it could not be sent. */
export type CloudFileSender = (type: 'file.data' | 'file.saved' | 'file.error', payload: Record<string, unknown>) => Promise<boolean>;

interface SharedFile {
  path: string;
  name: string;
  mimeType: string;
  size: number;
  mtimeMs: number;
  addedAt: number;
}

function registryPath(): string {
  return join(getMercuryHome(), 'cloud-files.json');
}

let registry: Record<string, SharedFile> | null = null;
let saving: Promise<void> = Promise.resolve();

function sharedFiles(): Record<string, SharedFile> {
  if (registry) return registry;
  try {
    const parsed = JSON.parse(readFileSync(registryPath(), 'utf8')) as { files?: unknown };
    registry = parsed.files && typeof parsed.files === 'object' ? parsed.files as Record<string, SharedFile> : {};
  } catch {
    registry = {};
  }
  return registry;
}

function saveSharedFiles(): Promise<void> {
  const snapshot = JSON.stringify({ version: 1, files: sharedFiles() });
  saving = saving.then(async () => {
    const target = registryPath();
    const temporary = `${target}.${process.pid}.tmp`;
    await writeFile(temporary, snapshot, { mode: 0o600 });
    await rename(temporary, target);
  }).catch((err) => {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Could not save the list of files shared with Mercury Cloud');
  });
  return saving;
}

/** Keep the newest entries only, so the list doesn't grow forever. */
function prune(files: Record<string, SharedFile>): void {
  const ids = Object.keys(files);
  if (ids.length <= MAX_SHARED_FILES) return;
  ids.sort((a, b) => files[a].addedAt - files[b].addedAt);
  for (const id of ids.slice(0, ids.length - MAX_SHARED_FILES)) delete files[id];
}

/**
 * Let Mercury Cloud chat show a local file: registers it under a random id
 * (the same id again for the same unchanged file). Nothing is uploaded.
 * Returns null for anything that isn't a file or is over the size limit.
 */
export async function shareFileWithCloud(path: string, mimeType: string, name = basename(path)): Promise<CloudFileRef | null> {
  try {
    const fullPath = resolve(path);
    const info = await stat(fullPath);
    if (!info.isFile() || info.size === 0 || info.size > CLOUD_FILE_MAX_READ_BYTES) return null;
    const files = sharedFiles();
    const type = mimeType || 'application/octet-stream';
    const known = Object.entries(files).find(([, file]) => file.path === fullPath && file.size === info.size && file.mtimeMs === info.mtimeMs);
    if (known) return { id: known[0], name: known[1].name, mimeType: known[1].mimeType, size: known[1].size };
    const id = randomUUID();
    files[id] = { path: fullPath, name: name.slice(0, 255) || basename(fullPath), mimeType: type, size: info.size, mtimeMs: info.mtimeMs, addedAt: Date.now() };
    prune(files);
    await saveSharedFiles();
    return { id, name: files[id].name, mimeType: type, size: info.size };
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), path }, 'Could not share a file with Mercury Cloud');
    return null;
  }
}

/** A file shared with Cloud (an attachment the owner sent, say), if it's still listed. */
export function resolveCloudFile(id: string): { path: string; name: string; mimeType: string } | null {
  const file = sharedFiles()[id];
  if (!file) return null;
  return { path: file.path, name: file.name, mimeType: file.mimeType };
}

/**
 * A file Mercury Cloud uploaded here (an attachment or a dictation, saved
 * under cloud-attachments), by its id. Never a file the agent shared.
 */
export function cloudUpload(id: string): { path: string; name: string; mimeType: string; size: number } | null {
  const file = sharedFiles()[id];
  if (!file) return null;
  const path = resolve(file.path);
  if (!path.startsWith(resolve(cloudAttachmentsDir()) + sep)) return null;
  return { path, name: file.name, mimeType: file.mimeType, size: file.size };
}

/** Delete a file Mercury Cloud uploaded, and forget its id (a dictation isn't kept). */
export async function deleteCloudUpload(id: string): Promise<void> {
  const upload = cloudUpload(id);
  if (!upload) return;
  delete sharedFiles()[id];
  await saveSharedFiles();
  // Each upload has a folder of its own under cloud-attachments (receiveFileFromCloud).
  const folder = dirname(upload.path);
  await rm(folder === resolve(cloudAttachmentsDir()) ? upload.path : folder, { recursive: true, force: true }).catch(() => undefined);
}

/**
 * A file Cloud may read: one shared here, or one the agent made and keeps in
 * its artifact store. Artifacts are shared by their artifact id, the id the
 * session history records, so a chat reopened in Cloud loads them too.
 */
function readableFile(id: string): { path: string; name: string; mimeType: string } | null {
  const shared = resolveCloudFile(id);
  if (shared) return shared;
  try {
    const artifact = id ? artifactStore().get(id) : null;
    if (!artifact) return null;
    const path = existsSync(artifact.storedPath) ? artifact.storedPath : artifact.originalPath;
    return { path, name: artifact.name, mimeType: artifact.mime || 'application/octet-stream' };
  } catch {
    return null;
  }
}

/**
 * The id Cloud chat loads a file the agent made by: its artifact id when the
 * agent keeps it as an artifact, otherwise a newly shared id for its path.
 */
export async function cloudFileIdFor(item: { id?: unknown; path?: unknown; mime?: unknown; name?: unknown }): Promise<string | null> {
  if (typeof item.id === 'string' && readableFile(item.id)) return item.id;
  if (typeof item.path !== 'string' || !item.path) return null;
  const ref = await shareFileWithCloud(item.path, typeof item.mime === 'string' ? item.mime : '', typeof item.name === 'string' ? item.name : basename(item.path));
  return ref?.id ?? null;
}

/**
 * Plugin renderers (Plugin API 1.3) for Mercury Cloud chat, sent with
 * agent.state: a fenced block in a language a plugin claims is drawn by that
 * plugin's HTML, which Cloud fetches like a file (file.read) by `fileId`. The
 * id carries the plugin version, so an update isn't served from a stale cache.
 */
export function cloudRenderers(): Array<{ pluginId: string; pluginName: string; language: string; title?: string; fileId: string }> {
  try {
    return listRenderers().map((renderer) => ({
      pluginId: renderer.pluginId,
      pluginName: renderer.pluginName,
      language: renderer.language,
      ...(renderer.title ? { title: renderer.title } : {}),
      fileId: `renderer:${renderer.pluginId}:${renderer.language}:${renderer.pluginVersion.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 24)}`,
    }));
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Could not list plugin renderers for Mercury Cloud');
    return [];
  }
}

/** Files attached in Cloud chat, as the refs a user message keeps (metadata.cloudFiles). */
export function cloudFileRefs(attachments: unknown): Array<{ fileId: string; name: string; mime?: string }> {
  if (!Array.isArray(attachments)) return [];
  return attachments.flatMap((item: { cloudFileId?: unknown; name?: unknown; mime?: unknown; path?: unknown }) => {
    if (!item || typeof item.cloudFileId !== 'string') return [];
    const name = typeof item.name === 'string' ? item.name : typeof item.path === 'string' ? basename(item.path) : 'attachment';
    return [{ fileId: item.cloudFileId, name, ...(typeof item.mime === 'string' ? { mime: item.mime } : {}) }];
  });
}

/** Where files attached in Cloud chat are saved on this computer. */
export function cloudAttachmentsDir(): string {
  return join(getMercuryHome(), 'cloud-attachments');
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Answer Cloud's file.read: send the file in order, in chunks, or a file.error. */
export async function sendFileToCloud(payload: unknown, send: CloudFileSender): Promise<void> {
  const request = (payload ?? {}) as Record<string, unknown>;
  const requestId = text(request.requestId);
  if (!requestId) return;
  const fail = (code: 'not_found' | 'too_large' | 'failed', message: string) => { void send('file.error', { requestId, code, message }); };

  const fileId = text(request.fileId);
  let file: { name: string; mimeType: string };
  /** The bytes from `offset`, up to `length` of them. */
  let read: (offset: number, length: number) => Promise<Buffer>;
  let size: number;
  let close = async (): Promise<void> => undefined;
  if (fileId.startsWith('renderer:')) {
    // A plugin renderer's HTML, for Cloud chat to draw that plugin's blocks.
    const [, pluginId = '', language = ''] = fileId.split(':');
    const asset = readRendererAsset(pluginId, language);
    if (!asset) return fail('not_found', 'This plugin renderer isn’t installed or enabled on the agent’s computer.');
    file = { name: `${language}.html`, mimeType: 'text/html' };
    const html = Buffer.from(asset.html, 'utf8');
    size = html.length;
    read = async (offset, length) => html.subarray(offset, offset + length);
  } else {
    const shared = readableFile(fileId);
    if (!shared) return fail('not_found', 'This file isn’t shared from the agent’s computer.');
    file = shared;
    try {
      const info = await stat(shared.path);
      if (!info.isFile()) return fail('not_found', 'This file is no longer on the agent’s computer.');
      if (info.size > CLOUD_FILE_MAX_READ_BYTES) return fail('too_large', 'This file is too large to show in Mercury Cloud.');
      size = info.size;
      // Read a chunk at a time, so a large video is never held in memory whole.
      const handle = await open(shared.path, 'r');
      read = async (offset, length) => {
        const buffer = Buffer.alloc(Math.min(length, size - offset));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
        return buffer.subarray(0, bytesRead);
      };
      close = () => handle.close();
    } catch {
      return fail('not_found', 'This file is no longer on the agent’s computer.');
    }
  }

  try {
    const chunks = Math.max(1, Math.ceil(size / CLOUD_FILE_CHUNK_BYTES));
    for (let seq = 0; seq < chunks; seq += 1) {
      const chunk = await read(seq * CLOUD_FILE_CHUNK_BYTES, CLOUD_FILE_CHUNK_BYTES);
      const sent = await send('file.data', {
        requestId,
        seq,
        data: chunk.toString('base64'),
        done: seq === chunks - 1,
        ...(seq === 0 ? { name: file.name, mimeType: file.mimeType, size } : {}),
      });
      if (!sent) {
        logger.warn({ requestId, seq }, 'Stopped sending a file to Mercury Cloud: the connection is busy or closed');
        return;
      }
    }
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), requestId }, 'Could not read a file for Mercury Cloud');
    fail('failed', 'The agent couldn’t read this file.');
  } finally {
    await close().catch(() => undefined);
  }
}

interface IncomingFile {
  name: string;
  mimeType: string;
  size: number;
  chunks: Buffer[];
  received: number;
  nextSeq: number;
  timer: ReturnType<typeof setTimeout>;
}

const incoming = new Map<string, IncomingFile>();

function dropIncoming(requestId: string): void {
  const file = incoming.get(requestId);
  if (!file) return;
  clearTimeout(file.timer);
  incoming.delete(requestId);
}

function safeFileName(name: string): string {
  return basename(name).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'attachment';
}

/**
 * Take Cloud's file.write chunks for an attachment; when the last arrives,
 * save it under cloud-attachments and answer file.saved with its id. Chunk
 * state is updated before any await, so chunks are handled in arrival order.
 */
export async function receiveFileFromCloud(payload: unknown, send: CloudFileSender): Promise<void> {
  const chunk = (payload ?? {}) as Record<string, unknown>;
  const requestId = text(chunk.requestId);
  if (!requestId) return;
  const fail = (code: 'too_large' | 'failed', message: string) => {
    dropIncoming(requestId);
    void send('file.error', { requestId, code, message });
  };

  if (chunk.seq === 0) {
    dropIncoming(requestId);
    const size = typeof chunk.size === 'number' ? chunk.size : -1;
    if (size <= 0 || size > CLOUD_FILE_MAX_BYTES) return fail('too_large', 'The attachment is empty or too large.');
    if (incoming.size >= MAX_INCOMING) return fail('failed', 'Too many attachments are arriving at once. Try again.');
    incoming.set(requestId, {
      name: text(chunk.name) || 'attachment',
      mimeType: text(chunk.mimeType) || 'application/octet-stream',
      size,
      chunks: [],
      received: 0,
      nextSeq: 0,
      timer: setTimeout(() => dropIncoming(requestId), INCOMING_IDLE_MS),
    });
  }

  const file = incoming.get(requestId);
  if (!file || chunk.seq !== file.nextSeq || typeof chunk.data !== 'string') return fail('failed', 'The attachment arrived incomplete.');
  const bytes = Buffer.from(chunk.data, 'base64');
  file.received += bytes.length;
  if (file.received > file.size) return fail('failed', 'The attachment arrived incomplete.');
  file.chunks.push(bytes);
  file.nextSeq += 1;
  clearTimeout(file.timer);
  file.timer = setTimeout(() => dropIncoming(requestId), INCOMING_IDLE_MS);
  if (chunk.done !== true) return;

  dropIncoming(requestId);
  if (file.received !== file.size) return fail('failed', 'The attachment arrived incomplete.');
  try {
    const dir = join(cloudAttachmentsDir(), randomUUID());
    await mkdir(dir, { recursive: true });
    const target = join(dir, safeFileName(file.name));
    await writeFile(target, Buffer.concat(file.chunks));
    const ref = await shareFileWithCloud(target, file.mimeType, file.name);
    if (!ref) return fail('failed', 'The attachment could not be saved on the agent’s computer.');
    await send('file.saved', { requestId, fileId: ref.id, name: ref.name, mimeType: ref.mimeType, size: ref.size });
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), name: file.name }, 'Could not save a file attached in Mercury Cloud');
    fail('failed', 'The attachment could not be saved on the agent’s computer.');
  }
}
