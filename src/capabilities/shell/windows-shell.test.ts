import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { gitBashCandidates, windowsShell, commandShell, shellNote } from './windows-shell.js';
import { pinnedSearchDirs } from './argv-lane.js';

const env = {
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  LOCALAPPDATA: 'C:\\Users\\Jane\\AppData\\Local',
  SystemRoot: 'C:\\Windows',
} as NodeJS.ProcessEnv;

describe('the shell Mercury runs commands in on Windows', () => {
  it('looks for Git Bash machine-wide first, then the per-user install', () => {
    expect(gitBashCandidates(env)).toEqual([
      join('C:\\Program Files', 'Git', 'bin', 'bash.exe'),
      join('C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
      join('C:\\Users\\Jane\\AppData\\Local', 'Programs', 'Git', 'bin', 'bash.exe'),
    ]);
  });

  it('uses Git Bash when it is installed', () => {
    const perUser = join('C:\\Users\\Jane\\AppData\\Local', 'Programs', 'Git', 'bin', 'bash.exe');
    expect(windowsShell(env, (p) => p === perUser)).toEqual({ kind: 'bash', path: perUser });
  });

  it('falls back to cmd.exe without Git for Windows', () => {
    expect(windowsShell(env, () => false)).toEqual({ kind: 'cmd' });
  });

  it('leaves macOS and Linux on their own shell, with nothing extra told to the model', () => {
    expect(commandShell('darwin')).toBe(true);
    expect(commandShell('linux')).toBe(true);
    expect(shellNote('darwin')).toBe('');
  });

  it('finds the read-only tools in Git for Windows before System32 (ls, cat, grep run without asking)', () => {
    const dirs = pinnedSearchDirs('win32', env);
    expect(dirs[0]).toBe(join('C:\\Program Files', 'Git', 'usr', 'bin'));
    expect(dirs).toContain(join('C:\\Windows', 'System32'));
    expect(dirs).toContain(join('C:\\Program Files', 'Git', 'cmd'));
    // Only admin-writable folders: never the per-user install for the no-approval lane.
    expect(dirs.some((d) => d.includes('AppData'))).toBe(false);
  });
});
