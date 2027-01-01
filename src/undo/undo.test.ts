import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Undo (ADR-054): a task's journal is kept before each change, and undoing
 * the task puts every file back — without touching anything changed later.
 */

const root = await vi.hoisted(async () => {
  const { mkdtempSync, realpathSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-undo-')));
  process.env.MERCURY_HOME = join(dir, 'home');
  return dir;
});

import { vi } from 'vitest';
const journal = await import('./journal.js');
const { beginTaskJournal, finishTaskJournal, listTasks, noteUndoable, recordBeforeChange, recordCreation, recordGitHead } = journal;
const { planUndo, undoTask, describeUndo, describePlan } = await import('./undo.js');
const { commandTargets, recordCommand } = await import('./shell-targets.js');
const { splitShellSegments } = await import('../capabilities/permissions.js');
const { runInTurnScope } = await import('../utils/turn-scope.js');

afterAll(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
function workdir(): string {
  const d = join(root, `work-${n++}`);
  mkdirSync(d, { recursive: true });
  return d;
}

/** Run `fn` as one task in this chat and return the saved journal. */
async function task(fn: () => void | Promise<void>, title = 'do the thing') {
  return runInTurnScope(async () => {
    // A fixed budget: the copies mustn't depend on how full this machine's disk is.
    beginTaskJournal({ title, channelType: 'web', channelId: 'chat-1' }, Date.now(), { budget: journal.TASK_BUDGET });
    await fn();
    return finishTaskJournal();
  });
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

describe('the task journal', () => {
  it('puts a changed file back, removes a created one, and restores a deleted one', async () => {
    const d = workdir();
    writeFileSync(join(d, 'notes.md'), 'original');
    writeFileSync(join(d, 'old.txt'), 'keep me');
    const m = await task(() => {
      recordBeforeChange(join(d, 'notes.md'));
      writeFileSync(join(d, 'notes.md'), 'rewritten');
      recordCreation(join(d, 'new', 'deep', 'file.txt'));
      mkdirSync(join(d, 'new', 'deep'), { recursive: true });
      writeFileSync(join(d, 'new', 'deep', 'file.txt'), 'made');
      recordBeforeChange(join(d, 'old.txt'));
      rmSync(join(d, 'old.txt'));
    });
    expect(m).not.toBeNull();
    const report = undoTask(m!.id);
    if ('error' in report) throw new Error(report.error);
    expect(readFileSync(join(d, 'notes.md'), 'utf8')).toBe('original');
    expect(readFileSync(join(d, 'old.txt'), 'utf8')).toBe('keep me');
    expect(existsSync(join(d, 'new'))).toBe(false);
    expect(describeUndo(report)).toMatch(/^Undid "do the thing"/);
    expect(undoTask(m!.id)).toEqual({ error: 'This task was already undone.' });
  });

  it('never overwrites a file changed again after the task', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'v1');
    const m = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'v2 by Mercury');
    });
    writeFileSync(join(d, 'a.txt'), 'v3 by the owner');
    const plan = planUndo(m!.id);
    expect('error' in plan ? [] : plan.skipped).toEqual([{ path: join(d, 'a.txt'), why: 'changed again after the task' }]);
    undoTask(m!.id);
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('v3 by the owner');
  });

  it('keeps no journal when nothing changed, and records nothing outside a task', async () => {
    const d = workdir();
    const before = listTasks().length;
    expect(await task(() => { recordBeforeChange(join(d, 'never-made.txt')); noteUndoable('sent an email'); })).toBeNull();
    recordBeforeChange(join(d, 'outside.txt'));
    writeFileSync(join(d, 'outside.txt'), 'x');
    expect(listTasks().length).toBe(before);
  });

  it('only the first record of a path counts: its state before the task', async () => {
    const d = workdir();
    writeFileSync(join(d, 'f.txt'), 'first');
    const m = await task(() => {
      recordBeforeChange(join(d, 'f.txt'));
      writeFileSync(join(d, 'f.txt'), 'second');
      recordBeforeChange(join(d, 'f.txt'));
      writeFileSync(join(d, 'f.txt'), 'third');
    });
    undoTask(m!.id);
    expect(readFileSync(join(d, 'f.txt'), 'utf8')).toBe('first');
  });

  it('lists tasks per chat, newest first', async () => {
    const d = workdir();
    await task(() => { recordCreation(join(d, 'x1')); writeFileSync(join(d, 'x1'), '1'); }, 'first task');
    await new Promise((r) => setTimeout(r, 5));
    await task(() => { recordCreation(join(d, 'x2')); writeFileSync(join(d, 'x2'), '2'); }, 'second task');
    const titles = listTasks({ channelId: 'chat-1' }).map((t) => t.title);
    expect(titles.indexOf('second task')).toBeLessThan(titles.indexOf('first task'));
    expect(listTasks({ channelId: 'another-chat' })).toEqual([]);
  });
});

