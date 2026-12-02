import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'mercury-files-'));

vi.mock('./token-store.js', () => ({
  getCloudTokenStore: () => ({ getApiUrl: () => 'https://api.test/', rotateIfExpired: async () => 'jwt-1' }),
}));
vi.mock('../utils/config.js', () => ({ getMercuryHome: () => home }));

import { downloadCloudFile, uploadFileToCloud } from './files.js';

function jsonResponse(body: unknown) {
  return { ok: true, json: async () => body } as unknown as Response;
}

let file: string;
beforeEach(() => {
  file = join(home, 'photo.png');
  writeFileSync(file, Buffer.from('png-bytes'));
});
afterEach(() => vi.unstubAllGlobals());

describe('Cloud files', () => {
  it('uploads to R2 through the signed URL Cloud hands out', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ mode: 'r2', key: 'user-1/1-photo.png', url: 'https://r2.test/put' }))
      .mockResolvedValueOnce({ ok: true } as Response);
    vi.stubGlobal('fetch', fetchMock);

    await expect(uploadFileToCloud(file, 'image/png')).resolves.toEqual({ key: 'user-1/1-photo.png', name: 'photo.png', mimeType: 'image/png', size: 9 });
    expect(fetchMock.mock.calls[1][0]).toBe('https://r2.test/put');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } });
  });

  it('uploads straight to the API when Cloud has no R2', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ mode: 'direct', uploadPath: '/v1/files/upload' }))
      .mockResolvedValueOnce(jsonResponse({ key: 'user-1/2-photo.png' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(uploadFileToCloud(file, 'image/png')).resolves.toMatchObject({ key: 'user-1/2-photo.png' });
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.test/v1/files/upload?filename=photo.png&type=image%2Fpng');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Authorization: 'Bearer jwt-1' } });
  });

  it('downloads from a signed path on the API when Cloud has no R2', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ url: '/v1/files/temp/abc?exp=1&sig=s' }))
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new TextEncoder().encode('hello').buffer } as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);

    const saved = await downloadCloudFile('user-1/3-notes.txt', 'notes.txt');

    expect(fetchMock.mock.calls[1][0]).toBe('https://api.test/v1/files/temp/abc?exp=1&sig=s');
    expect(saved && readFileSync(saved, 'utf8')).toBe('hello');
  });

  it('gives up quietly when Cloud refuses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 } as Response));
    await expect(uploadFileToCloud(file, 'image/png')).resolves.toBeNull();
    await expect(downloadCloudFile('user-1/x', 'x.txt')).resolves.toBeNull();
  });
});

process.on('exit', () => rmSync(home, { recursive: true, force: true }));
