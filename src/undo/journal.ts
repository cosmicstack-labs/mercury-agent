/**
 * Undo (ADR-054): each task keeps a journal of what it changes, written
 * before the change happens, so the owner can rewind the whole task.
 *
 * A task is one turn of a chat. The turn claims its own journal
 * (`beginTaskJournal`, ADR-037 turn scope); the file tools, run_command and
 * git_commit record into it; `finishTaskJournal` fingerprints what each
 * recorded path looks like afterwards and saves the journal, or drops it when
 * the task changed nothing. Outside a claimed turn every record call is a
 * no-op, so bots and background work are untouched.
 *
 * On disk: ~/.mercury/undo/<task id>/manifest.json, plus snapshots under
 * files/ and, once undone, the state Undo replaced under undone/.
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { getMercuryHome } from '../utils/config.js';
import { ScopedValue } from '../utils/turn-scope.js';
import { logger } from '../utils/logger.js';

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_DIR_FILES = 2000;
export const MAX_DIR_BYTES = 200 * 1024 * 1024;
export const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_NOTES = 30;

export type PathKind = 'file' | 'dir' | 'link' | 'missing';

export interface PathEntry {
  path: string;
  /** What was there before the task touched it. */
  kind: PathKind;
  /** Snapshot location inside the task folder (files and folders). */
  snapshot?: string;
  /** Permission bits of a file. */
  mode?: number;
  /** A symlink's target. */
  target?: string;
  /** Too large to keep a copy of: listed, never restored. */
  tooBig?: boolean;
  /** Fingerprint once the task finished (finishTaskJournal). */
  after?: string;
}

export interface GitEntry {
  repo: string;
  /** HEAD before the task's first commit ('' in a repository with no commits yet). */
  headBefore: string;
  headAfter?: string;
}

export interface TaskManifest {
  id: string;
  /** The owner's message that started the task. */
  title: string;
  channelType: string;
  channelId: string;
  startedAt: number;
  finishedAt?: number;
  paths: PathEntry[];
  git: GitEntry[];
  /** What the task did that Undo can't reverse: sent messages, pushes, commands it couldn't read. */
  notes: string[];
  undoneAt?: number;
}

interface Live {
  manifest: TaskManifest;
  dir: string;
  counter: number;
}

const live = new ScopedValue<Live | null>(null);

export function undoRoot(): string {
  return join(getMercuryHome(), 'undo');
}

function newId(now: number): string {
  return `${now.toString(36)}-${randomBytes(3).toString('hex')}`;
}

/** Start the calling turn's journal (no-op outside a turn scope). */
export function beginTaskJournal(task: { title: string; channelType: string; channelId: string }, now = Date.now()): void {
  const id = newId(now);
  live.claim({
    manifest: { id, title: task.title.replace(/\s+/g, ' ').trim().slice(0, 200), channelType: task.channelType, channelId: task.channelId, startedAt: now, paths: [], git: [], notes: [] },
    dir: join(undoRoot(), id),
    counter: 0,
  });
}

function current(): Live | null {
  return live.isClaimed() ? live.get() : null;
}

/** Is the calling code inside a task that keeps a journal? */
export function journalActive(): boolean {
  return current() !== null;
}

/** `child` is `parent` or inside it. */
function inside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** Count a folder's files and bytes, stopping once over the limits. */
function measure(dir: string): { files: number; bytes: number; over: boolean } {
  let files = 0;
  let bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let names: string[];
    try { names = readdirSync(d); } catch { continue; }
    for (const name of names) {
      const p = join(d, name);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory()) stack.push(p);
      else { files++; bytes += st.size; }
      if (files > MAX_DIR_FILES || bytes > MAX_DIR_BYTES) return { files, bytes, over: true };
    }
  }
  return { files, bytes, over: false };
}

/**
 * Record what `path` looks like now, before the task changes it. Only the
 * first record of a path counts (that is its state before the task), and a
 * path inside a folder already recorded is covered by that folder.
 */