describe('shell commands', () => {
  it('undoes "organise my Downloads": mkdir -p and mv with a glob', async () => {
    const d = workdir();
    for (const f of ['a.pdf', 'b.pdf', 'c.jpg']) writeFileSync(join(d, f), f);
    const command = 'mkdir -p PDFs && mv *.pdf PDFs/';
    const m = await task(() => {
      recordCommand(command, d, splitShellSegments);
      execFileSync('sh', ['-c', command], { cwd: d });
    });
    expect(existsSync(join(d, 'PDFs', 'a.pdf'))).toBe(true);
    undoTask(m!.id);
    expect(readFileSync(join(d, 'a.pdf'), 'utf8')).toBe('a.pdf');
    expect(readFileSync(join(d, 'b.pdf'), 'utf8')).toBe('b.pdf');
    expect(existsSync(join(d, 'PDFs'))).toBe(false);
    expect(existsSync(join(d, 'c.jpg'))).toBe(true);
  });

  it('undoes a redirect, sed -i and rm', async () => {
    const d = workdir();
    writeFileSync(join(d, 'config.ini'), 'debug=false\n');
    writeFileSync(join(d, 'log.txt'), 'old log\n');
    writeFileSync(join(d, 'junk.tmp'), 'junk');
    const command = `echo "fresh" > log.txt && sed -i.bak 's/false/true/' config.ini && rm junk.tmp`;
    const m = await task(() => {
      recordCommand(command, d, splitShellSegments);
      execFileSync('sh', ['-c', command], { cwd: d });
    });
    undoTask(m!.id);
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('old log\n');
    expect(readFileSync(join(d, 'config.ini'), 'utf8')).toBe('debug=false\n');
    expect(readFileSync(join(d, 'junk.tmp'), 'utf8')).toBe('junk');
    expect(existsSync(join(d, 'config.ini.bak'))).toBe(false);
  });

  it('reads what a command will change', () => {
    const d = workdir();
    mkdirSync(join(d, 'out'));
    const t = (c: string) => commandTargets(c, d, splitShellSegments);
    expect(t('ls -la && cat a.txt | grep x && git status').paths).toEqual([]);
    expect(t('ls -la && git status').opaque).toEqual([]);
    expect(t('cp a.txt out').paths).toEqual([join(d, 'out', 'a.txt')]);
    expect(t('mv a.txt b.txt').paths).toEqual([join(d, 'a.txt'), join(d, 'b.txt')]);
    expect(t('cd out && touch x.md').paths).toEqual([join(d, 'out', 'x.md')]);
    expect(t('curl -o page.html https://example.com').paths).toEqual([join(d, 'page.html')]);
    expect(t('ffmpeg -i in.mov -c:v libx264 out.mp4').paths).toContain(join(d, 'out.mp4'));
    expect(t('git commit -m "x"').commits).toEqual([d]);
    expect(t('npm test').opaque).toEqual([]);
    expect(t('python3 tidy.py').opaque).toEqual(['python3 tidy.py']);
    expect(t('rm -rf $DIR').opaque.length).toBe(1);
  });
});

