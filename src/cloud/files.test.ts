import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const home = mkdtempSync(join(tmpdir(), 'mercury-files-'));

vi.mock('../utils/config.js', () => ({ getMercuryHome: () => home }));
const artifacts = new Map<string, { id: string; name: string; mime: string; storedPath: string; originalPath: string }>();
vi.mock('../artifacts/store.js', () => ({ artifactStore: () => ({ get: (id: string) => artifacts.get(id) ?? null }) }));
vi.mock('../plugins/renderers.js', () => ({
  listRenderers: () => [{ pluginId: 'diff-viewer', pluginName: 'Diff viewer', pluginVersion: '1.2.0+build', language: 'diff', title: 'Diff', sandbox: 'iframe', url: '/x' }],
  readRendererAsset: (pluginId: string, language: string) => (pluginId === 'diff-viewer' && language === 'diff' ? { html: '<p>diff renderer</p>', pluginId, language } : null),
}));

import { CLOUD_FILE_CHUNK_BYTES, CLOUD_FILE_MAX_BYTES, CLOUD_FILE_MAX_READ_BYTES, cloudFileIdFor, cloudFileRefs, cloudRenderers, receiveFileFromCloud, resolveCloudFile, sendFileToCloud, shareFileWithCloud } from './files.js';

describe('Plugin renderers for Cloud chat', () => {
  it('lists them with an id that changes with the plugin version', () => {
    expect(cloudRenderers()).toEqual([{ pluginId: 'diff-viewer', pluginName: 'Diff viewer', language: 'diff', title: 'Diff', fileId: 'renderer:diff-viewer:diff:1.2.0_build' }]);
  });

  it('sends a renderer\'s HTML when Cloud asks for it, and nothing for one that isn\'t installed', async () => {
    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const send = vi.fn(async (type: string, payload: Record<string, unknown>) => { sent.push({ type, payload }); return true; });

    await sendFileToCloud({ requestId: 'r1', fileId: 'renderer:diff-viewer:diff:1.2.0_build' }, send);
    await sendFileToCloud({ requestId: 'r2', fileId: 'renderer:other:chart:1' }, send);

    expect(sent[0]).toMatchObject({ type: 'file.data', payload: { name: 'diff.html', mimeType: 'text/html', done: true } });
    expect(Buffer.from(sent[0].payload.data as string, 'base64').toString()).toBe('<p>diff renderer</p>');
    expect(sent[1]).toMatchObject({ type: 'file.error', payload: { requestId: 'r2', code: 'not_found' } });
  });
});

type Sent = { type: string; payload: Record<string, unknown> };

function recorder() {
  const sent: Sent[] = [];
  const send = vi.fn(async (type: Sent['type'], payload: Sent['payload']) => { sent.push({ type, payload }); return true; });
  return { sent, send };
}

function fileIn(name: string, data: Buffer): string {
  const path = join(home, name);
  writeFileSync(path, data);
  return path;
}

describe('Sharing files with Mercury Cloud', () => {
  it('registers a file under an id, the same id again while it is unchanged, and saves the list', async () => {
    const path = fileIn('photo.png', Buffer.from('png-bytes'));

    const first = await shareFileWithCloud(path, 'image/png');
    const again = await shareFileWithCloud(path, 'image/png');

    expect(first).toMatchObject({ name: 'photo.png', mimeType: 'image/png', size: 9 });
    expect(again?.id).toBe(first?.id);
    expect(resolveCloudFile(first!.id)).toEqual({ path, name: 'photo.png', mimeType: 'image/png' });
    const saved = JSON.parse(readFileSync(join(home, 'cloud-files.json'), 'utf8'));
    expect(saved.files[first!.id].path).toBe(path);
  });

  it('refuses missing, empty and oversized files', async () => {
    const big = fileIn('big.mov', Buffer.alloc(0));
    truncateSync(big, CLOUD_FILE_MAX_READ_BYTES + 1);

    await expect(shareFileWithCloud(join(home, 'missing.png'), 'image/png')).resolves.toBeNull();
    await expect(shareFileWithCloud(fileIn('empty.txt', Buffer.alloc(0)), 'text/plain')).resolves.toBeNull();
    await expect(shareFileWithCloud(big, 'video/quicktime')).resolves.toBeNull();
    await expect(shareFileWithCloud(home, 'text/plain')).resolves.toBeNull();
  });
});