export function recordBeforeChange(path: string): void {
  const j = current();
  if (!j) return;
  const p = resolve(path);
  if (p === resolve(j.dir) || inside(p, undoRoot())) return;
  if (j.manifest.paths.some((e) => inside(p, e.path) && (e.kind === 'dir' || e.kind === 'missing' || e.path === p))) return;
  let st;
  try { st = lstatSync(p); } catch {
    j.manifest.paths.push({ path: p, kind: 'missing' });
    return;
  }
  try {
    if (st.isSymbolicLink()) {
      j.manifest.paths.push({ path: p, kind: 'link', target: readlinkSync(p) });
    } else if (st.isFile()) {
      if (st.size > MAX_FILE_BYTES) {
        j.manifest.paths.push({ path: p, kind: 'file', tooBig: true });
        return;
      }
      const snapshot = join('files', String(j.counter++));
      mkdirSync(join(j.dir, 'files'), { recursive: true });
      copyFileSync(p, join(j.dir, snapshot));
      j.manifest.paths.push({ path: p, kind: 'file', snapshot, mode: st.mode & 0o7777 });
    } else if (st.isDirectory()) {
      if (measure(p).over) {
        j.manifest.paths.push({ path: p, kind: 'dir', tooBig: true });
        return;
      }
      const snapshot = join('files', String(j.counter++));
      mkdirSync(join(j.dir, 'files'), { recursive: true });
      cpSync(p, join(j.dir, snapshot), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
      j.manifest.paths.push({ path: p, kind: 'dir', snapshot });
    }
  } catch (err) {
    logger.debug({ err, path: p }, 'Undo: could not record a path');
    noteUndoable(`couldn't keep a copy of ${p} before it changed`);
  }
}

/** Before creating `path` (and any missing folders above it): record the topmost part that doesn't exist yet. */
export function recordCreation(path: string): void {
  if (!current()) return;
  let p = resolve(path);
  while (!existsSync(dirname(p)) && dirname(p) !== p) p = dirname(p);
  recordBeforeChange(p);
}

/** Something the task did that Undo can't reverse (shown with the undo). */
export function noteUndoable(note: string): void {
  const j = current();
  if (!j) return;
  const text = note.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text || j.manifest.notes.includes(text) || j.manifest.notes.length >= MAX_NOTES) return;
  j.manifest.notes.push(text);
}

function git(repo: string, args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** Before a commit: remember the repository's HEAD the first time this task commits there. */
export function recordGitHead(cwd: string): void {
  const j = current();
  if (!j) return;
  let repo: string;
  try { repo = git(cwd, ['rev-parse', '--show-toplevel']); } catch { return; }
  if (j.manifest.git.some((g) => g.repo === repo)) return;
  let head = '';
  try { head = git(repo, ['rev-parse', 'HEAD']); } catch { /* no commits yet */ }
  j.manifest.git.push({ repo, headBefore: head });
}

/** What a path looks like: compared at undo time to spot later changes. */
export function fingerprint(path: string): string {
  let st;
  try { st = lstatSync(path); } catch { return 'missing'; }
  if (st.isSymbolicLink()) {
    try { return `link:${readlinkSync(path)}`; } catch { return 'link:?'; }
  }
  if (st.isFile()) {
    if (st.size > MAX_FILE_BYTES) return `file:${st.size}:${st.mtimeMs}`;
    try { return `file:${createHash('sha256').update(readFileSync(path)).digest('hex')}`; } catch { return 'file:?'; }
  }
  if (st.isDirectory()) {
    const h = createHash('sha256');
    let count = 0;
    const walk = (dir: string, rel: string): boolean => {
      let names: string[];
      try { names = readdirSync(dir).sort(); } catch { return true; }
      for (const name of names) {
        if (++count > MAX_DIR_FILES * 2) return false;
        const child = join(dir, name);
        const childRel = rel ? `${rel}/${name}` : name;
        let cst;
        try { cst = lstatSync(child); } catch { continue; }
        if (cst.isDirectory()) {
          h.update(`d:${childRel}\n`);
          if (!walk(child, childRel)) return false;
        } else {
          // Size and modification time: cheap, and any later edit changes them.
          h.update(cst.isSymbolicLink() ? `${childRel}=link\n` : `${childRel}=${cst.size}:${cst.mtimeMs}\n`);
        }
      }
      return true;
    };
    return walk(path, '') ? `dir:${h.digest('hex')}` : `dir:big:${count}`;
  }
  return 'other';
}

/** Total bytes in a folder (pruning). */
function size(dir: string): number {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let names: string[];
    try { names = readdirSync(d); } catch { continue; }
    for (const name of names) {
      const p = join(d, name);
      try {
        const st = lstatSync(p);
        if (st.isDirectory()) stack.push(p);
        else total += st.size;
      } catch { /* gone */ }
    }
  }
  return total;
}