describe("Mercury's file tools record before they write", () => {
  it('write_file, create_file, edit_file and delete_file are all undone', async () => {
    const { PermissionManager } = await import('../capabilities/permissions.js');
    const { createWriteFileTool } = await import('../capabilities/filesystem/write-file.js');
    const { createCreateFileTool } = await import('../capabilities/filesystem/create-file.js');
    const { createEditFileTool } = await import('../capabilities/filesystem/edit-file.js');
    const { createDeleteFileTool } = await import('../capabilities/filesystem/delete-file.js');
    const d = workdir();
    writeFileSync(join(d, 'a.md'), 'alpha');
    writeFileSync(join(d, 'b.md'), 'beta');
    writeFileSync(join(d, 'c.md'), 'gamma');
    const pm = new PermissionManager();
    pm.setAutoApproveAll(true);
    pm.addTempScope(d, true, true);
    const cwd = () => d;
    const run = (t: unknown, input: Record<string, string>) => (t as { execute: (i: unknown, o: unknown) => Promise<string> }).execute(input, {});
    const m = await task(async () => {
      expect(await run(createWriteFileTool(pm, cwd), { path: 'a.md', content: 'ALPHA' })).toMatch(/Successfully/);
      expect(await run(createCreateFileTool(pm, cwd), { path: 'sub/new.md', content: 'new' })).toMatch(/Successfully/);
      expect(await run(createEditFileTool(pm, cwd), { path: 'b.md', old_string: 'beta', new_string: 'BETA' })).toMatch(/Success|Edited|edited/);
      expect(await run(createDeleteFileTool(pm, cwd), { path: 'c.md' })).toMatch(/Success|Deleted|deleted/);
    });
    expect(m!.paths.length).toBe(4);
    undoTask(m!.id);
    expect(readFileSync(join(d, 'a.md'), 'utf8')).toBe('alpha');
    expect(readFileSync(join(d, 'b.md'), 'utf8')).toBe('beta');
    expect(readFileSync(join(d, 'c.md'), 'utf8')).toBe('gamma');
    expect(existsSync(join(d, 'sub'))).toBe(false);
  });
});

describe('git', () => {
  function commit(d: string, ...args: string[]) {
    git(d, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', ...args);
  }

  function repo() {
    const d = workdir();
    git(d, 'init', '-q');
    writeFileSync(join(d, 'a.txt'), '1');
    git(d, 'add', '.');
    commit(d, '-m', 'base');
    return d;
  }

  it('takes back a local commit', async () => {
    const d = repo();
    const base = git(d, 'rev-parse', 'HEAD');

    const local = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), '2');
      recordGitHead(d);
      commit(d, '-am', 'by Mercury');
    });
    const report = undoTask(local!.id);
    if ('error' in report) throw new Error(report.error);
    expect(git(d, 'rev-parse', 'HEAD')).toBe(base);
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('1');
  });

  it('keeps a commit that was pushed', async () => {
    const d = repo();
    const remote = workdir();
    git(remote, 'init', '--bare', '-q');
    git(d, 'remote', 'add', 'origin', remote);
    const pushed = await task(() => {
      recordGitHead(d);
      writeFileSync(join(d, 'b.txt'), 'b');
      git(d, 'add', '.');
      commit(d, '-m', 'pushed by Mercury');
      git(d, 'push', '-q', 'origin', 'HEAD:main');
    });
    const head = git(d, 'rev-parse', 'HEAD');
    const report = undoTask(pushed!.id);
    if ('error' in report) throw new Error(report.error);
    expect(git(d, 'rev-parse', 'HEAD')).toBe(head);
    expect(readFileSync(join(d, 'b.txt'), 'utf8')).toBe('b');
    expect(report.git[0]).toContain('already pushed');
  });
});

