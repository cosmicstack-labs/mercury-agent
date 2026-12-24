/**
 * Undo (ADR-054): each task keeps a journal of what it changes, written
 * before the change happens, so the owner can rewind the whole task.
 *
 * A task is one turn of a chat. The turn claims its own journal
 * (`beginTaskJournal`, ADR-037 turn scope); the file tools, run_command and
 * git_commit record into it; `finishTaskJournal` fingerprints what each
 * recorded path looks like afterwards and marks the journal finished, or drops
 * it when the task changed nothing. Outside a claimed turn every record call
 * is a no-op, so bots and background work are untouched.
 *
 * Robustness:
 * - Crash-safe: the manifest is written as each change is recorded, not at
 *   the end. A task cut short by a crash or restart is finished on the next
 *   start (`recoverJournals`), so it can still be undone; copies left without
 *   any manifest are removed.
 * - Private: ~/.mercury/undo and every task folder are 0700, manifests 0600,
 *   so copies of the owner's files are never readable by other accounts.
 * - Bounded: copies are clones where the file system can (APFS, btrfs, XFS:
 *   no extra space until the original changes). Each task may copy at most
 *   TASK_BUDGET (or a tenth of the free space), all tasks together at most
 *   MAX_TOTAL_BYTES (or a tenth of the free space), and below LOW_SPACE free
 *   nothing is copied at all. Whatever wasn't kept is listed, never silently
 *   left out.
 *
 * On disk: ~/.mercury/undo/<task id>/manifest.json, snapshots under files/
 * and, once undone, the state Undo replaced under undone/.
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync,
  rmSync, statfsSync, statSync, symlinkSync, writeFileSync,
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
/** What one task may copy at most (also never more than a tenth of the free space). */
export const TASK_BUDGET = 500 * 1024 * 1024;
/** Below this much free space nothing is copied: Undo must never be what fills the disk. */
export const LOW_SPACE = 2 * 1024 * 1024 * 1024;
const MAX_NOTES = 30;
/** Folders left without a manifest this long are a crash's leftovers. */
const ORPHAN_MS = 60 * 60 * 1000;
const MAINTENANCE_EVERY_MS = 60 * 60 * 1000;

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
  /** No copy was kept, so it can't be put back: listed, never restored. */
  tooBig?: boolean;
  /** Why no copy was kept ("too large", "low disk space", …). */
  notKept?: string;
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
  /** Set when the task ended (or was recovered after a crash). Unset while it runs. */
  finishedAt?: number;
  /** The process that ran it: a manifest still unfinished whose process is gone was cut short. */
  pid?: number;
  /** It was cut short (crash, restart) and finished by recoverJournals. */
  interrupted?: boolean;
  paths: PathEntry[];
  git: GitEntry[];
  /** What the task did that Undo can't reverse: sent messages, pushes, commands it couldn't read. */
  notes: string[];
  undoneAt?: number;
  undoResult?: 'all' | 'partial' | 'nothing';
}

interface Live {
  manifest: TaskManifest;
  dir: string;
  counter: number;
  /** Bytes copied so far, and what this task may copy (0: nothing, low disk space). */
  copied: number;
  budget: number;
}

const live = new ScopedValue<Live | null>(null);

export function undoRoot(): string {
  return join(getMercuryHome(), 'undo');
}

function newId(now: number): string {
  return `${now.toString(36)}-${randomBytes(3).toString('hex')}`;
}

/** Free bytes on the disk that holds Mercury's home, or Infinity when it can't be read. */
export function freeSpace(): number {
  try {
    const s = statfsSync(existsSync(undoRoot()) ? undoRoot() : getMercuryHome());
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** All journals together may use this much: the cap, or a tenth of the free space. */
export function totalBudget(free = freeSpace()): number {
  return Math.min(MAX_TOTAL_BYTES, free / 10);
}

function taskBudget(free: number): number {
  return free < LOW_SPACE ? 0 : Math.min(TASK_BUDGET, free / 10);
}

/** A private folder: only the owner's account can read or enter it. */
function privateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* best effort */ }
}

let lastMaintenance = 0;

/** Start the calling turn's journal (no-op outside a turn scope). */
export function beginTaskJournal(task: { title: string; channelType: string; channelId: string }, now = Date.now(), opts: { free?: number; budget?: number } = {}): void {
  if (now - lastMaintenance > MAINTENANCE_EVERY_MS) {
    lastMaintenance = now;
    try { recoverJournals(now); pruneJournals(now); } catch (err) { logger.debug({ err }, 'Undo: maintenance failed'); }
  }
  const id = newId(now);
  live.claim({
    manifest: {
      id, title: task.title.replace(/\s+/g, ' ').trim().slice(0, 200), channelType: task.channelType, channelId: task.channelId,
      startedAt: now, pid: process.pid, paths: [], git: [], notes: [],
    },
    dir: join(undoRoot(), id),
    counter: 0,
    copied: 0,
    budget: opts.budget ?? taskBudget(opts.free ?? freeSpace()),
  });
}

function current(): Live | null {
  return live.isClaimed() ? live.get() : null;
}

