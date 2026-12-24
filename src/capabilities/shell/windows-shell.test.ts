import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { commandShell, shellNote } from './windows-shell.js';
import { pinnedSearchDirs } from './argv-lane.js';

const env = {
  ProgramFiles: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\Jane\\AppData\\Local',
  SystemRoot: 'C:\\Windows',
} as NodeJS.ProcessEnv;

describe('the shell Mercury runs commands in on Windows', () => {
  it('keeps the platform shell (cmd.exe on Windows), so .cmd programs like gws are found', () => {
    expect(commandShell()).toBe(true);
  });

  it('tells the model it is in cmd.exe on Windows, and nothing extra elsewhere', () => {
    expect(shellNote('win32')).toMatch(/cmd\.exe, not bash/);
    expect(shellNote('darwin')).toBe('');
    expect(shellNote('linux')).toBe('');
  });

  it('finds the read-only tools in Git for Windows before System32 (ls, cat, grep run without asking)', () => {
    const dirs = pinnedSearchDirs('win32', env);
    expect(dirs[0]).toBe(join('C:\\Program Files', 'Git', 'usr', 'bin'));
    expect(dirs).toContain(join('C:\\Windows', 'System32'));
    expect(dirs).toContain(join('C:\\Program Files', 'Git', 'cmd'));
    // Only admin-writable folders for the no-approval lane, never a per-user install.
    expect(dirs.some((d) => d.includes('AppData'))).toBe(false);
  });
});