/** Drop journals older than two weeks, then the oldest until the total fits. */
export function pruneJournals(now = Date.now()): void {
  const root = undoRoot();
  if (!existsSync(root)) return;
  const tasks = listTasks();
  for (const t of tasks) {
    if (now - t.startedAt > KEEP_MS) rmSync(join(root, t.id), { recursive: true, force: true });
  }
  const kept = listTasks().sort((a, b) => a.startedAt - b.startedAt);
  let total = kept.reduce((n, t) => n + size(join(root, t.id)), 0);
  for (const t of kept) {
    if (total <= MAX_TOTAL_BYTES) break;
    const bytes = size(join(root, t.id));
    rmSync(join(root, t.id), { recursive: true, force: true });
    total -= bytes;
  }
}

/**
 * End the calling turn's journal: fingerprint every recorded path and save it,
 * or drop it when the task changed nothing. Returns the saved manifest.
 */
export function finishTaskJournal(now = Date.now()): TaskManifest | null {
  const j = current();
  if (!j) return null;
  live.set(null);
  const m = j.manifest;
  // A path that was missing before and is missing now was never really changed.
  for (const e of m.paths) e.after = fingerprint(e.path);
  m.paths = m.paths.filter((e) => !(e.kind === 'missing' && e.after === 'missing'));
  for (const g of m.git) {
    try { g.headAfter = git(g.repo, ['rev-parse', 'HEAD']); } catch { g.headAfter = ''; }
  }
  m.git = m.git.filter((g) => g.headAfter && g.headAfter !== g.headBefore);
  if (!m.paths.length && !m.git.length) {
    rmSync(j.dir, { recursive: true, force: true });
    return null;
  }
  m.finishedAt = now;
  try {
    mkdirSync(j.dir, { recursive: true });
    writeFileSync(join(j.dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
    pruneJournals(now);
  } catch (err) {
    logger.warn({ err }, 'Undo: could not save the task journal');
    return null;
  }
  return m;
}

const ID_RE = /^[a-z0-9]+-[a-f0-9]{6}$/;

export function loadTask(id: string): TaskManifest | null {
  if (!ID_RE.test(id)) return null;
  try {
    return JSON.parse(readFileSync(join(undoRoot(), id, 'manifest.json'), 'utf8')) as TaskManifest;
  } catch {
    return null;
  }
}

export function saveTask(m: TaskManifest): void {
  writeFileSync(join(undoRoot(), m.id, 'manifest.json'), JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
}

/** Saved tasks, newest first. */
export function listTasks(filter?: { channelType?: string; channelId?: string }): TaskManifest[] {
  const root = undoRoot();
  let names: string[];
  try { names = readdirSync(root); } catch { return []; }
  const out: TaskManifest[] = [];
  for (const name of names) {
    const m = loadTask(name);
    if (!m) continue;
    if (filter?.channelType && m.channelType !== filter.channelType) continue;
    if (filter?.channelId && m.channelId !== filter.channelId) continue;
    out.push(m);
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

/** "3 files changed, 1 created" — one line for a task. */
export function describeTask(m: TaskManifest): string {
  const created = m.paths.filter((e) => e.kind === 'missing').length;
  const changed = m.paths.length - created;
  const commits = m.git.length;
  const parts = [
    changed ? `${changed} ${changed === 1 ? 'file' : 'files'} changed` : '',
    created ? `${created} created` : '',
    commits ? `${commits === 1 ? 'a commit' : `commits in ${commits} repositories`}` : '',
  ].filter(Boolean);
  return parts.join(', ') || 'no changes';
}
