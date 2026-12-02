import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { getCloudTokenStore } from './token-store.js';
import { getMercuryHome } from '../utils/config.js';
import { logger } from '../utils/logger.js';

/**
 * Files to and from Mercury Cloud storage: media the agent makes (so Cloud
 * chat can show it), owner-task images, and files the owner attaches in Cloud
 * chat. Cloud hands out short-lived signed URLs (POST /v1/files/upload-url
 * and /download-url); keys live under the owner's account. Every failure is
 * logged and returns null: a file that can't move never breaks the turn.
 */

export const CLOUD_FILE_MAX_BYTES = 50 * 1024 * 1024;

export interface CloudFileRef {
  key: string;
  name: string;
  mimeType: string;
  size: number;
}

function cloudApiBase(): string {
  const store = getCloudTokenStore();
  if (!store) throw new Error('Mercury Cloud is not connected');
  return store.getApiUrl().replace(/\/$/, '');
}

async function cloudJwt(): Promise<string> {
  const store = getCloudTokenStore();
  if (!store) throw new Error('Mercury Cloud is not connected');
  return store.rotateIfExpired();
}

async function cloudPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${cloudApiBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await cloudJwt()}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${path} answered HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** Cloud without R2: send the file to the API itself (kept there for a short while). */
async function uploadDirect(path: string, data: Buffer, name: string, type: string): Promise<{ key: string }> {
  const query = new URLSearchParams({ filename: name, type });
  const res = await fetch(`${cloudApiBase()}${path}?${query.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${await cloudJwt()}` },
    body: data,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${path} answered HTTP ${res.status}`);
  return res.json() as Promise<{ key: string }>;
}

/** Upload a local file to the owner's Mercury Cloud storage. */
export async function uploadFileToCloud(path: string, mimeType: string, name = basename(path)): Promise<CloudFileRef | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size === 0 || info.size > CLOUD_FILE_MAX_BYTES) return null;
    const type = mimeType || 'application/octet-stream';
    const target = await cloudPost<{ mode?: string; key?: string; url?: string; uploadPath?: string }>('/v1/files/upload-url', { filename: name, contentType: type, size: info.size });
    const data = await readFile(path);
    // Cloud without R2 answers mode "direct": upload to the API instead.
    if (target.mode === 'direct') {
      const { key } = await uploadDirect(target.uploadPath || '/v1/files/upload', data, name, type);
      return { key, name, mimeType: type, size: info.size };
    }
    if (!target.key || !target.url) throw new Error('Mercury Cloud gave no upload URL');
    const put = await fetch(target.url, {
      method: 'PUT',
      headers: { 'Content-Type': type },
      body: data,
      signal: AbortSignal.timeout(120_000),
    });
    if (!put.ok) throw new Error(`upload answered HTTP ${put.status}`);
    return { key: target.key, name, mimeType: type, size: info.size };
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), name }, 'Mercury Cloud upload failed');
    return null;
  }
}

/** Where files attached in Cloud chat are saved on this computer. */
export function cloudAttachmentsDir(): string {
  return join(getMercuryHome(), 'cloud-attachments');
}

/** Download a file the owner attached in Mercury Cloud. Returns its local path. */
export async function downloadCloudFile(key: string, name: string): Promise<string | null> {
  try {
    const { url } = await cloudPost<{ url: string }>('/v1/files/download-url', { key });
    // Without R2 the API answers with a signed path on itself.
    const res = await fetch(url.startsWith('/') ? `${cloudApiBase()}${url}` : url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`download answered HTTP ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > CLOUD_FILE_MAX_BYTES) throw new Error('file is larger than the limit');
    const dir = join(cloudAttachmentsDir(), randomUUID());
    await mkdir(dir, { recursive: true });
    const safeName = basename(name).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'attachment';
    const target = join(dir, safeName);
    await writeFile(target, data);
    return target;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), name }, 'Mercury Cloud download failed');
    return null;
  }
}