describe('the web API (Desktop and phones)', () => {
  it('lists a chat\'s tasks, shows the plan, and undoes', async () => {
    const api = (await import('../web/api/undo.js')).default;
    const d = workdir();
    writeFileSync(join(d, 'doc.md'), 'before');
    const m = await task(() => { recordBeforeChange(join(d, 'doc.md')); writeFileSync(join(d, 'doc.md'), 'after'); }, 'edit doc.md');
    const list = await (await api.request('/api/undo/tasks?channelId=chat-1')).json() as { tasks: Array<{ id: string; summary: string }> };
    expect(list.tasks[0]).toMatchObject({ id: m!.id, summary: '1 file changed' });
    const plan = await (await api.request(`/api/undo/tasks/${m!.id}`)).json() as { text: string; restore: string[] };
    expect(plan.restore).toEqual([join(d, 'doc.md')]);
    expect(plan.text).toMatch(/^Undo "edit doc.md"\?/);
    const done = await api.request(`/api/undo/tasks/${m!.id}`, { method: 'POST' });
    expect(done.status).toBe(200);
    expect(readFileSync(join(d, 'doc.md'), 'utf8')).toBe('before');
    expect((await api.request(`/api/undo/tasks/${m!.id}`, { method: 'POST' })).status).toBe(409);
    expect((await api.request('/api/undo/tasks/..%2F..%2Fetc', { method: 'POST' })).status).toBe(404);
  });
});

