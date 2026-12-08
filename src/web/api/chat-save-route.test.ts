import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-save-route-'));
  fs.writeFileSync(path.join(dir, 'mercury.yaml'), 'identity:\n  owner: Test\n');
  process.env.MERCURY_HOME = dir;
});

import { SessionRepository } from '../../sessions/repository.js';
import chat, { setSessionRepository } from './chat.js';

function threads() {
  const repo = new SessionRepository({ rootDir: mkdtempSync(join(tmpdir(), 'mercury-save-sessions-')), autoMigrate: false });
  setSessionRepository(repo);
  const older = repo.create({ title: 'Older' });
  repo.appendMessage(older.id, { role: 'user', content: 'hi', timestamp: 1_000 });
  const newer = repo.create({ title: 'Newer' });
  // Clearly later than the first, so the order can't depend on the clock's resolution.
  repo.appendMessage(newer.id, { role: 'user', content: 'hello', timestamp: Date.now() + 60_000 });
  return { repo, older: older.id, newer: newer.id };
}

const save = (id: string, body: unknown) => chat.request(`http://127.0.0.1/api/chat/threads/${id}/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const list = async () => ((await (await chat.request('http://127.0.0.1/api/chat/threads')).json()) as { threads: Array<{ id: string; savedAt?: string }> }).threads;

/** Saved threads: a bookmark that survives restarts and doesn't reorder the list. */
describe('POST /api/chat/threads/:id/save', () => {
  it('saves and unsaves a thread', async () => {
    const { older } = threads();
    const res = await save(older, { saved: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: older, saved: true });
    expect((await list()).find((t) => t.id === older)?.savedAt).toEqual(expect.any(String));

    expect(await (await save(older, { saved: false })).json()).toMatchObject({ saved: false, savedAt: null });
    expect((await list()).find((t) => t.id === older)?.savedAt).toBeUndefined();
  });

  it('keeps the thread where it was in the list', async () => {
    const { repo, older, newer } = threads();
    const before = repo.get(older).updatedAt;
    await save(older, { saved: true });
    expect(repo.get(older).updatedAt).toBe(before);
    expect((await list()).map((t) => t.id)).toEqual([newer, older]);
  });

  it('survives a fresh read from disk', async () => {
    const { repo, older } = threads();
    await save(older, { saved: true });
    const again = new SessionRepository({ rootDir: (repo as unknown as { rootDir: string }).rootDir, autoMigrate: false });
    expect(again.get(older).savedAt).toEqual(expect.any(Number));
  });

  it('needs a yes or no, and a real thread', async () => {
    const { older } = threads();
    expect((await save(older, {})).status).toBe(400);
    expect((await save('nope', { saved: true })).status).toBe(404);
  });
});

const call = (method: string, path: string, body?: unknown) => chat.request(`http://127.0.0.1${path}`, {
  method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
type Col = { id: string; name: string; default: boolean; count: number };
const collections = async () => ((await (await call('GET', '/api/chat/collections')).json()) as { collections: Col[] }).collections;

/** Collections: save to "Saved" by default, or to one the owner picks or creates. */
describe('saved-thread collections', () => {
  it('lists the default "Saved" first, and threads saved before collections existed are in it', async () => {
    const { older } = threads();
    await save(older, { saved: true });
    const cols = await collections();
    expect(cols[0]).toMatchObject({ id: 'saved', name: 'Saved', default: true });
    expect(cols[0].count).toBeGreaterThanOrEqual(1);
    expect((await list()).find((t) => t.id === older)).toMatchObject({ collectionId: 'saved' });
  });

  it('creates a collection, saves into it, and moves a saved thread between collections', async () => {
    const { older } = threads();
    const created = await call('POST', '/api/chat/collections', { name: '  Trip   ideas ' });
    expect(created.status).toBe(201);
    const { collection } = await created.json() as { collection: Col };
    expect(collection.name).toBe('Trip ideas');

    const saved = await (await save(older, { saved: true, collectionId: collection.id })).json() as { collectionId: string; savedAt: string };
    expect(saved.collectionId).toBe(collection.id);
    expect((await collections()).find((c) => c.id === collection.id)?.count).toBe(1);

    // Moving keeps when it was first saved.
    const moved = await (await save(older, { saved: true, collectionId: 'saved' })).json() as { collectionId: string; savedAt: string };
    expect(moved).toMatchObject({ collectionId: 'saved', savedAt: saved.savedAt });

    // Saving again without a collection leaves it where it is.
    await save(older, { saved: true, collectionId: collection.id });
    expect(await (await save(older, { saved: true })).json()).toMatchObject({ collectionId: collection.id });
  });

  it('a name that exists returns that collection instead of a copy', async () => {
    const a = await (await call('POST', '/api/chat/collections', { name: 'Recipes' })).json() as { collection: Col };
    const b = await (await call('POST', '/api/chat/collections', { name: 'recipes' })).json() as { collection: Col };
    expect(b.collection.id).toBe(a.collection.id);
    const d = await (await call('POST', '/api/chat/collections', { name: 'saved' })).json() as { collection: Col };
    expect(d.collection.id).toBe('saved');
  });

  it('rejects an unknown collection, an empty name, and renaming or deleting the default', async () => {
    const { older } = threads();
    expect((await save(older, { saved: true, collectionId: 'c_nope' })).status).toBe(404);
    expect((await call('POST', '/api/chat/collections', { name: '   ' })).status).toBe(400);
    expect((await call('POST', '/api/chat/collections', { name: 'x'.repeat(41) })).status).toBe(400);
    expect((await call('PUT', '/api/chat/collections/saved', { name: 'Mine' })).status).toBe(400);
    expect((await call('DELETE', '/api/chat/collections/saved')).status).toBe(400);
  });

  it('renames a collection and refuses a name another collection has', async () => {
    const a = await (await call('POST', '/api/chat/collections', { name: 'Work' })).json() as { collection: Col };
    await call('POST', '/api/chat/collections', { name: 'Home' });
    expect((await call('PUT', `/api/chat/collections/${a.collection.id}`, { name: 'home' })).status).toBe(409);
    const renamed = await (await call('PUT', `/api/chat/collections/${a.collection.id}`, { name: 'Office' })).json() as { collections: Col[] };
    expect(renamed.collections.find((c) => c.id === a.collection.id)?.name).toBe('Office');
  });

  it('deleting a collection keeps its threads saved, in "Saved"', async () => {
    const { older } = threads();
    const { collection } = await (await call('POST', '/api/chat/collections', { name: 'Temporary' })).json() as { collection: Col };
    await save(older, { saved: true, collectionId: collection.id });
    const res = await (await call('DELETE', `/api/chat/collections/${collection.id}`)).json() as { moved: number; collections: Col[] };
    expect(res.moved).toBe(1);
    expect(res.collections.some((c) => c.id === collection.id)).toBe(false);
    const row = (await list()).find((t) => t.id === older) as { savedAt?: string; collectionId?: string };
    expect(row.savedAt).toEqual(expect.any(String));
    expect(row.collectionId).toBe('saved');
  });

  it('unsaving clears the collection', async () => {
    const { older } = threads();
    const { collection } = await (await call('POST', '/api/chat/collections', { name: 'Later' })).json() as { collection: Col };
    await save(older, { saved: true, collectionId: collection.id });
    await save(older, { saved: false });
    expect(await (await save(older, { saved: true })).json()).toMatchObject({ collectionId: 'saved' });
  });
});
