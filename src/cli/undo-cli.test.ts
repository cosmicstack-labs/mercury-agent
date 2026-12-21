import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { Command } from 'commander';

const { root, ask } = await vi.hoisted(async () => {
  const { mkdtempSync, realpathSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-undo-cli-')));
  process.env.MERCURY_HOME = join(dir, 'home');
  return { root: dir, ask: vi.fn<(prompt: string) => Promise<string>>() };
});

vi.mock('./ask.js', async (importActual) => ({ ...(await importActual<typeof import('./ask.js')>()), ask }));

import { beginTaskJournal, finishTaskJournal, recordBeforeChange, recordCreation, TASK_BUDGET, undoRoot } from '../undo/journal.js';
import { undoTask } from '../undo/undo.js';
import { runInTurnScope } from '../utils/turn-scope.js';
import { InputClosedError } from './ask.js';
import { registerUndoCli } from './undo-cli.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let work: string;
let out = '';
let n = 0;

beforeEach(() => {
  rmSync(undoRoot(), { recursive: true, force: true });
  work = join(root, `work-${n++}`);
  mkdirSync(work, { recursive: true });
  ask.mockReset();
  const capture = (line = '') => { out += `${line}\n`; };
  vi.spyOn(console, 'log').mockImplementation(capture);
  vi.spyOn(console, 'error').mockImplementation(capture);
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function mercury(...args: string[]): Promise<string> {
  const program = new Command();
  registerUndoCli(program);
  out = '';
  process.exitCode = undefined;
  await program.parseAsync(args, { from: 'user' });
  return stripVTControlCharacters(out);
}

async function task(title: string, age: number, change: () => void): Promise<string> {
  const at = Date.now() - age;
  return runInTurnScope(async () => {
    beginTaskJournal({ title, channelType: 'web', channelId: 'chat-1' }, at, { budget: TASK_BUDGET });
    change();
    return finishTaskJournal(at)!.id;
  });
}

function rewrite(name: string): void {
  const file = join(work, name);
  writeFileSync(file, 'before');
  recordBeforeChange(file);
  writeFileSync(file, 'after');
}

const read = (name: string) => readFileSync(join(work, name), 'utf8');

describe('mercury undo list', () => {
  it('shows one line per task, newest first, and marks what was undone', async () => {
    const recent = await task('tidy my notes', 3 * HOUR, () => {
      rewrite('notes.md');
      recordCreation(join(work, 'extra.md'));
      writeFileSync(join(work, 'extra.md'), 'made');
    });
    const newest = await task('fix the readme', 0, () => rewrite('readme.md'));
    const undone = await task('rename the logo', 2 * DAY, () => rewrite('logo.svg'));
    undoTask(undone);

    const lines = (await mercury('undo', 'list')).split('\n').filter((l) => / · /.test(l));
    expect(lines).toEqual([
      `  ${newest}  fix the readme  · 1 file changed · just now`,
      `  ${recent}  tidy my notes  · 1 file changed, 1 created · 3 h ago`,
      `  ${undone}  rename the logo  · 1 file changed · 2 days ago · undone`,
    ]);
  });

  it('leaves out tasks older than two weeks', async () => {
    await task('from last month', 15 * DAY, () => rewrite('old.md'));
    expect(await mercury('undo', 'list')).toContain('Nothing to undo');
    expect(readdirSync(undoRoot())).toHaveLength(1);
  });

  it('keeps control codes in a title away from the terminal', async () => {
    await task('\x1b[2J\x1b]0;hidden\x07tidy\x1b[1A my notes', 0, () => rewrite('notes.md'));
    const text = await mercury('undo', 'list');
    expect(text).toContain('  tidy my notes  ');
    expect(out).not.toContain('\x1b[2J');
    expect(out).not.toContain('\x1b[1A');
    expect(out).not.toContain('\x1b]');
    expect(out).not.toContain('\x07');
  });
});

describe('mercury undo <task-id>', () => {
  it('shows the plan, asks, and puts everything back on yes', async () => {
    const id = await task('tidy my notes', 0, () => {
      rewrite('notes.md');
      writeFileSync(join(work, 'old.md'), 'keep me');
      recordBeforeChange(join(work, 'old.md'));
      rmSync(join(work, 'old.md'));
      recordCreation(join(work, 'new', 'file.md'));
      mkdirSync(join(work, 'new'));
      writeFileSync(join(work, 'new', 'file.md'), 'made');
    });
    ask.mockImplementation(async () => {
      expect(out).toContain('Put back: notes.md, old.md');
      expect(out).toContain('Remove what it created: new');
      expect(read('notes.md')).toBe('after');
      return 'y';
    });

    const text = await mercury('undo', id);
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0][0]).toContain('Undo? (y/N)');
    expect(text).toContain('Undid "tidy my notes".');
    expect(read('notes.md')).toBe('before');
    expect(read('old.md')).toBe('keep me');
    expect(existsSync(join(work, 'new'))).toBe(false);
    expect(process.exitCode).toBeUndefined();
  });

  it.each(['', 'n', 'no', 'maybe'])('changes nothing when the answer is "%s"', async (answer) => {
    const id = await task('tidy my notes', 0, () => rewrite('notes.md'));
    ask.mockResolvedValue(answer);
    expect(await mercury('undo', id)).toContain('Nothing was changed.');
    expect(read('notes.md')).toBe('after');
    expect(process.exitCode).toBeUndefined();
  });

  it('changes nothing and fails when no answer can be read', async () => {
    const id = await task('tidy my notes', 0, () => rewrite('notes.md'));
    ask.mockRejectedValue(new InputClosedError());
    expect(await mercury('undo', id)).toContain('add --yes');
    expect(read('notes.md')).toBe('after');
    expect(process.exitCode).toBe(1);
  });

  it.each(['--yes', '-y'])('undoes without asking with %s', async (flag) => {
    const id = await task('tidy my notes', 0, () => rewrite('notes.md'));
    expect(await mercury('undo', id, flag)).toContain('Undid "tidy my notes".');
    expect(ask).not.toHaveBeenCalled();
    expect(read('notes.md')).toBe('before');
  });

  it('leaves a file that changed again after the task, and says so', async () => {
    const id = await task('tidy my notes', 0, () => rewrite('notes.md'));
    writeFileSync(join(work, 'notes.md'), 'my own edit');
    expect(await mercury('undo', id, '--yes')).toContain('changed again after the task');
    expect(read('notes.md')).toBe('my own edit');
  });

  it('undoes a task that a crash cut short', async () => {
    await runInTurnScope(async () => {
      beginTaskJournal({ title: 'cut short', channelType: 'web', channelId: 'chat-1' }, Date.now(), { budget: TASK_BUDGET });
      rewrite('draft.md');
    });
    const [id] = readdirSync(undoRoot());
    expect(await mercury('undo', id, '--yes')).toContain('This task is still running.');

    const manifest = join(undoRoot(), id, 'manifest.json');
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), pid: 9_999_999 }));
    expect(await mercury('undo', 'list')).toContain('cut short');
    await mercury('undo', id, '--yes');
    expect(read('draft.md')).toBe('before');
  });

  it('fails on an unknown or already undone task', async () => {
    expect(await mercury('undo', 'nope', '--yes')).toContain('No such task to undo.');
    expect(process.exitCode).toBe(1);
    const id = await task('tidy my notes', 0, () => rewrite('notes.md'));
    await mercury('undo', id, '--yes');
    expect(await mercury('undo', id, '--yes')).toContain('This task was already undone.');
    expect(process.exitCode).toBe(1);
  });
});