describe('robustness', () => {
  const { recoverJournals, undoRoot, TASK_BUDGET } = await_import();

  it('a task cut short by a crash can still be undone after the restart', async () => {
    const d = workdir();
    writeFileSync(join(d, 'draft.md'), 'mine');
    let id = '';
    await runInTurnScope(async () => {
      beginTaskJournal({ title: 'crashes midway', channelType: 'web', channelId: 'chat-1' }, Date.now(), { budget: journal.TASK_BUDGET });
      recordBeforeChange(join(d, 'draft.md'));
      writeFileSync(join(d, 'draft.md'), 'half-written');
      // The process dies here: finishTaskJournal never runs.
      const dir = readdirSync(undoRoot()).find((n) => readFileSync(join(undoRoot(), n, 'manifest.json'), 'utf8').includes('crashes midway'))!;
      id = dir;
      const m = JSON.parse(readFileSync(join(undoRoot(), dir, 'manifest.json'), 'utf8'));
      m.pid = 999_999_9; // a process that no longer exists
      writeFileSync(join(undoRoot(), dir, 'manifest.json'), JSON.stringify(m));
    });
    expect(planUndo(id)).toEqual({ error: 'This task is still running. Undo it once it has finished.' });
    expect(recoverJournals()).toBe(1);
    const r = undoTask(id);
    if ('error' in r) throw new Error(r.error);
    expect(readFileSync(join(d, 'draft.md'), 'utf8')).toBe('mine');
  });

  it('removes copies a crash left without any record', () => {
    const stray = join(undoRoot(), 'zzz-000000');
    mkdirSync(join(stray, 'files'), { recursive: true });
    writeFileSync(join(stray, 'files', '0'), 'leftover');
    recoverJournals(Date.now() + 2 * 60 * 60 * 1000);
    expect(existsSync(stray)).toBe(false);
  });

  // Windows has no POSIX permission bits (Node reports 0o666 for every file);
  // there the copies live in the user's profile, private by its access list.
  it.skipIf(process.platform === 'win32')('keeps copies private to the owner', async () => {
    const d = workdir();
    writeFileSync(join(d, '.env'), 'SECRET=1');
    const m = await task(() => { recordBeforeChange(join(d, '.env')); writeFileSync(join(d, '.env'), 'SECRET=2'); });
    const mode = (p: string) => statSync(p).mode & 0o777;
    expect(mode(undoRoot())).toBe(0o700);
    expect(mode(join(undoRoot(), m!.id))).toBe(0o700);
    expect(mode(join(undoRoot(), m!.id, 'files'))).toBe(0o700);
    expect(mode(join(undoRoot(), m!.id, 'manifest.json'))).toBe(0o600);
  });

  it('keeps no copies when the disk is nearly full, and says so', async () => {
    const d = workdir();
    writeFileSync(join(d, 'big.txt'), 'x');
    const m = await runInTurnScope(async () => {
      beginTaskJournal({ title: 'low disk', channelType: 'web', channelId: 'chat-1' }, Date.now(), { free: 500 * 1024 * 1024 });
      recordBeforeChange(join(d, 'big.txt'));
      writeFileSync(join(d, 'big.txt'), 'y');
      recordCreation(join(d, 'new.txt'));
      writeFileSync(join(d, 'new.txt'), 'n');
      return finishTaskJournal();
    });
    expect(m!.paths.find((e) => e.path === join(d, 'big.txt'))).toMatchObject({ tooBig: true, notKept: 'low disk space' });
    expect(m!.notes.join(' ')).toContain("wasn't kept (low disk space)");
    const r = undoTask(m!.id);
    if ('error' in r) throw new Error(r.error);
    // What needs no copy (removing a file it created) is still undone.
    expect(existsSync(join(d, 'new.txt'))).toBe(false);
    expect(readFileSync(join(d, 'big.txt'), 'utf8')).toBe('y');
    expect(r.skipped).toEqual([{ path: join(d, 'big.txt'), why: 'low disk space' }]);
  });

  it("stops copying once a task's limit is reached", async () => {
    const d = workdir();
    // 1 MB each, and a task allowed 2.5 MB: the third doesn't fit.
    for (const n of ['a.bin', 'b.bin', 'c.bin']) writeFileSync(join(d, n), Buffer.alloc(1024 * 1024));
    const m = await runInTurnScope(async () => {
      beginTaskJournal({ title: 'budget', channelType: 'web', channelId: 'chat-1' }, Date.now(), { budget: 2.5 * 1024 * 1024 });
      for (const n of ['a.bin', 'b.bin', 'c.bin']) { recordBeforeChange(join(d, n)); writeFileSync(join(d, n), 'changed'); }
      return finishTaskJournal();
    });
    expect(TASK_BUDGET).toBeGreaterThan(0);
    const kept = m!.paths.filter((e) => !e.tooBig).map((e) => e.path);
    expect(kept).toEqual([join(d, 'a.bin'), join(d, 'b.bin')]);
    expect(m!.paths.find((e) => e.path === join(d, 'c.bin'))?.notKept).toBe("this task's copies reached their limit");
  });

  it('puts back a large file byte for byte (cloned with cp -c on macOS)', async () => {
    const d = workdir();
    const big = join(d, 'video.mov');
    const original = Buffer.alloc(2 * 1024 * 1024 + 17, 7);
    original[123_456] = 1;
    writeFileSync(big, original);
    const m = await task(() => {
      recordBeforeChange(big);
      writeFileSync(big, 'replaced');
    });
    expect(m?.paths[0]).toMatchObject({ kind: 'file' });
    const report = undoTask(m!.id);
    expect('restored' in report && report.restored).toEqual([big]);
    expect(readFileSync(big).equals(original)).toBe(true);
  });

  it('a restore that fails leaves the current file as it is (copy first, swap after)', async () => {
    const d = workdir();
    const file = join(d, 'notes.md');
    writeFileSync(file, 'original');
    const m = await task(() => { recordBeforeChange(file); writeFileSync(file, 'rewritten by the task'); });
    // The kept copy is gone (deleted, unreadable disk): putting it back must fail.
    rmSync(join(journal.undoRoot(), m!.id, m!.paths[0].snapshot!));
    const report = undoTask(m!.id);
    expect('skipped' in report && report.skipped.map((s) => s.path)).toEqual([file]);
    expect(readFileSync(file, 'utf8')).toBe('rewritten by the task');
    expect(readdirSync(d).filter((n) => n.includes('mercury-undo'))).toEqual([]);
  });

  it('replaces a folder the task changed, and a file that became a folder', async () => {
    const d = workdir();
    mkdirSync(join(d, 'site'));
    writeFileSync(join(d, 'site', 'index.html'), 'v1');
    writeFileSync(join(d, 'config'), 'a file');
    const m = await task(() => {
      recordBeforeChange(join(d, 'site'));
      rmSync(join(d, 'site'), { recursive: true });
      mkdirSync(join(d, 'site'));
      writeFileSync(join(d, 'site', 'other.html'), 'v2');
      recordBeforeChange(join(d, 'config'));
      rmSync(join(d, 'config'));
      mkdirSync(join(d, 'config'));
    });
    const report = undoTask(m!.id);
    expect('restored' in report && report.restored.sort()).toEqual([join(d, 'config'), join(d, 'site')].sort());
    expect(readdirSync(join(d, 'site'))).toEqual(['index.html']);
    expect(readFileSync(join(d, 'config'), 'utf8')).toBe('a file');
    expect(readdirSync(d).filter((n) => n.includes('mercury-undo'))).toEqual([]);
  });

  it('shows control characters in the "can\'t be undone" notes as codes', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'x');
    const m = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'y');
      noteUndoable('sent a message to evil\u001b[2Jname');
    });
    const plan = planUndo(m!.id);
    const { describePlan } = await import('./undo.js');
    const text = describePlan(plan as never);
    expect(text).toContain('evil\\x1b[2Jname');
    expect(text).not.toContain('\u001b');
  });

  it('reads rsync and {a,b} lists', () => {
    const d = workdir();
    mkdirSync(join(d, 'backup'));
    const t = (c: string) => commandTargets(c, d, splitShellSegments).paths;
    expect(t('touch notes-{mon,tue}.md')).toEqual([join(d, 'notes-mon.md'), join(d, 'notes-tue.md')]);
    expect(t('rsync -a photos backup')).toEqual([join(d, 'backup', 'photos')]);
    expect(t('rsync -a photos/ backup')).toEqual([join(d, 'backup')]);
    expect(t('rsync a.txt b.txt')).toEqual([join(d, 'b.txt')]);
    expect(commandTargets('rsync -a photos user@host:/srv', d, splitShellSegments).opaque.length).toBe(1);
  });
});

