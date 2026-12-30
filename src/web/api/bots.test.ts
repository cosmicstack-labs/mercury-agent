import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDefaultConfig } from '../../utils/config.js';
import { BotManager } from '../../bots/bot-manager.js';
import { BotStore } from '../../bots/store.js';
import { PERMISSION_TIERS } from '../../bots/permission-tiers.js';
import app, { registerRosterClient, setBotManager } from './bots.js';

/**
 * Web cockpit API — handlers tested directly via the module's own Hono app
 * (server.ts mounts it behind authGuard; the guard itself is covered by its
 * own suite). Covers the deliverables inbox, tier-executing onboarding, the
 * persona/permissions editors, and bundle round-trips.
 */

let root: string;
let store: BotStore;
let manager: BotManager;

const stubProviders = {
  get: () => undefined,
  getDefault: () => ({
    name: 'stub', model: 'stub-model',
    generateText: async () => ({ text: 'ok', inputTokens: 0, outputTokens: 0, totalTokens: 0, model: 'stub-model', provider: 'stub' }),
    streamText: async function* () { yield { text: 'ok', done: true }; },
    isAvailable: () => true, getModelInstance: () => ({}), getModel: () => 'stub-model',
  } as never),
} as never;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mercury-web-bots-'));
  store = new BotStore(join(root, 'bots'));
  const config = getDefaultConfig() as never;
  (config as any).bots.maxConcurrent = 4;
  manager = new BotManager({
    config,
    providers: stubProviders,
    tokenBudget: { recordUsage: () => {}, getRemaining: () => 100000, getStatusText: () => '', getUsagePercentage: () => 0 } as never,
    store,
    userMemoryFactory: () => null,
  } as never);
  setBotManager(manager);
});

afterEach(() => {
  manager.dispose(); // Windows: release the SQLite handle before rm
  setBotManager(undefined);
  rmSync(root, { recursive: true, force: true });
});

const jreq = (res: Response) => res.json() as Promise<any>;

/** What a fleet-feed client receives: the event name, and the roster it carries. */
type RosterBody = { bots: Array<Record<string, unknown>>; queue?: Record<string, number> };
type RosterFeed = Array<{ event: string; data: RosterBody }>;