/** Is the calling code inside a task that keeps a journal? */
export function journalActive(): boolean {
  return current() !== null;
}

/** Write the manifest now (atomically), so a crash keeps what was recorded so far. */
function persist(j: Live): void {
  try {
    privateDir(undoRoot());
    privateDir(j.dir);
    writeManifest(j.dir, j.manifest);
  } catch (err) {
    logger.debug({ err }, 'Undo: could not save the journal');
  }
}

function writeManifest(dir: string, m: TaskManifest): void {
  const tmp = join(dir, `manifest.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, join(dir, 'manifest.json'));
}

/** `child` is `parent` or inside it. */
function inside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** Count a folder's files and bytes, stopping once over the limits. */
function measure(dir: string, maxBytes: number): { files: number; bytes: number; over: boolean } {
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
      if (files > MAX_DIR_FILES || bytes > maxBytes) return { files, bytes, over: true };
    }
  }
  return { files, bytes, over: false };
}

/**
 * From this size up, a macOS copy goes through `cp -c` (clonefile(2)): starting
 * the process costs about 1.5 ms, which a byte copy of a smaller file beats.
 */
export const CLONE_MIN_BYTES = 1024 * 1024;

/**
 * Copy a file as a clone where the file system can (no extra space until either
 * side changes, and constant time whatever the size).
 *
 * Node's COPYFILE_FICLONE clones on Linux (btrfs, XFS) but not on macOS: libuv
 * has no clonefile path there, COPYFILE_FICLONE_FORCE fails with ENOSYS, and
 * the plain flag quietly copies every byte. On APFS that made a 32 MB snapshot
 * a 195 ms full copy instead of a 3 ms clone. So on macOS, files from
 * CLONE_MIN_BYTES up are cloned with /bin/cp -c, falling back to a copy.
 */
export function cloneFile(src: string, dest: string, size?: number): void {
  if (process.platform === 'darwin') {
    let bytes = size;
    if (bytes === undefined) { try { bytes = statSync(src).size; } catch { bytes = 0; } }
    if (bytes >= CLONE_MIN_BYTES) {
      try {
        execFileSync('/bin/cp', ['-c', src, dest], { stdio: 'ignore', timeout: 30_000 });
        return;
      } catch { /* another volume, or no clone support: copy below */ }
    }
  }
  copyFileSync(src, dest, constants.COPYFILE_FICLONE);
}

/** Copy a folder: files as clones, symlinks as they are, folders recreated. */
export function cloneTree(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src)) {
    const from = join(src, name);
    const to = join(dest, name);
    const st = lstatSync(from);
    if (st.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else if (st.isDirectory()) cloneTree(from, to);
    else if (st.isFile()) { cloneFile(from, to, st.size); chmodSync(to, st.mode & 0o7777); }
  }
}

/** Record a path whose copy wasn't kept, and say why with the undo. */
function notKept(j: Live, entry: PathEntry, why: string): void {
  j.manifest.paths.push({ ...entry, tooBig: true, notKept: why });
  noteUndoableIn(j, `${entry.path} wasn't kept (${why}), so it can't be put back`);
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
    persist(j);
    return;
  }
  const room = j.budget - j.copied;
  try {
    if (st.isSymbolicLink()) {
      j.manifest.paths.push({ path: p, kind: 'link', target: readlinkSync(p) });
    } else if (st.isFile()) {
      if (st.size > MAX_FILE_BYTES) notKept(j, { path: p, kind: 'file' }, 'too large to keep a copy');
      else if (j.budget === 0) notKept(j, { path: p, kind: 'file' }, 'low disk space');
      else if (st.size > room) notKept(j, { path: p, kind: 'file' }, "this task's copies reached their limit");
      else {
        const snapshot = join('files', String(j.counter++));
        privateDir(undoRoot());
        privateDir(join(j.dir, 'files'));
        cloneFile(p, join(j.dir, snapshot), st.size);
        j.copied += st.size;
        j.manifest.paths.push({ path: p, kind: 'file', snapshot, mode: st.mode & 0o7777 });
      }
    } else if (st.isDirectory()) {
      const size = measure(p, Math.min(MAX_DIR_BYTES, Math.max(room, 0)));
      if (j.budget === 0) notKept(j, { path: p, kind: 'dir' }, 'low disk space');
      else if (size.over) notKept(j, { path: p, kind: 'dir' }, size.files > MAX_DIR_FILES || size.bytes > MAX_DIR_BYTES ? 'too large to keep a copy' : "this task's copies reached their limit");
      else {
        const snapshot = join('files', String(j.counter++));
        privateDir(undoRoot());
        privateDir(join(j.dir, 'files'));
        cloneTree(p, join(j.dir, snapshot));
        j.copied += size.bytes;
        j.manifest.paths.push({ path: p, kind: 'dir', snapshot });
      }
    }
  } catch (err) {
    logger.debug({ err, path: p }, 'Undo: could not record a path');
    noteUndoableIn(j, `couldn't keep a copy of ${p} before it changed`);
  }
  persist(j);
}