describe('the plan and report as text', () => {
  it('shows control characters in a path instead of starting a line with them', () => {
    const dir = join(root, 'odd names');
    const task = { id: 'mx0-000000', title: 'tidy', channelType: 'web', channelId: 'chat-1', startedAt: 0, paths: [], git: [], notes: [] };
    const skipped = [{ path: join(dir, 'd\ne'), why: 'changed again after the task' }];
    const plan = describePlan({ task, restore: [join(dir, 'a\nPut back: everything')], remove: [join(dir, 'b\r\x1b[2Kc')], skipped, git: ['commits in /repo\nx stay: already pushed'], notes: [] });
    const report = describeUndo({ task, restored: [join(dir, 'a\nPut back: everything')], removed: [], skipped, git: [], notes: [] });

    expect(plan.split('\n')).toHaveLength(5);
    expect(plan).toContain('a\\x0aPut back: everything');
    expect(plan).toContain('b\\x0d\\x1b[2Kc');
    expect(plan).toContain('Commits in /repo\\x0ax stay: already pushed.');
    expect(plan).toContain('d\\x0ae (changed again after the task)');
    expect(report.split('\n')).toHaveLength(3);
    expect(`${plan}${report}`).not.toContain('\r');
    expect(`${plan}${report}`).not.toContain('\x1b');
  });
});