describe('Ids for the files a turn made', () => {
  it('uses the artifact id when the agent keeps the file as an artifact, so history can load it too', async () => {
    artifacts.set('artifact-2', { id: 'artifact-2', name: 'clip.mp4', mime: 'video/mp4', storedPath: fileIn('a2-clip.mp4', Buffer.from('v')), originalPath: '' });
    await expect(cloudFileIdFor({ id: 'artifact-2', path: '/elsewhere/clip.mp4' })).resolves.toBe('artifact-2');
  });

  it('shares the path otherwise, and gives no id for a file that is gone', async () => {
    const id = await cloudFileIdFor({ id: 'unknown', path: fileIn('chart.pdf', Buffer.from('%PDF')), mime: 'application/pdf' });
    expect(resolveCloudFile(id!)).toMatchObject({ name: 'chart.pdf', mimeType: 'application/pdf' });
    await expect(cloudFileIdFor({ path: join(home, 'never-made.pdf') })).resolves.toBeNull();
  });

  it('keeps the Cloud ids of attachments for the user message', () => {
    expect(cloudFileRefs([
      { kind: 'image', path: '/x/photo.png', mime: 'image/png', name: 'photo.png', cloudFileId: 'f-1' },
      { kind: 'document', path: '/x/local.txt' },
    ])).toEqual([{ fileId: 'f-1', name: 'photo.png', mime: 'image/png' }]);
    expect(cloudFileRefs(undefined)).toEqual([]);
  });
});