/** Before creating `path` (and any missing folders above it): record the topmost part that doesn't exist yet. */
export function recordCreation(path: string): void {
  if (!current()) return;
  let p = resolve(path);
  while (!existsSync(dirname(p)) && dirname(p) !== p) p = dirname(p);
  recordBeforeChange(p);
}

function noteUndoableIn(j: Live, note: string): void {
  const text = note.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text || j.manifest.notes.includes(text) || j.manifest.notes.length >= MAX_NOTES) return;
  j.manifest.notes.push(text);
}

/** Something the task did that Undo can't reverse (shown with the undo). */
export function noteUndoable(note: string): void {
  const j = current();
  if (!j) return;
  noteUndoableIn(j, note);
  // Notes alone never make a task worth undoing; they ride along once a change is recorded.
  if (j.manifest.paths.length || j.manifest.git.length) persist(j);
}

function git(repo: string, args: string[]): string {
  return execFileSync('git', args, { windowsHide: true, cwd: repo, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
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
  persist(j);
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

/** Fingerprint what the task touched, and keep it only when it changed something. */
function seal(m: TaskManifest, now: number): boolean {
  // A path that was missing before and is missing now was never really changed.
  for (const e of m.paths) e.after = fingerprint(e.path);
  m.paths = m.paths.filter((e) => !(e.kind === 'missing' && e.after === 'missing'));
  for (const g of m.git) {
    try { g.headAfter = git(g.repo, ['rev-parse', 'HEAD']); } catch { g.headAfter = ''; }
  }
  m.git = m.git.filter((g) => g.headAfter && g.headAfter !== g.headBefore);
  m.finishedAt = now;
  return m.paths.length > 0 || m.git.length > 0;
}

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

/**
 * Finish journals cut short by a crash or restart (their process is gone), so
 * those tasks can still be undone; remove folders a crash left without any
 * manifest. Returns how many tasks were recovered.
 */
export function recoverJournals(now = Date.now()): number {
  const root = undoRoot();
  let names: string[];
  try { names = readdirSync(root); } catch { return 0; }
  let recovered = 0;
  for (const name of names) {
    const dir = join(root, name);
    const m = readManifest(dir);
    if (!m) {
      // A crash between the first copy and the first manifest write.
      try { if (now - statSync(dir).mtimeMs > ORPHAN_MS) rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ }
      continue;
    }
    if (m.finishedAt || alive(m.pid)) continue;
    m.interrupted = true;
    if (seal(m, now)) {
      try { writeManifest(dir, m); recovered++; } catch { /* next time */ }
    } else {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return recovered;
}

/** Drop journals older than two weeks, then the oldest until the total fits the budget. */
export function pruneJournals(now = Date.now(), budget = totalBudget()): void {
  const root = undoRoot();
  if (!existsSync(root)) return;
  try { chmodSync(root, 0o700); } catch { /* best effort */ }
  for (const t of listTasks()) {
    if (now - t.startedAt > KEEP_MS) rmSync(join(root, t.id), { recursive: true, force: true });
  }
  const kept = listTasks().sort((a, b) => a.startedAt - b.startedAt);
  const sizes = new Map(kept.map((t) => [t.id, size(join(root, t.id))]));
  let total = [...sizes.values()].reduce((n, b) => n + b, 0);
  for (const t of kept) {
    if (total <= budget) break;
    rmSync(join(root, t.id), { recursive: true, force: true });
    total -= sizes.get(t.id) ?? 0;
  }
}

/**
 * End the calling turn's journal: fingerprint every recorded path and mark it
 * finished, or drop it when the task changed nothing. Returns the manifest.
 */
export function finishTaskJournal(now = Date.now()): TaskManifest | null {
  const j = current();
  if (!j) return null;
  live.set(null);
  if (!seal(j.manifest, now)) {
    rmSync(j.dir, { recursive: true, force: true });
    return null;
  }
  try {
    privateDir(undoRoot());
    privateDir(j.dir);
    writeManifest(j.dir, j.manifest);
    pruneJournals(now);
  } catch (err) {
    logger.warn({ err }, 'Undo: could not save the task journal');
    return null;
  }
  return j.manifest;
}

const ID_RE = /^[a-z0-9]+-[a-f0-9]{6}$/;

function readManifest(dir: string): TaskManifest | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as TaskManifest;
  } catch {
    return null;
  }
}

export function loadTask(id: string): TaskManifest | null {
  if (!ID_RE.test(id)) return null;
  return readManifest(join(undoRoot(), id));
}

export function saveTask(m: TaskManifest): void {
  writeManifest(join(undoRoot(), m.id), m);
}

/** Finished tasks (a running one can't be undone yet), newest first. */
export function listTasks(filter?: { channelType?: string; channelId?: string }): TaskManifest[] {
  const root = undoRoot();
  let names: string[];
  try { names = readdirSync(root); } catch { return []; }
  const out: TaskManifest[] = [];
  for (const name of names) {
    const m = loadTask(name);
    if (!m || !m.finishedAt) continue;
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

export function undoneLabel(m: TaskManifest): string {
  return m.undoResult === 'nothing' ? 'nothing could be undone' : m.undoResult === 'partial' ? 'partly undone' : 'undone';
}
