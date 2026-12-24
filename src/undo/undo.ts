/**
 * Rewind one task (ADR-054).
 *
 * 1. Local commits the task made go back with `git reset --mixed` to the HEAD
 *    before it, only while HEAD is still the task's last commit and none of
 *    them reached a remote.
 * 2. Paths the task changed or deleted are put back (shallowest first), then
 *    paths it created are removed (deepest first).
 * 3. A path that changed again after the task is left alone and named: Undo
 *    never overwrites later work.
 * Before anything changes, the current state is copied to the task's
 * undone/ folder, so the undo can itself be reversed by hand.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { cloneFile, cloneTree, fingerprint, loadTask, saveTask, undoRoot, type PathEntry, type TaskManifest } from './journal.js';

export interface UndoReport {
  task: TaskManifest;
  restored: string[];
  removed: string[];
  /** Left as they are, with why. */
  skipped: Array<{ path: string; why: string }>;
  /** What happened to the task's commits. */
  git: string[];
  /** What the task did that Undo can't reverse. */
  notes: string[];
}

export type UndoPlan = Omit<UndoReport, 'restored' | 'removed'> & { restore: string[]; remove: string[] };

function git(repo: string, args: string[]): string {
  return execFileSync('git', args, { windowsHide: true, cwd: repo, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

const depth = (p: string) => p.split(/[\\/]/).length;

/** Why a recorded path can't be put back, or null when it can. */
function blocker(e: PathEntry): string | null {
  if (e.tooBig) return e.notKept ?? 'too large to have kept a copy';
  if (e.after === undefined) return null;
  const now = fingerprint(e.path);
  if (now === e.after) return null;
  return now === 'file:?' ? "couldn't read it: it may be open in another program" : 'changed again after the task';
}

/** Why a task's commits can't be taken back, or null. */
function gitBlocker(repo: string, headBefore: string, headAfter: string): string | null {
  if (!headBefore) return 'the task made the first commit of this repository';
  let head: string;
  try { head = git(repo, ['rev-parse', 'HEAD']); } catch { return 'the repository is no longer there'; }
  if (head !== headAfter) return 'the repository moved on after the task';
  try {
    const commits = git(repo, ['rev-list', `${headBefore}..${headAfter}`]).split('\n').filter(Boolean);
    for (const c of commits) {
      if (git(repo, ['branch', '-r', '--contains', c])) return 'already pushed';
    }
  } catch {
    return "couldn't check whether the commits were pushed";
  }
  return null;
}

/** What undoing this task would do, without doing it. */
export function planUndo(id: string): UndoPlan | { error: string } {
  const task = loadTask(id);
  if (!task) return { error: 'No such task to undo.' };
  if (task.undoneAt && task.undoResult !== 'nothing') return { error: 'This task was already undone.' };
  if (!task.finishedAt) return { error: 'This task is still running. Undo it once it has finished.' };
  const skipped: UndoReport['skipped'] = [];
  const restore: string[] = [];
  const remove: string[] = [];
  for (const e of task.paths) {
    const why = blocker(e);
    if (why) skipped.push({ path: e.path, why });
    else if (e.kind === 'missing') remove.push(e.path);
    else restore.push(e.path);
  }
  const gitLines: string[] = [];
  for (const g of task.git) {
    const why = gitBlocker(g.repo, g.headBefore, g.headAfter ?? '');
    gitLines.push(why ? `commits in ${g.repo} stay: ${why}` : `commits in ${g.repo} will be taken back (your changes stay as files)`);
  }
  return { task, restore, remove, skipped, git: gitLines, notes: task.notes };
}

/** Copy what is at `path` now into the task's undone/ folder. */
function keepCurrent(taskDir: string, path: string, n: number): void {
  let st;
  try { st = lstatSync(path); } catch { return; }
  const dest = join(taskDir, 'undone', String(n));
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  if (st.isDirectory()) cloneTree(path, dest);
  else if (st.isFile()) cloneFile(path, dest);
}

/**
 * Put one path back. The kept version is first rebuilt next to the path
 * under a temporary name, and only then swapped in: when the copy fails
 * (disk full, the kept copy unreadable or gone), what is there now is left
 * as it was. Removing first and copying second lost the file on any failure.
 */
function putBack(taskDir: string, e: PathEntry): void {
  mkdirSync(dirname(e.path), { recursive: true });
  const tmp = join(dirname(e.path), `.${basename(e.path)}.mercury-undo-${randomBytes(4).toString('hex')}`);
  try {
    if (e.kind === 'link') {
      symlinkSync(e.target!, tmp);
    } else if (e.kind === 'file') {
      cloneFile(join(taskDir, e.snapshot!), tmp);
      if (e.mode !== undefined) chmodSync(tmp, e.mode);
    } else if (e.kind === 'dir') {
      cloneTree(join(taskDir, e.snapshot!), tmp);
    } else {
      return;
    }
    // A file or link is replaced atomically by rename; a folder (or a path
    // whose type changed) has to go first, and the ready copy moves in at once.
    let current: ReturnType<typeof lstatSync> | null = null;
    try { current = lstatSync(e.path); } catch { /* nothing there now */ }
    if (current && (current.isDirectory() || e.kind === 'dir')) rmSync(e.path, { recursive: true, force: true });
    renameSync(tmp, e.path);
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

/** Undo a task. Never throws for one path: a failure is listed and the rest goes ahead. */
export function undoTask(id: string, now = Date.now()): UndoReport | { error: string } {
  const plan = planUndo(id);
  if ('error' in plan) return plan;
  const { task } = plan;
  const taskDir = join(undoRoot(), task.id);
  const report: UndoReport = { task, restored: [], removed: [], skipped: [...plan.skipped], git: [], notes: task.notes };

  for (const g of task.git) {
    const why = gitBlocker(g.repo, g.headBefore, g.headAfter ?? '');
    if (why) { report.git.push(`commits in ${g.repo} stay: ${why}`); continue; }
    try {
      git(g.repo, ['reset', '--mixed', '--quiet', g.headBefore]);
      report.git.push(`took back the commits in ${g.repo}`);
    } catch (err) {
      report.git.push(`couldn't take back the commits in ${g.repo}: ${(err as Error).message.split('\n')[0]}`);
    }
  }

  const skippedPaths = new Set(plan.skipped.map((s) => s.path));
  const entries = task.paths.filter((e) => !skippedPaths.has(e.path));
  let n = keptCount(taskDir);
  for (const e of entries) {
    try { keepCurrent(taskDir, e.path, n++); } catch { /* best effort */ }
  }
  const restore = entries.filter((e) => e.kind !== 'missing').sort((a, b) => depth(a.path) - depth(b.path));
  const remove = entries.filter((e) => e.kind === 'missing').sort((a, b) => depth(b.path) - depth(a.path));
  for (const e of restore) {
    try { putBack(taskDir, e); report.restored.push(e.path); } catch (err) { report.skipped.push({ path: e.path, why: `couldn't put it back (${(err as Error).message})` }); }
  }
  for (const e of remove) {
    try { rmSync(e.path, { recursive: true, force: true }); report.removed.push(e.path); } catch (err) { report.skipped.push({ path: e.path, why: `couldn't remove it (${(err as Error).message})` }); }
  }

  task.undoneAt = now;
  task.undoResult = undidNothing(report) ? 'nothing' : report.skipped.length || report.git.some((g) => !g.startsWith('took back')) ? 'partial' : 'all';
  try { saveTask(task); } catch { /* the files are back either way */ }
  return report;
}

function keptCount(taskDir: string): number {
  try { return readdirSync(join(taskDir, 'undone')).length; } catch { return 0; }
}

function undidNothing(r: UndoReport): boolean {
  return !r.restored.length && !r.removed.length && !r.git.some((g) => g.startsWith('took back'));
}

/** The owner-facing summary of an undo. */
export function describeUndo(r: UndoReport): string {
  const lines = [`Undid "${r.task.title.slice(0, 80)}".`];
  if (r.restored.length) lines.push(`Put back: ${list(r.restored)}`);
  if (r.removed.length) lines.push(`Removed what it created: ${list(r.removed)}`);
  for (const g of r.git) lines.push(visible(g.charAt(0).toUpperCase() + g.slice(1)) + '.');
  for (const s of r.skipped) lines.push(`Left as is: ${visible(s.path)} (${visible(s.why)})`);
  if (r.notes.length) lines.push(`Can't be undone: ${r.notes.map(visible).join('; ')}`);
  if (undidNothing(r)) lines[0] = `Nothing could be undone for "${r.task.title.slice(0, 80)}".`;
  return lines.join('\n');
}

/** What an undo would do, for the confirmation. */
export function describePlan(p: UndoPlan): string {
  const lines = [`Undo "${p.task.title.slice(0, 80)}"?`];
  if (p.restore.length) lines.push(`Put back: ${list(p.restore)}`);
  if (p.remove.length) lines.push(`Remove what it created: ${list(p.remove)}`);
  for (const g of p.git) lines.push(visible(g.charAt(0).toUpperCase() + g.slice(1)) + '.');
  for (const s of p.skipped) lines.push(`Left as is: ${visible(s.path)} (${visible(s.why)})`);
  if (p.notes.length) lines.push(`Can't be undone: ${p.notes.map(visible).join('; ')}`);
  return lines.join('\n');
}

/** "readme.txt, a.pdf (in ~/code/app)": short names, the folder once when they share one. */
function list(paths: string[]): string {
  const home = homedir();
  const tidy = (p: string) => (p === home || p.startsWith(home + sep) ? `~${p.slice(home.length)}` : p);
  const folders = new Set(paths.map((p) => dirname(p)));
  const names = (folders.size === 1 ? paths.map((p) => basename(p)) : paths.map(tidy)).map(visible);
  const shown = names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');
  return folders.size === 1 ? `${shown} (in ${visible(tidy([...folders][0]))})` : shown;
}

function visible(text: string): string {
  return text.replace(/\p{Cc}/gu, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}