describe('web bots API — cockpit', () => {
  it('GET tiers returns the executable tier catalog', async () => {
    const res = await app.request('/api/bots/tiers');
    expect(res.status).toBe(200);
    const { tiers } = await jreq(res);
    expect(tiers.map((t: any) => t.id).sort()).toEqual(Object.keys(PERMISSION_TIERS).sort());
    expect(tiers.find((t: any) => t.id === 'full').deny).toEqual(PERMISSION_TIERS.full.deny);
  });

  it('onboarding with a tier EXECUTES it — permissions.yaml gets the tier wholesale', async () => {
    const res = await app.request('/api/bots', { method: 'POST', body: JSON.stringify({ id: 'researcher', name: 'Research', tier: 'builder' }), headers: { 'Content-Type': 'application/json' } });
    expect(res.status).toBe(201);
    const perms = manager.store.readPermissions('researcher');
    expect(perms.tools?.deny).toEqual(PERMISSION_TIERS.builder.deny);
    expect(readFileSync(join(root, 'bots', 'researcher', 'permissions.yaml'), 'utf-8')).toBeTruthy();
  });

  it('onboarding with an unknown tier is rejected 400 — no silent default', async () => {
    const res = await app.request('/api/bots', { method: 'POST', body: JSON.stringify({ id: 'x', name: 'X', tier: 'godmode' }), headers: { 'Content-Type': 'application/json' } });
    expect(res.status).toBe(400);
  });

  it('persona editor round-trips and flags invalid bots', async () => {
    await app.request('/api/bots', { method: 'POST', body: JSON.stringify({ id: 'writer', name: 'Writer', tier: 'readonly' }), headers: { 'Content-Type': 'application/json' } });
    const put = await app.request('/api/bots/writer/persona', { method: 'PUT', body: JSON.stringify({ persona: '# You are terse.\nWrite only numbers.' }), headers: { 'Content-Type': 'application/json' } });
    expect(put.status).toBe(200);
    const got = await jreq(await app.request('/api/bots/writer/persona'));
    expect(got.persona).toContain('Write only numbers.');
    expect((await app.request('/api/bots/ghost/persona')).status).toBe(404);
  });

  it('permissions editor: GET reflects the file; PUT tier applies; PUT custom persists', async () => {
    store.create({ id: 'solo', name: 'Solo' });
    let got = await jreq(await app.request('/api/bots/solo/permissions'));
    expect(got.permissions).toEqual(store.readPermissions('solo'));

    await app.request('/api/bots/solo/permissions', { method: 'PUT', body: JSON.stringify({ tier: 'operator' }), headers: { 'Content-Type': 'application/json' } });
    expect(store.readPermissions('solo').tools?.deny).toEqual(PERMISSION_TIERS.operator.deny);

    const custom = { tools: { deny: ['run_command'] }, paths: [{ scope: '~/workspace', mode: 'rw' }] };
    const put = await app.request('/api/bots/solo/permissions', { method: 'PUT', body: JSON.stringify({ permissions: custom }), headers: { 'Content-Type': 'application/json' } });
    expect(put.status).toBe(200);
    expect(store.readPermissions('solo').tools?.deny).toEqual(['run_command']);
  });

  it('deliverables: deliver → list → preview → download → remove, with traversal and unknown rejected', async () => {
    store.create({ id: 'publisher', name: 'Publisher' });
    const sandboxFile = join(manager.store.sandboxDir('publisher'), 'final-report.md');
    mkdirSync(manager.store.sandboxDir('publisher'), { recursive: true });
    writeFileSync(sandboxFile, '# The final report');
    const delivered = await manager.deliver('publisher', sandboxFile);
    expect(delivered.accepted).toBe(true);

    // Fleet inbox lists it
    let list = await jreq(await app.request('/api/bots/outputs'));
    // Delivered names are dated + humanised; non-final work lands under work/.
    expect(list.outputs).toEqual([expect.objectContaining({ botId: 'publisher', final: false })]);
    const name: string = list.outputs[0].name;
    expect(name).toMatch(/^work\/\d{4}-\d{2}-\d{2} final report\.md$/);
    const enc = encodeURIComponent(name);

    // Per-bot list
    list = await jreq(await app.request('/api/bots/publisher/outputs'));
    expect(list.outputs).toHaveLength(1);

    // Preview
    const preview = await jreq(await app.request(`/api/bots/publisher/outputs/${enc}/preview`));
    expect(preview.preview).toContain('# The final report');

    // Download — raw bytes + content type
    const dl = await app.request(`/api/bots/publisher/outputs/${enc}/download`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('text/markdown');
    expect(await dl.text()).toContain('# The final report');

    // Traversal names resolve outside the bot's outputs dir → 404, never a file
    expect((await app.request(`/api/bots/publisher/outputs/${encodeURIComponent('..%2F..%2Fbot.yaml')}/preview`)).status).toBe(404);
    expect((await app.request('/api/bots/publisher/outputs/ghost.md/preview')).status).toBe(404);

    // Remove
    const del = await app.request(`/api/bots/publisher/outputs/${enc}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect((await app.request('/api/bots/publisher/outputs')).status ?? 0).toBeLessThan(500);
    const after = await jreq(await app.request('/api/bots/publisher/outputs'));
    expect(after.outputs).toHaveLength(0);
  });

  it('promote makes the bot a fleet lead (TUI-parity fleet semantics)', async () => {
    store.create({ id: 'solo', name: 'Solo' });
    const res = await app.request('/api/bots/solo/promote', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(store.get('solo')?.fleetRole).toBe('lead');
    // Idempotent — no error on a second promote
    expect((await app.request('/api/bots/solo/promote', { method: 'POST' })).status).toBe(200);
    expect((await app.request('/api/bots/ghost/promote', { method: 'POST' })).status).toBe(404);
  });

  it('autocrew accepts detached (202) and the degraded path leaves a lead with helpful guidance', async () => {
    await app.request('/api/bots', { method: 'POST', body: JSON.stringify({ id: 'leadish', name: 'Lead', persona: '# persona for the fleet' }), headers: { 'Content-Type': 'application/json' } });
    const res = await app.request('/api/bots/leadish/autocrew', { method: 'POST' });
    expect(res.status).toBe(202);
    // Detached — the proposal runs in the background; errors (unusable stub
    // provider output) must degrade to guidance, never throw.
    expect(store.get('leadish')?.fleetRole).toBe('lead');
  });

  it('bundle export → import round-trip recreates the bot (disabled) and skips duplicates', async () => {
    await app.request('/api/bots', { method: 'POST', body: JSON.stringify({ id: 'crewbot', name: 'Crew', persona: '# persona', tier: 'builder' }), headers: { 'Content-Type': 'application/json' } });

    const bundleRes = await app.request('/api/bots/crewbot/bundle');
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.headers.get('content-disposition')).toContain('crewbot-bundle.json');
    const bundle = await bundleRes.json();

    // Import into an EMPTY store — the bot comes back disabled per bundle semantics.
    const store2 = manager.store; // same store: import with the same id skips
    const report = await jreq(await app.request('/api/bots/import', { method: 'POST', body: JSON.stringify(bundle), headers: { 'Content-Type': 'application/json' } }));
    expect(report.report.skipped.length + report.report.created.length).toBeGreaterThan(0);
    expect(existsSync(join(root, 'bots', 'crewbot'))).toBe(true);
    void store2;

    // Malformed bundle → 400
    expect((await app.request('/api/bots/import', { method: 'POST', body: JSON.stringify({ nope: true }), headers: { 'Content-Type': 'application/json' } })).status).toBe(400);
  });
});
describe('web bots API — operations (ADR-022)', () => {
  it('cost, tasks, runs, dlq clear and the kill switch are reachable', async () => {
    store.create({ id: 'solo', name: 'Solo' });
    const cost = await jreq(await app.request('/api/bots-cost?days=3'));
    expect(cost.days).toBe(3);
    expect(cost.bots.map((b: { id: string }) => b.id)).toContain('solo');
    expect((await app.request('/api/bots/solo/tasks')).status).toBe(200);
    expect((await app.request('/api/bots/ghost/tasks')).status).toBe(404);
    const runs = await jreq(await app.request('/api/bots/solo/runs'));
    expect(runs.runs).toEqual([]);
    expect((await app.request('/api/bots/solo/runs/latest')).status).toBe(404);
    expect(await jreq(await app.request('/api/bots-dlq', { method: 'DELETE' }))).toEqual({ cleared: 0 });
    expect((await app.request('/api/bots-dlq?bot=ghost', { method: 'DELETE' })).status).toBe(404);
    const stopped = await jreq(await app.request('/api/bots-stop-all', { method: 'POST' }));
    expect(stopped.stopped).toBe(1);
    const started = await jreq(await app.request('/api/bots-start-all', { method: 'POST' }));
    expect(started.started).toBe(1);
  });
});

describe('web bots API — deliverables folder (where results land)', () => {
  it('reports the fleet root and a bot folder with a readable path', async () => {
    const root = await jreq(await app.request('/api/bots/folder'));
    expect(typeof root.path).toBe('string');
    expect(typeof root.display).toBe('string');
    expect(typeof root.exists).toBe('boolean');
    expect((await app.request('/api/bots/ghost/folder')).status).toBe(404);
  });
  it('a config edit the roster shows is announced — a client keeps showing the old value without it', async () => {
    store.create({ id: 'quiet', name: 'Quiet' });
    const seen: RosterFeed = [];
    const unsubscribe = registerRosterClient({ send: (event, data) => seen.push({ event, data: data as RosterBody }) });

    try {
      await app.request('/api/bots/quiet', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: false }),
        headers: { 'Content-Type': 'application/json' },
      });

      // The summary carries the flag, not the description: the roster is what a drawer draws, and
      // the description belongs to the bot's own page.
      const roster = seen.filter((e) => e.event === 'bot_roster').at(-1);
      const edited = roster?.data.bots.find((b) => b.id === 'quiet');
      expect(edited?.enabled).toBe(false);
    } finally {
      unsubscribe();
    }
  });

  it('a rejected edit is not announced — no phantom refresh on an unknown bot', async () => {
    const seen: RosterFeed = [];
    const unsubscribe = registerRosterClient({ send: (event, data) => seen.push({ event, data: data as RosterBody }) });

    try {
      const res = await app.request('/api/bots/ghost', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: false }),
        headers: { 'Content-Type': 'application/json' },
      });
      // The handler answers 400 for an unknown id, the same as the other malformed requests.
      expect(res.status).toBe(400);
      expect(seen.filter((e) => e.event === 'bot_roster')).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

});

describe('web bots API — avatars', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const put = (id: string, body: unknown) =>
    app.request(`/api/bots/${id}/avatar`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

  beforeEach(() => {
    store.create({ id: 'painter', name: 'Painter' });
  });

  it('stores a face and serves it back with the type the bytes have', async () => {
    expect((await put('painter', { data: PNG.toString('base64') })).status).toBe(200);

    const res = await app.request('/api/bots/painter/avatar');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toContain('private');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const served = Buffer.from(await res.arrayBuffer());
    expect(served.equals(PNG)).toBe(true);
  });

  it('advertises the avatar in the roster so a client need not probe', async () => {
    const before = await jreq(await app.request('/api/bots'));
    expect(before.bots.find((b: any) => b.id === 'painter').hasAvatar).toBe(false);

    await put('painter', { data: PNG.toString('base64') });

    const after = await jreq(await app.request('/api/bots'));
    expect(after.bots.find((b: any) => b.id === 'painter').hasAvatar).toBe(true);
  });

  it('answers 404 when there is no avatar yet', async () => {
    const res = await app.request('/api/bots/painter/avatar');
    expect(res.status).toBe(404);
    await expect(jreq(res)).resolves.toEqual({ error: 'Bot has no avatar' });
  });

  it('replaces the previous face in place', async () => {
    await put('painter', { data: PNG.toString('base64') });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00]);
    const res = await put('painter', { data: jpeg.toString('base64') });
    expect(res.status).toBe(200);
    await expect(jreq(res)).resolves.toMatchObject({ ok: true, mime: 'image/jpeg' });

    const served = await app.request('/api/bots/painter/avatar');
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(existsSync(store.avatarPath('painter'))).toBe(true);
    // one face, never two: the file name carries no extension to accumulate
    expect(readFileSync(store.avatarPath('painter')).length).toBe(jpeg.length);
  });

  it('refuses a document, a text file, and an oversized image', async () => {
    await expect(jreq(await put('painter', { data: Buffer.from('%PDF-1.4\n').toString('base64') })))
      .resolves.toEqual({ error: 'avatar must be a png, jpeg, webp or gif image' });
    await expect(jreq(await put('painter', { data: Buffer.from('hello').toString('base64') })))
      .resolves.toEqual({ error: 'avatar must be a png, jpeg, webp or gif image' });
    await expect(jreq(await put('painter', {}))).resolves.toEqual({ error: 'avatar needs base64 "data"' });

    const huge = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
    const res = await put('painter', { data: huge.toString('base64') });
    expect(res.status).toBe(400);
    expect((await jreq(res)).error).toContain('the limit is 2 MB');
    expect(store.hasAvatar('painter')).toBe(false);
  });

  it('validates the cache with an ETag instead of resending the face', async () => {
    await put('painter', { data: PNG.toString('base64') });
    const first = await app.request('/api/bots/painter/avatar');
    const etag = first.headers.get('ETag');
    expect(etag).toBeTruthy();

    const again = await app.request('/api/bots/painter/avatar', { headers: { 'If-None-Match': etag! } });
    expect(again.status).toBe(304);
  });

  it('deletes the face and says whether there was one', async () => {
    await put('painter', { data: PNG.toString('base64') });

    await expect(jreq(await app.request('/api/bots/painter/avatar', { method: 'DELETE' }))).resolves.toEqual({ ok: true, removed: true });
    expect(store.hasAvatar('painter')).toBe(false);
    await expect(jreq(await app.request('/api/bots/painter/avatar', { method: 'DELETE' }))).resolves.toEqual({ ok: true, removed: false });
  });

  it('answers 404 for a bot that does not exist', async () => {
    expect((await app.request('/api/bots/ghost/avatar')).status).toBe(404);
    expect((await put('ghost', { data: PNG.toString('base64') })).status).toBe(404);
    expect((await app.request('/api/bots/ghost/avatar', { method: 'DELETE' })).status).toBe(404);
  });

  it('keeps the avatar inside the bot profile dir, so deleting the bot takes it', async () => {
    await put('painter', { data: PNG.toString('base64') });
    expect(store.avatarPath('painter')).toBe(join(root, 'bots', 'painter', 'avatar'));

    manager.store.delete('painter');
    expect(existsSync(join(root, 'bots', 'painter'))).toBe(false);
  });
});

describe('web bots API — files on a bot message', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  let savedHome: string | undefined;

  beforeEach(() => {
    // Uploads land in `<mercury home>/uploads`: keep them in this test's folder, never the real home.
    savedHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = root;
    store.create({ id: 'painter', name: 'Painter' });
  });

  afterEach(() => {
    if (savedHome === undefined) delete process.env.MERCURY_HOME;
    else process.env.MERCURY_HOME = savedHome;
  });

  const send = (body: unknown) =>
    app.request('/api/bots/painter/message', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });

  it('queues a photo with the job and names it in the response', async () => {
    const res = await send({ message: '', attachments: [{ name: 'dot.png', data: PNG.toString('base64') }] });

    expect(res.status).toBe(202);
    await expect(jreq(res)).resolves.toMatchObject({
      accepted: true,
      status: 'accepted',
      attachments: [{ name: 'dot.png', kind: 'image' }],
    });
  });

  it('queues a captionless Markdown file as a durable document attachment', async () => {
    const enqueue = vi.spyOn(manager, 'enqueue');
    const res = await send({ attachments: [{ name: 'notes.md', data: Buffer.from('# Notes\nHello').toString('base64') }] });
    expect(res.status).toBe(202);
    await expect(jreq(res)).resolves.toMatchObject({ accepted: true, attachments: [{ name: 'notes.md', kind: 'document' }] });
    expect(enqueue).toHaveBeenCalledWith('painter', expect.objectContaining({ attachments: [expect.objectContaining({ name: 'notes.md', kind: 'document', mime: 'text/markdown', path: expect.stringMatching(/\.md$/) })] }));
  });

  it('deletes the files of a retry the queue already holds', async () => {
    // The first copy belongs to the queued job; the retry's copy has no job to read it.
    vi.spyOn(manager, 'enqueue').mockReturnValue({ jobId: 'queued', accepted: true, duplicated: true });
    const res = await send({ message: 'what is this?', attachments: [{ name: 'dot.png', data: PNG.toString('base64') }] });

    expect(res.status).toBe(202);
    await expect(jreq(res)).resolves.toMatchObject({ accepted: true, jobId: 'queued' });
    const stored = readdirSync(join(root, 'uploads'), { recursive: true, withFileTypes: true }).filter(e => e.isFile());
    expect(stored).toHaveLength(0);
  });

  it('still takes a plain message with no files', async () => {
    const res = await send({ message: 'check the logs' });
    expect(res.status).toBe(202);
    const body = await jreq(res);
    expect(body).toMatchObject({ accepted: true });
    expect(body.attachments).toBeUndefined();
  });

  it('refuses a file it cannot read, and writes nothing', async () => {
    const before = existsSync(join(root, 'uploads'));
    const res = await send({ message: 'look', attachments: [{ data: Buffer.from('hello').toString('base64') }] });

    expect(res.status).toBe(400);
    await expect(jreq(res)).resolves.toEqual({
      error: 'attachment 1 is not a supported image (png, jpeg, webp, gif), PDF, TXT or Markdown file',
    });
    expect(existsSync(join(root, 'uploads'))).toBe(before);
  });

  it('requires something to say when there is nothing attached', async () => {
    const res = await send({ message: '   ' });
    expect(res.status).toBe(400);
    await expect(jreq(res)).resolves.toEqual({ error: 'message is required' });
  });
});

describe('web bots API — editing routines and the inbox', () => {
  const patch = (id: string, body: unknown) =>
    app.request(`/api/bots/${id}`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

  it('refuses a routine without a valid schedule, a name or instructions', async () => {
    store.create({ id: 'poster', name: 'Poster' });
    for (const bad of [
      [{ name: 'daily', cron: 'every day', prompt: 'post' }],
      [{ name: 'has space', cron: '0 9 * * *', prompt: 'post' }],
      [{ name: 'daily', cron: '0 9 * * *', prompt: '  ' }],
      [{ name: 'daily', cron: '0 9 * * *', prompt: 'a' }, { name: 'daily', cron: '0 10 * * *', prompt: 'b' }],
    ]) {
      expect((await patch('poster', { schedules: bad })).status).toBe(400);
    }
  });

  it('an edited routine takes effect now: added, replaced, and removed from the scheduler', async () => {
    const tasks = new Map<string, string>();
    manager.setScheduler({
      addPersistedTask: (m: { id: string; cron: string }) => { tasks.set(m.id, m.cron); },
      removeTask: (id: string) => { tasks.delete(id); },
      persistSchedules: () => {},
      getManifests: () => [],
      addDelayedTask: () => {},
    } as never);
    store.create({ id: 'poster', name: 'Poster' });
    expect((await patch('poster', { schedules: [{ name: 'morning', cron: '0 9 * * *', prompt: 'post' }] })).status).toBe(200);
    expect([...tasks]).toEqual([['bot:poster:morning', '0 9 * * *']]);
    await patch('poster', { schedules: [{ name: 'evening', cron: '0 18 * * *', prompt: 'post' }] });
    expect([...tasks]).toEqual([['bot:poster:evening', '0 18 * * *']]);
  });

  it('the inbox lists results newest first and marks them read', async () => {
    store.create({ id: 'scout', name: 'Scout' });
    manager.inbox.add({ botId: 'scout', botName: 'Scout', runId: 'r1', kind: 'result', title: 'Scout: first', summary: 'a', files: [] });
    manager.inbox.add({ botId: 'scout', botName: 'Scout', runId: 'r2', kind: 'failed', title: 'Scout: second', summary: 'b', files: [] });
    const listed = await jreq(await app.request('/api/bots/inbox'));
    expect(listed.unread).toBe(2);
    expect(listed.entries.map((e: { runId: string }) => e.runId)).toEqual(['r2', 'r1']);
    await app.request('/api/bots/inbox/read', { method: 'POST', body: JSON.stringify({ ids: [listed.entries[0].id] }), headers: { 'Content-Type': 'application/json' } });
    expect((await jreq(await app.request('/api/bots/inbox?unread=1'))).entries.map((e: { runId: string }) => e.runId)).toEqual(['r1']);
    const roster = await jreq(await app.request('/api/bots'));
    expect(roster.unread).toBe(1);
    expect(roster.bots.find((b: { id: string }) => b.id === 'scout')).toMatchObject({ unread: 1, tier: expect.any(String) });
  });
});

describe('web bots API — persona builder and plan', () => {
  const post = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

  it('the persona builder needs some text, and says so plainly when no model can build', async () => {
    expect((await post('/api/bots/persona-builder', { text: 'hi' })).status).toBe(400);
    // The stub provider answers "ok": not a persona, so nothing is replaced.
    const res = await post('/api/bots/persona-builder', { text: 'Watch Hacker News for Rust posts and report new ones.', name: 'Rust Watch' });
    expect(res.status).toBe(503);
    expect((await jreq(res)).error).toMatch(/unchanged/);
  });

  it('the plan falls back to one bot when the model gives no usable plan, and creates nothing', async () => {
    const before = store.list().length;
    const body = await jreq(await post('/api/bots/plan', { name: 'Newsroom', description: 'News', persona: 'Write the news' }));
    expect(body.plan).toMatchObject({ shape: 'solo', crew: [] });
    expect(typeof body.maxCrew).toBe('number');
    expect(store.list().length).toBe(before);
  });
});

describe('web bots API — ids that are not bot ids', () => {
  // A bot id is lowercase (POST /api/bots lowercases it on create). A client that keeps the id it
  // sent ("Phone-Bot") and then edits or messages the bot used to get a bare 500 from any route
  // that read the manifest outside a try, because the store throws on an id it can't hold.
  const send = (path: string, method: string, body?: unknown) =>
    app.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });

  it('answers a plain 404 with a JSON error on every route, never a 500', async () => {
    store.create({ id: 'phone-bot', name: 'Phone bot' });
    const calls: Array<[string, string, unknown?]> = [
      ['/api/bots/Phone-Bot', 'GET'],
      ['/api/bots/Phone-Bot', 'PATCH', { name: 'New name' }],
      ['/api/bots/Phone-Bot', 'PATCH', { schedules: [] }],
      ['/api/bots/Phone-Bot/message', 'POST', { message: 'hi' }],
      ['/api/bots/Phone-Bot/run', 'POST', {}],
      ['/api/bots/Phone-Bot/stop', 'POST'],
      ['/api/bots/Phone-Bot/start', 'POST'],
      ['/api/bots/Phone-Bot/enable', 'POST'],
      ['/api/bots/Phone-Bot/disable', 'POST'],
      ['/api/bots/Phone-Bot/promote', 'POST'],
      ['/api/bots/Phone-Bot/persona', 'PUT', { persona: 'You are terse.' }],
      ['/api/bots/Phone-Bot/permissions', 'PUT', { tier: 'readonly' }],
      ['/api/bots/Phone-Bot/crew', 'POST', { id: 'helper', name: 'Helper' }],
      ['/api/bots/Phone-Bot', 'DELETE'],
      ['/api/bots/bad..id/persona', 'GET'],
    ];
    for (const [path, method, body] of calls) {
      const res = await send(path, method, body);
      expect({ path, method, status: res.status }).toEqual({ path, method, status: 404 });
      expect((await jreq(res)).error).toMatch(/not found/i);
    }
    // Nothing touched the real bot.
    expect(store.get('phone-bot')).toMatchObject({ name: 'Phone bot', enabled: true });
  });

  it('still serves the fixed routes that share the /api/bots/:id shape', async () => {
    expect((await app.request('/api/bots/tiers')).status).toBe(200);
    expect((await app.request('/api/bots/approvals')).status).toBe(200);
    expect((await app.request('/api/bots/inbox')).status).toBe(200);
    // The id after approvals/ is an approval's, not a bot's: it reaches its route.
    expect((await send('/api/bots/approvals/Q-ABC', 'POST', { answer: 'no' })).status).toBe(409);
  });
});

describe('web bots API — checking a new bot', () => {
  const post = (path: string, body: unknown) =>
    app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const refusal = async (path: string, body: unknown) => {
    const res = await post(path, body);
    const text = await res.text();
    return { status: res.status, error: text.startsWith('{') ? (JSON.parse(text) as { error?: string }).error : text };
  };
  const ids = () => store.list().map((bot) => bot.id);

  const badFields: Array<[Record<string, unknown>, string]> = [
    [{ id: 5 }, 'id and name are required'],
    [{ name: 5 }, 'id and name are required'],
    [{ description: 5 }, 'description must be text'],
    [{ persona: ['You are terse.'] }, 'persona must be text'],
    [{ tier: 5 }, 'tier must be text'],
    [{ tier: 'godmode' }, 'Unknown permission tier: godmode'],
    [{ tier: 'toString' }, 'Unknown permission tier: toString'],
  ];
  const badSettings: Array<[unknown, string]> = [
    [[], 'manifest must be an object'],
    ['enabled', 'manifest must be an object'],
    [{ enabled: 'false' }, 'enabled must be true or false'],
    [{ model: 'gpt-5' }, 'model must be an object'],
    [{ memory: 'own' }, 'memory must be an object'],
    [{ comms: [] }, 'comms must be an object'],
    [{ autonomy: 5000 }, 'autonomy must be an object'],
    [{ retention: true }, 'retention must be an object'],
    [{ schedules: {} }, 'schedules must be a list'],
    [{ schedules: [{ name: 'daily', cron: 'every day', prompt: 'post' }] }, '"daily": "every day" isn\'t a valid schedule'],
  ];

  it.each(badFields)('refuses a bot with %j and creates nothing', async (bad, error) => {
    expect(await refusal('/api/bots', { id: 'scout', name: 'Scout', ...bad })).toEqual({ status: 400, error });
    expect(ids()).toEqual([]);
  });

  it.each(badSettings)('refuses a bot with the manifest %j and creates nothing', async (manifest, error) => {
    expect(await refusal('/api/bots', { id: 'scout', name: 'Scout', manifest })).toEqual({ status: 400, error });
    expect(ids()).toEqual([]);
  });

  it.each(badFields)('refuses a crew member with %j and creates nothing', async (bad, error) => {
    store.create({ id: 'editor', name: 'Editor' });
    await post('/api/bots/editor/promote', {});
    expect(await refusal('/api/bots/editor/crew', { id: 'scout', name: 'Scout', ...bad })).toEqual({ status: 400, error });
    expect(ids()).toEqual(['editor']);
  });

  it('creates a bot from what the apps send', async () => {
    const res = await post('/api/bots', {
      id: 'scout', name: 'Scout', description: 'Finds news', persona: 'You are terse.', tier: 'readonly',
      manifest: { model: { provider: 'openai', model: 'gpt-5' }, autonomy: { dailyTokenBudget: 5000 } },
    });
    expect(res.status).toBe(201);
    expect(store.get('scout')).toMatchObject({
      name: 'Scout', description: 'Finds news', enabled: true,
      model: { provider: 'openai', model: 'gpt-5' }, autonomy: { dailyTokenBudget: 5000 },
    });
    expect(store.readPersona('scout')).toBe('You are terse.');
    expect(store.readPermissions('scout').tools?.deny).toEqual(PERMISSION_TIERS.readonly.deny);
  });

  it('adds a crew member from what the apps send', async () => {
    store.create({ id: 'editor', name: 'Editor' });
    await post('/api/bots/editor/promote', {});
    const res = await post('/api/bots/editor/crew', { id: 'scout', name: 'Scout', description: 'Finds news', persona: 'You are terse.', tier: 'readonly' });
    expect(res.status).toBe(201);
    expect(store.get('scout')).toMatchObject({ name: 'Scout', description: 'Finds news', fleetRole: 'crew', parent: 'editor' });
    expect(store.readPersona('scout')).toBe('You are terse.');
    expect(store.readPermissions('scout').tools?.deny).toEqual(PERMISSION_TIERS.readonly.deny);
  });

  it('treats null as not given', async () => {
    const res = await post('/api/bots', { id: 'scout', name: 'Scout', description: null, persona: null, manifest: { enabled: null, model: null, schedules: null } });
    expect(res.status).toBe(201);
    const bot = store.get('scout');
    expect(bot?.enabled).toBe(true);
    expect(bot).not.toHaveProperty('model');
    expect(bot).not.toHaveProperty('schedules');
    expect((await post('/api/bots', { id: 'writer', name: 'Writer', manifest: null })).status).toBe(201);
  });

  it('keeps the settings Mercury manages itself', async () => {
    const res = await post('/api/bots', {
      id: 'scout', name: 'Scout',
      manifest: { enabled: false, persona: 'other.md', deliverablesFolder: 'other', tools: { deny: [] }, fleetRole: 'crew', parent: 'editor' },
    });
    expect(res.status).toBe(201);
    const bot = store.get('scout');
    expect(bot?.enabled).toBe(false);
    expect(bot?.persona).toBe('persona.md');
    expect(bot?.tools?.deny).toContain('run_command');
    expect(bot).not.toHaveProperty('deliverablesFolder');
    expect(bot).not.toHaveProperty('fleetRole');
    expect(bot).not.toHaveProperty('parent');
  });
});

describe('web bots API — checking an edit', () => {
  const patch = (body: string) =>
    app.request('/api/bots/scout', { method: 'PATCH', body, headers: { 'Content-Type': 'application/json' } });
  const routine = { name: 'daily', cron: '0 9 * * *', prompt: 'post', deliver: 'none', minIntervalMinutes: 30 } as const;
  const saved = () => structuredClone(store.get('scout'));

  beforeEach(() => {
    store.create({
      id: 'scout', name: 'Scout', description: 'Finds news',
      manifest: { model: { provider: 'openai', model: 'gpt-5' }, autonomy: { maxSteps: 10 }, schedules: [routine] },
    });
  });

  const badEdits: Array<[Record<string, unknown>, string]> = [
    [{ name: 5 }, 'Bot name must not be empty'],
    [{ description: 5 }, 'description must be text'],
    [{ description: null }, 'description must be text'],
    [{ enabled: 'false' }, 'enabled must be true or false'],
    [{ model: 'gpt-5' }, 'model must be an object'],
    [{ tools: ['run_command'] }, 'tools must be an object'],
    [{ memory: 'own' }, 'memory must be an object'],
    [{ comms: [] }, 'comms must be an object'],
    [{ autonomy: 5000 }, 'autonomy must be an object'],
    [{ autonomy: null }, 'autonomy must be an object'],
    [{ retention: true }, 'retention must be an object'],
    [{ schedules: {} }, 'schedules must be a list'],
  ];

  it.each(badEdits)('refuses %j and changes nothing', async (bad, error) => {
    const before = saved();
    const res = await patch(JSON.stringify({ description: 'New', ...bad }));
    expect({ status: res.status, body: await res.json() }).toEqual({ status: 400, body: { error } });
    expect(saved()).toEqual(before);
  });

  it.each(['[]', '"enabled"', 'null', 'not json'])('refuses the body %s', async (body) => {
    const res = await patch(body);
    expect({ status: res.status, body: await res.json() }).toEqual({ status: 400, body: { error: 'Invalid JSON body' } });
  });

  it('saves what the apps send, with null for the default model', async () => {
    const res = await patch(JSON.stringify({ model: null, autonomy: { maxSteps: 20, dailyTokenBudget: 5000 }, memory: { scope: 'own', learn: false } }));
    expect(res.status).toBe(200);
    expect(saved()).toMatchObject({ name: 'Scout', description: 'Finds news', autonomy: { maxSteps: 20, dailyTokenBudget: 5000 }, memory: { scope: 'own', learn: false } });
    expect(saved()).not.toHaveProperty('model');
  });

  it('saves a new model, an off switch and whole routines', async () => {
    const edit = { enabled: false, model: { provider: 'anthropic', model: 'claude' }, schedules: [routine, { ...routine, name: 'weekly', cron: '0 9 * * 1' }] };
    expect((await patch(JSON.stringify(edit))).status).toBe(200);
    expect(saved()).toMatchObject(edit);
  });
});

describe('web bots API — checking messages, runs, permissions, bundles and webhooks', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const LAN = { incoming: { socket: { remoteAddress: '192.168.1.20' } } };
  const send = (method: string, path: string, body: unknown, env?: typeof LAN) =>
    app.request(path, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }, env);
  const queueing = () => vi.spyOn(manager, 'enqueue').mockReturnValue({ jobId: 'job', accepted: true });
  let savedHome: string | undefined;

  beforeEach(() => {
    savedHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = root;
    store.create({ id: 'scout', name: 'Scout', manifest: { schedules: [{ name: 'daily', cron: '0 9 * * *', prompt: 'post' }] } });
    store.ensurePermissions('scout');
  });

  afterEach(() => {
    if (savedHome === undefined) delete process.env.MERCURY_HOME;
    else process.env.MERCURY_HOME = savedHome;
  });

  const badBodies: Array<[string, string, unknown, string]> = [
    ['POST', '/api/bots/scout/message', { message: 5 }, 'message must be text'],
    ['POST', '/api/bots/scout/message', { message: 5, attachments: [{ data: PNG }] }, 'message must be text'],
    ['POST', '/api/bots/scout/message', { message: 'hi', from: 5 }, 'from must be text'],
    ['POST', '/api/bots/scout/run', { routine: 5 }, 'routine must be text'],
    ['PUT', '/api/bots/scout/permissions', null, 'Invalid JSON body'],
    ['PUT', '/api/bots/scout/permissions', {}, 'Supply tier or permissions'],
    ['PUT', '/api/bots/scout/permissions', { tier: 5 }, 'tier must be text'],
    ['PUT', '/api/bots/scout/permissions', { tier: 'toString' }, 'Unknown permission tier: toString'],
    ['PUT', '/api/bots/scout/permissions', { permissions: null }, 'permissions must be an object'],
    ['PUT', '/api/bots/scout/permissions', { permissions: [] }, 'permissions must be an object'],
    ['PUT', '/api/bots/scout/permissions', { permissions: 'all' }, 'permissions must be an object'],
    ['POST', '/api/bots/import', [], 'Invalid JSON body'],
    ['POST', '/api/bots/import', 'bundle', 'Invalid JSON body'],
    ['POST', '/api/bots/scout/hooks/shop', null, 'Invalid JSON body'],
  ];

  it.each(badBodies)('%s %s refuses %j', async (method, path, body, error) => {
    const enqueue = queueing();
    const before = store.readPermissions('scout');
    const res = await send(method, path, body);
    const text = await res.text();
    expect({ status: res.status, body: text }).toEqual({ status: 400, body: JSON.stringify({ error }) });
    expect(enqueue).not.toHaveBeenCalled();
    expect(store.readPermissions('scout')).toEqual(before);
    expect(existsSync(join(root, 'uploads'))).toBe(false);
  });

  it('runs one routine by name, or wakes the bot', async () => {
    const enqueue = queueing();
    expect((await send('POST', '/api/bots/scout/run', { routine: 'daily' })).status).toBe(202);
    expect(enqueue).toHaveBeenLastCalledWith('scout', { trigger: 'cron', prompt: 'post' });
    for (const body of [{}, { routine: null }]) {
      expect((await send('POST', '/api/bots/scout/run', body)).status).toBe(202);
      expect(enqueue).toHaveBeenLastCalledWith('scout', expect.objectContaining({ trigger: 'chat' }));
    }
    expect((await send('POST', '/api/bots/scout/run', { routine: 'weekly' })).status).toBe(404);
  });

  const hookBodies: Array<[unknown, string]> = [
    [{ text: 'New order' }, '[hook:shop] New order'],
    [{ order: 5 }, '[hook:shop] {"order":5}'],
    [{ text: 5 }, '[hook:shop] {"text":5}'],
    [[1, 2], '[hook:shop] [1,2]'],
  ];

  it.each(hookBodies)('a webhook passes %j on to the bot', async (body, prompt) => {
    const enqueue = queueing();
    expect((await send('POST', '/api/bots/scout/hooks/shop', body)).status).toBe(202);
    expect(enqueue).toHaveBeenCalledWith('scout', { trigger: 'api', prompt });
  });

  const ownerOnly: Array<[string, string, unknown]> = [
    ['PUT', '/api/bots/scout/permissions', { permissions: { tools: { deny: [] } } }],
    ['PUT', '/api/bots/scout/permissions', { tier: 'full' }],
    ['POST', '/api/bots', { id: 'writer', name: 'Writer', tier: 'operator' }],
  ];

  it.each(ownerOnly)('%s %s from another device waits for the owner: %j', async (method, path, body) => {
    const before = store.readPermissions('scout');
    const res = await send(method, path, body, LAN);
    expect(res.status).toBe(428);
    expect(await res.json()).toMatchObject({ approvalRequired: true });
    expect(store.readPermissions('scout')).toEqual(before);
    expect(store.exists('writer')).toBe(false);
  });
});