describe('Sending a file Cloud asks for (file.read)', () => {
  it('sends it in order, in chunks, with its details on the first', async () => {
    const data = randomBytes(CLOUD_FILE_CHUNK_BYTES * 2 + 1000);
    const ref = await shareFileWithCloud(fileIn('clip.mp4', data), 'video/mp4');
    const { sent, send } = recorder();

    await sendFileToCloud({ requestId: 'r1', fileId: ref!.id }, send);

    expect(sent.map((m) => [m.type, m.payload.seq, m.payload.done])).toEqual([['file.data', 0, false], ['file.data', 1, false], ['file.data', 2, true]]);
    expect(sent[0].payload).toMatchObject({ requestId: 'r1', name: 'clip.mp4', mimeType: 'video/mp4', size: data.length });
    expect(sent[1].payload.name).toBeUndefined();
    expect(Buffer.concat(sent.map((m) => Buffer.from(m.payload.data as string, 'base64')))).toEqual(data);
  }, 20_000); // writes and reads half a megabyte on disk; the 5s default is too tight when CI runs the other files beside it

  it('answers not_found for an id it never shared or a file that is gone', async () => {
    const path = fileIn('gone.png', Buffer.from('x'));
    const ref = await shareFileWithCloud(path, 'image/png');
    unlinkSync(path);
    const { sent, send } = recorder();

    await sendFileToCloud({ requestId: 'r2', fileId: 'not-a-shared-id' }, send);
    await sendFileToCloud({ requestId: 'r3', fileId: ref!.id }, send);

    expect(sent).toEqual([
      { type: 'file.error', payload: expect.objectContaining({ requestId: 'r2', code: 'not_found' }) },
      { type: 'file.error', payload: expect.objectContaining({ requestId: 'r3', code: 'not_found' }) },
    ]);
  });

  it('sends a file the agent made by its artifact id, from Mercury\'s own copy', async () => {
    const stored = fileIn('a1-sunset.png', Buffer.from('stored-copy'));
    artifacts.set('artifact-1', { id: 'artifact-1', name: 'sunset.png', mime: 'image/png', storedPath: stored, originalPath: join(home, 'moved-away.png') });
    const { sent, send } = recorder();

    await sendFileToCloud({ requestId: 'r5', fileId: 'artifact-1' }, send);

    expect(sent[0].payload).toMatchObject({ name: 'sunset.png', mimeType: 'image/png', done: true });
    expect(Buffer.from(sent[0].payload.data as string, 'base64').toString()).toBe('stored-copy');
  });

  it('sends a file larger than an attachment (a video), a chunk at a time', async () => {
    const path = fileIn('long-video.mp4', Buffer.alloc(0));
    truncateSync(path, CLOUD_FILE_MAX_BYTES + 3 * CLOUD_FILE_CHUNK_BYTES + 10);
    const ref = await shareFileWithCloud(path, 'video/mp4');
    let total = 0;
    let chunks = 0;
    let last: Record<string, unknown> = {};
    const send = vi.fn(async (_type: string, payload: Record<string, unknown>) => {
      total += Buffer.from(payload.data as string, 'base64').length;
      chunks += 1;
      last = payload;
      return true;
    });

    await sendFileToCloud({ requestId: 'big', fileId: ref!.id }, send);

    expect(total).toBe(CLOUD_FILE_MAX_BYTES + 3 * CLOUD_FILE_CHUNK_BYTES + 10);
    expect(chunks).toBe(Math.ceil(total / CLOUD_FILE_CHUNK_BYTES));
    expect(last.done).toBe(true);
  });

  it('stops when the connection cannot take more', async () => {
    const ref = await shareFileWithCloud(fileIn('long.bin', randomBytes(CLOUD_FILE_CHUNK_BYTES * 3)), 'application/octet-stream');
    const send = vi.fn().mockResolvedValue(false);

    await sendFileToCloud({ requestId: 'r4', fileId: ref!.id }, send);

    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('Receiving an attachment from Cloud (file.write)', () => {
  it('saves it on this computer and answers with its id', async () => {
    const data = randomBytes(CLOUD_FILE_CHUNK_BYTES + 500);
    const { sent, send } = recorder();

    await receiveFileFromCloud({ requestId: 'w1', seq: 0, done: false, name: '../notes.pdf', mimeType: 'application/pdf', size: data.length, data: data.subarray(0, CLOUD_FILE_CHUNK_BYTES).toString('base64') }, send);
    await receiveFileFromCloud({ requestId: 'w1', seq: 1, done: true, data: data.subarray(CLOUD_FILE_CHUNK_BYTES).toString('base64') }, send);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'file.saved', payload: { requestId: 'w1', name: '../notes.pdf', mimeType: 'application/pdf', size: data.length } });
    const saved = resolveCloudFile(sent[0].payload.fileId as string);
    expect(saved?.path.startsWith(join(home, 'cloud-attachments'))).toBe(true);
    expect(saved?.path.endsWith('notes.pdf')).toBe(true);
    expect(readFileSync(saved!.path)).toEqual(data);
  });

  it('refuses chunks out of order, a size that does not match, and oversized files', async () => {
    const { sent, send } = recorder();

    await receiveFileFromCloud({ requestId: 'w2', seq: 1, done: true, data: 'eA==' }, send);
    await receiveFileFromCloud({ requestId: 'w3', seq: 0, done: true, name: 'a.txt', mimeType: 'text/plain', size: 5, data: 'eA==' }, send);
    await receiveFileFromCloud({ requestId: 'w4', seq: 0, done: false, name: 'b.mov', mimeType: 'video/quicktime', size: CLOUD_FILE_MAX_BYTES + 1, data: '' }, send);

    expect(sent.map((m) => [m.type, m.payload.requestId, m.payload.code])).toEqual([
      ['file.error', 'w2', 'failed'],
      ['file.error', 'w3', 'failed'],
      ['file.error', 'w4', 'too_large'],
    ]);
  });
});

process.on('exit', () => rmSync(home, { recursive: true, force: true }));
