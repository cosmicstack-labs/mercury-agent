/**
 * The shell Mercury runs commands in on Windows, and what the model is told.
 *
 * Commands run in cmd.exe, as Node does by default. Running them in Git Bash
 * instead was tried (#379) and taken back before release: bash doesn't use
 * PATHEXT, so a bare `gws` or any other `.cmd` program stopped being found,
 * and commands written for cmd.exe broke. What helps without that cost: the
 * model is told it is in cmd.exe, so it stops writing bash there, and simple
 * read-only commands (ls, cat, grep…) still run directly, without a shell,
 * from Git for Windows' tools when installed (argv-lane.ts).
 */

/** The `shell` option for spawn: the platform default (cmd.exe on Windows). */
export function commandShell(): true {
  return true;
}

/** One line for the model about the shell its commands run in; '' off Windows. */
export function shellNote(platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return '';
  return 'On this Windows machine commands run in cmd.exe, not bash: use double quotes only, Windows commands (dir, type, findstr, where) or `powershell -NoProfile -Command "..."` for scripting. A simple ls, cat, grep, head or find with no pipes runs directly when Git for Windows is installed.';
}