describe('undoing a task again', () => {
  it('lets a task be undone again when nothing was put back', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'v1');
    const m = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'v2 by Mercury');
    });
    writeFileSync(join(d, 'a.txt'), 'v3 by the owner');
    const first = undoTask(m!.id);
    if ('error' in first) throw new Error(first.error);
    expect(describeUndo(first)).toMatch(/^Nothing could be undone/);
    expect(journal.loadTask(m!.id)!.undoResult).toBe('nothing');
    expect(journal.undoneLabel(journal.loadTask(m!.id)!)).toBe('nothing could be undone');

    writeFileSync(join(d, 'a.txt'), 'v2 by Mercury');
    const second = undoTask(m!.id);
    if ('error' in second) throw new Error(second.error);
    expect(second.restored).toEqual([join(d, 'a.txt')]);
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('v1');
    expect(journal.undoneLabel(journal.loadTask(m!.id)!)).toBe('undone');
    expect(undoTask(m!.id)).toEqual({ error: 'This task was already undone.' });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('names a file it could not read, and undoes it once it can', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'v1');
    const m = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'v2 by Mercury');
    });
    chmodSync(join(d, 'a.txt'), 0o000);
    const first = undoTask(m!.id);
    if ('error' in first) throw new Error(first.error);
    expect(first.skipped).toEqual([{ path: join(d, 'a.txt'), why: "couldn't read it: it may be open in another program" }]);
    chmodSync(join(d, 'a.txt'), 0o644);
    const second = undoTask(m!.id);
    if ('error' in second) throw new Error(second.error);
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('v1');
  });

  it('keeps the copies the first attempt made', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'a v1');
    writeFileSync(join(d, 'b.txt'), 'b v1');
    const m = await task(() => {
      recordBeforeChange(join(d, 'b.txt'));
      writeFileSync(join(d, 'b.txt'), 'b v2');
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'a v2');
    });
    const taskDir = join(journal.undoRoot(), m!.id);
    rmSync(join(taskDir, m!.paths.find((e) => e.path === join(d, 'a.txt'))!.snapshot!));
    writeFileSync(join(d, 'b.txt'), 'b v3 by the owner');
    const first = undoTask(m!.id);
    if ('error' in first) throw new Error(first.error);
    expect(first.skipped.map((s) => s.path)).toEqual([join(d, 'b.txt'), join(d, 'a.txt')]);
    expect(readFileSync(join(taskDir, 'undone', '0'), 'utf8')).toBe('a v2');

    writeFileSync(join(d, 'b.txt'), 'b v2');
    const second = undoTask(m!.id);
    if ('error' in second) throw new Error(second.error);
    expect(readFileSync(join(d, 'b.txt'), 'utf8')).toBe('b v1');
    expect(readFileSync(join(taskDir, 'undone', '0'), 'utf8')).toBe('a v2');
    expect(journal.undoneLabel(journal.loadTask(m!.id)!)).toBe('partly undone');
  });

  it('a task partly undone stays undone', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'a v1');
    writeFileSync(join(d, 'b.txt'), 'b v1');
    const m = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'a v2');
      recordBeforeChange(join(d, 'b.txt'));
      writeFileSync(join(d, 'b.txt'), 'b v2');
    });
    writeFileSync(join(d, 'b.txt'), 'b v3 by the owner');
    undoTask(m!.id);
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('a v1');
    expect(journal.undoneLabel(journal.loadTask(m!.id)!)).toBe('partly undone');
    expect(planUndo(m!.id)).toEqual({ error: 'This task was already undone.' });
  });

  it('a task undone before the result was kept stays undone', async () => {
    const d = workdir();
    writeFileSync(join(d, 'a.txt'), 'v1');
    const m = await task(() => {
      recordBeforeChange(join(d, 'a.txt'));
      writeFileSync(join(d, 'a.txt'), 'v2 by Mercury');
    });
    writeFileSync(join(d, 'a.txt'), 'v3 by the owner');
    undoTask(m!.id);
    const saved = journal.loadTask(m!.id)!;
    delete saved.undoResult;
    journal.saveTask(saved);
    expect(journal.undoneLabel(saved)).toBe('undone');
    expect(planUndo(m!.id)).toEqual({ error: 'This task was already undone.' });
  });
});

function await_import() {
  return {
    recoverJournals: (now?: number) => journal.recoverJournals(now),
    undoRoot: () => journal.undoRoot(),
    TASK_BUDGET: journal.TASK_BUDGET,
  };
}
