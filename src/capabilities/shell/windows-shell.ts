/**
 * The shell Mercury runs commands in on Windows.
 *
 * Models write POSIX shell: pipes, quotes, `&&`, `ls`, `grep`, `$VAR`. In
 * cmd.exe half of that fails (single quotes don't quote, no `ls` or `grep`),
 * so the model retried and asked again, and Windows felt slow next to macOS.
 * Mercury's own permission checks also read commands the POSIX way, so under
 * cmd.exe what was approved and what ran could differ. With Git for Windows
 * installed, its bash runs the command instead: the same shell semantics as
 * on macOS and Linux. Without it, cmd.exe as before, and the model is told.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export type WindowsShell = { kind: 'bash'; path: string } | { kind: 'cmd' };

/** Where Git for Windows puts bash.exe: machine-wide (both Program Files) or per user. */
export function gitBashCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].filter((d): d is string => Boolean(d));
  if (roots.length === 0) roots.push('C:\\Program Files');
  const out = roots.map((root) => join(root, 'Git', 'bin', 'bash.exe'));
  if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'));
  return [...new Set(out)];
}

let cached: WindowsShell | undefined;

/** The shell for approved commands on Windows; looked up once per process. */
export function windowsShell(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): WindowsShell {
  if (cached && env === process.env && exists === existsSync) return cached;
  const bash = gitBashCandidates(env).find((p) => exists(p));
  const found: WindowsShell = bash ? { kind: 'bash', path: bash } : { kind: 'cmd' };
  if (env === process.env && exists === existsSync) cached = found;
  return found;
}

/** The `shell` option for spawn: Git Bash's path on Windows when present, the platform default otherwise. */
export function commandShell(platform: NodeJS.Platform = process.platform): string | true {
  if (platform !== 'win32') return true;
  const shell = windowsShell();
  return shell.kind === 'bash' ? shell.path : true;
}

/** One line for the model about the shell its commands run in; '' off Windows. */
export function shellNote(platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return '';
  return windowsShell().kind === 'bash'
    ? 'On this Windows machine commands run in Git Bash: use POSIX shell syntax (ls, grep, cat, pipes, quotes) as on macOS or Linux. Windows paths work as C:/Users/... or /c/Users/....'
    : 'On this Windows machine commands run in cmd.exe, not bash: use Windows commands (dir, type, findstr, where), double quotes only, and `powershell -NoProfile -Command "..."` for anything cmd.exe cannot do. Installing Git for Windows makes commands run in Git Bash instead.';
}

/** Tests only. */
export function resetWindowsShellCacheForTest(): void {
  cached = undefined;
}
