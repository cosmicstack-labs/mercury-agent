import { chmodSync, existsSync, mkdirSync, writeFileSync, unlinkSync, realpathSync, readFileSync } from 'node:fs';
import { dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import chalk from 'chalk';
import { execFileSync, execSync } from 'node:child_process';
import { getMercuryHome } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { isStandaloneBinary, getDaemonStatus, tryAutoDaemonize } from './daemon.js';
import { isTermux } from '../utils/platform.js';

const SERVICE_DESC = 'Mercury — Soul-Driven AI Agent';
export const WIN_TASK_NAME = 'MercuryAgent';
/** Per-user autostart key — writable without elevation. */
export const WIN_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
export const WIN_RUN_VALUE = 'MercuryAgent';
const WIN_TASK_XML_FILE = 'MercuryAgent.task.xml';

/**
 * How Mercury autostarts on Windows:
 *   - `task`: a Task Scheduler logon task (`schtasks /create /xml`) — the
 *     preferred form: Task Scheduler tracks the daemon process, restarts it
 *     on failure, and `schtasks /end` stops it.
 *   - `run-key`: an `HKCU\...\Run` entry. Fallback for standard (non-admin)
 *     users, for whom logon-triggered tasks are refused with "Access is
 *     denied". No restart-on-failure; the entry launches `mercury start`,
 *     which spawns the hidden daemon and exits.
 */
export type WindowsServiceMode = 'task' | 'run-key';

/** TASK_STATE values are numeric and independent of the Windows UI language.
 * https://learn.microsoft.com/en-us/windows/win32/taskschd/registeredtask-state */
export type WindowsTaskState = 'unknown' | 'disabled' | 'queued' | 'ready' | 'running';
export type WindowsTaskQuery = WindowsTaskState | 'missing';
const WINDOWS_TASK_STATES: readonly WindowsTaskState[] = ['unknown', 'disabled', 'queued', 'ready', 'running'];
// Only GetTask's HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND) proves absence.
// Connect/GetFolder failures, denied access, and missing PowerShell stay unknown.
const WINDOWS_TASK_STATE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$scheduler = New-Object -ComObject Schedule.Service',
  '$scheduler.Connect()',
  "$folder = $scheduler.GetFolder('\\')",
  'try { $task = $folder.GetTask($env:MERCURY_STATUS_TASK_NAME) } catch {',
  '$exception = $_.Exception',
  'while ($exception.InnerException) { $exception = $exception.InnerException }',
  "if ($exception.HResult -eq -2147024894) { [Console]::Out.Write('missing'); exit 0 }",
  'throw',
  '}',
  '[Console]::Out.Write([int]$task.State)',
].join('; ');

export function parseWindowsTaskState(output: string): WindowsTaskQuery | null {
  const value = output.trim();
  if (value === 'missing') return 'missing';
  return /^[0-4]$/.test(value) ? WINDOWS_TASK_STATES[Number(value)] : null;
}

/** Query one task without interpolating its name into a shell/script.
 * null means unavailable, not absent or stopped. */
export function getWindowsTaskState(taskName: string = WIN_TASK_NAME): WindowsTaskQuery | null {
  try {
    const output = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_TASK_STATE_SCRIPT], {
      encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 4096,
      env: { ...process.env, MERCURY_STATUS_TASK_NAME: taskName },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseWindowsTaskState(output);
  } catch {
    return null;
  }
}

function requireWindowsTaskState(): WindowsTaskQuery {
  const state = getWindowsTaskState();
  if (state === null) throw new Error('Mercury Task Scheduler status is unavailable');
  return state;
}

export function isServiceInstalled(): boolean {
  const platform = process.platform;

  if (isTermux()) return existsSync(termuxBootScriptPath());

  if (platform === 'darwin') {
    return existsSync(join(homedir(), 'Library', 'LaunchAgents', 'com.cosmicstack.mercury.plist'));
  } else if (platform === 'linux') {
    return existsSync(join(homedir(), '.config', 'systemd', 'user', 'mercury.service'));
  } else if (platform === 'win32') {
    return getWindowsServiceMode() !== null;
  }
  return false;
}

/** Throws when Windows cannot establish liveness; unavailable is not stopped. */
export function isServiceRunning(): boolean {
  if (process.platform === 'win32') {
    const state = requireWindowsTaskState();
    if (state === 'unknown') throw new Error('Mercury Task Scheduler state is unknown');
    if (state === 'missing') return windowsRunKeyExists() && getDaemonStatus().running;
    return state === 'running';
  }
  if (!isServiceInstalled()) return false;
  // Termux:Boot only launches `mercury up` at boot; nothing supervises the
  // daemon afterwards, so there is no service process — callers check the
  // pid-file daemon (getDaemonStatus) themselves.
  if (isTermux()) return false;
  try {
    if (process.platform === 'darwin') {
      const target = `gui/${process.getuid?.() ?? 0}/com.cosmicstack.mercury`;
      const output = execSync(`launchctl print ${target}`, { encoding: 'utf-8' });
      return /state\s*=\s*running/.test(output);
    }
    if (process.platform === 'linux') {
      execSync('systemctl --user is-active --quiet mercury.service', { stdio: 'pipe' });
      return true;
    }
  } catch {}
  return false;
}

function getNodeBinPath(): string {
  return process.execPath;
}

/**
 * Resolve the on-disk `dist/index.js` a service file should launch.
 *
 * `argv[1]` is the entry script as invoked: on POSIX npm installs that is the
 * `bin/mercury` symlink (→ `lib/node_modules/@cosmicstack/mercury-agent/dist/
 * index.js`), on Windows npm installs the `.cmd` shim already hands node the
 * real `%APPDATA%\npm\node_modules\...\dist\index.js`. `realpathSync` folds
 * both into the real file, so no layout assumption (`bin/../lib/...`) is
 * needed. Fallbacks: the launcher next to this bundle (`dist/mercury.js` →
 * `dist/index.js`), then the legacy nvm guess.
 */
export function resolveDistPath(
  argv1: string | undefined,
  moduleUrl: string = import.meta.url,
  nodeVersion: string = process.version,
): string {
  if (argv1) {
    try {
      return realpathSync(argv1);
    } catch {
      // argv[1] is not a real file (bun-virtual path, deleted shim) — fall through.
    }
  }
  try {
    const self = fileURLToPath(moduleUrl);
    if (/[\\/]dist[\\/](?:index|mercury)\.(?:m?js|cjs)$/i.test(self)) {
      const launcher = join(dirname(self), 'index.js');
      if (existsSync(launcher)) return launcher;
    }
  } catch {
    // not a file: URL (unusual bundler) — fall through.
  }
  return join(homedir(), '.nvm', 'versions', 'node', `v${nodeVersion.replace(/^v/, '')}`, 'lib', 'node_modules', '@cosmicstack', 'mercury-agent', 'dist', 'index.js');
}

function getDistPath(): string {
  return resolveDistPath(process.argv[1]);
}

/**
 * Returns the argv pieces a system-service file should use to launch Mercury
 * as a daemon. For npm installs this is `node <dist/index.js> start --daemon`;
 * for standalone (bun --compile) binaries it is just `<mercury> start --daemon`
 * because `process.argv[1]` is a bun-virtual path that must not be persisted.
 */
export function getServiceLaunchArgs(): string[] {
  if (isStandaloneBinary()) {
    return [process.execPath, 'start', '--daemon'];
  }
  return [getNodeBinPath(), getDistPath(), 'start', '--daemon'];
}

/**
 * Install the login/boot service. Returns whether a system service now
 * exists. Never calls `process.exit`: this runs inside the setup wizard and
 * `mercury up` (`autoDaemonize`), where a hard exit aborts the flow before
 * the daemon is even started. Termux (no systemd; `process.platform` is
 * `'android'` on real devices) and other unsupported platforms print a hint
 * and return false so the caller can still daemonize for this session.
 */
/** ProgramArguments of a LaunchAgent plist, in order. */
export function parseLaunchAgentArgs(plist: string): string[] {
  const block = plist.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/);
  if (!block) return [];
  return [...block[1].matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
}

/** The words of a systemd ExecStart= line (double quotes, \" inside). */
export function parseSystemdExecStart(unit: string): string[] {
  const line = unit.split(/\r?\n/).find((l) => l.startsWith('ExecStart='));
  if (!line) return [];
  const rest = line.slice('ExecStart='.length).trim();
  const words: string[] = [];
  let i = 0;
  while (i < rest.length) {
    if (rest[i] === ' ') { i++; continue; }
    let word = '';
    if (rest[i] === '"') {
      i++;
      while (i < rest.length && rest[i] !== '"') { if (rest[i] === '\\' && rest[i + 1] === '"') { word += '"'; i += 2; } else { word += rest[i++]; } }
      i++;
    } else {
      while (i < rest.length && rest[i] !== ' ') word += rest[i++];
    }
    words.push(word);
  }
  return words;
}

/** Split a Windows command line into argv (CreateProcess quoting: "..." groups, \" inside). */
export function splitWindowsCommandLine(line: string): string[] {
  const words: string[] = [];
  let i = 0;
  const s = line.trim();
  while (i < s.length) {
    if (s[i] === ' ') { i++; continue; }
    let word = '';
    let quoted = false;
    while (i < s.length && (quoted || s[i] !== ' ')) {
      if (s[i] === '\\' && s[i + 1] === '"') { word += '"'; i += 2; continue; }
      if (s[i] === '"') { quoted = !quoted; i++; continue; }
      word += s[i++];
    }
    words.push(word);
  }
  return words;
}

/** Command + Arguments of a Task Scheduler task XML, as argv. */
export function parseWindowsTaskXml(xml: string): string[] {
  const unescape = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const command = xml.match(/<Command>([\s\S]*?)<\/Command>/);
  if (!command) return [];
  const args = xml.match(/<Arguments>([\s\S]*?)<\/Arguments>/);
  const words = args ? splitWindowsCommandLine(unescape(args[1])) : [];
  const program = unescape(command[1].trim());
  // The hidden launch (PowerShell running Mercury): what matters is the Mercury inside.
  if (/powershell(\.exe)?$/i.test(program)) {
    const script = words[words.findIndex((w) => /^-command$/i.test(w)) + 1];
    const inner = script ? parseHiddenLaunchScript(script) : null;
    if (inner) return inner;
  }
  return [program, ...words];
}

/** A task XML that starts Mercury with a hidden window (the current format). */
export function isHiddenWindowsTaskXml(xml: string): boolean {
  return /<Command>[^<]*powershell(\.exe)?<\/Command>/i.test(xml) && /-WindowStyle Hidden/.test(xml);
}

/** The REG_SZ data of a `reg query` line for one value. */
export function parseRegQueryValue(output: string, valueName: string): string | null {
  const line = output.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith(valueName + ' ') || l.startsWith(valueName + '\t'));
  if (!line) return null;
  const m = line.match(/REG_(?:EXPAND_)?SZ\s+(.*)$/);
  return m ? m[1].trim() : null;
}

/** What the installed login service launches, or null when none / unknown platform. */
export function installedServiceArgs(): string[] | null {
  try {
    if (isTermux()) return null;
    if (process.platform === 'win32') {
      const mode = getWindowsServiceMode();
      if (mode === 'task') {
        // The XML written at install is the source of truth; fall back to
        // asking Task Scheduler (UTF-16 output, decoded by the shell).
        const saved = join(getMercuryHome(), WIN_TASK_XML_FILE);
        const xml = existsSync(saved) ? readTaskXmlFile(saved) : execSync(`schtasks /query /tn "${WIN_TASK_NAME}" /xml`, { encoding: 'utf-8', shell: 'cmd.exe' });
        return parseWindowsTaskXml(xml);
      }
      if (mode === 'run-key') {
        const out = execSync(`reg query "${WIN_RUN_KEY}" /v ${WIN_RUN_VALUE}`, { encoding: 'utf-8', shell: 'cmd.exe' });
        const data = parseRegQueryValue(out, WIN_RUN_VALUE);
        return data ? splitWindowsCommandLine(data) : null;
      }
      return null;
    }
    if (process.platform === 'darwin') {
      const p = join(homedir(), 'Library', 'LaunchAgents', 'com.cosmicstack.mercury.plist');
      return existsSync(p) ? parseLaunchAgentArgs(readFileSync(p, 'utf-8')) : null;
    }
    if (process.platform === 'linux') {
      const p = join(homedir(), '.config', 'systemd', 'user', 'mercury.service');
      return existsSync(p) ? parseSystemdExecStart(readFileSync(p, 'utf-8')) : null;
    }
  } catch { /* unreadable — treat as unknown */ }
  return null;
}

/** The program part of a launch argv (everything before `start --daemon`). */
function programOf(args: string[]): string {
  const end = args.indexOf('start');
  return (end === -1 ? args : args.slice(0, end)).join(' ');
}

/**
 * A login service that launches a DIFFERENT install than the one running
 * now. After a reinstall (npm → binary, stable → dev, a new Node under nvm)
 * the old plist/unit keeps resurrecting the old daemon on every login, and
 * the new build can never bind its port. Null when none, current, or unknown.
 */
export function serviceDrift(): { installed: string; expected: string } | null {
  const installed = installedServiceArgs();
  if (!installed || installed.length === 0) return null;
  const expected = getServiceLaunchArgs();
  const a = programOf(installed);
  const b = programOf(expected);
  const same = (x: string, y: string) => { try { return realpathSync(x) === realpathSync(y); } catch { return x === y; } };
  const wa = a.split(' '); const wb = b.split(' ');
  if (wa.length === wb.length && wa.every((w, i) => same(w, wb[i]))) return null;
  return { installed: a, expected: b };
}

export function installService(): boolean {
  const platform = process.platform;

  if (isTermux()) {
    return installTermux();
  }

  if (platform === 'darwin') {
    installMac();
  } else if (platform === 'linux') {
    installLinux();
  } else if (platform === 'win32') {
    return installWindows() !== null;
  } else {
    console.log(chalk.yellow(`  System service is not supported on this platform (${platform}).`));
    console.log(chalk.dim('  Run `mercury up` manually to start the daemon for this session.'));
    return false;
  }
  return true;
}

export function uninstallService(): boolean {
  const platform = process.platform;

  if (isTermux()) {
    return uninstallTermux();
  }

  if (platform === 'darwin') {
    uninstallMac();
  } else if (platform === 'linux') {
    uninstallLinux();
  } else if (platform === 'win32') {
    uninstallWindows();
  } else {
    console.log(chalk.yellow(`  System service is not supported on this platform (${platform}) — nothing to uninstall.`));
    return false;
  }
  return true;
}

/**
 * Non-exiting service teardown for the full `mercury uninstall` flow. Returns
 * what happened instead of printing/exiting, so the uninstaller can fold it
 * into its own summary. `removed` false with no hint means "was not installed".
 */
export function teardownService(): { removed: boolean; path?: string; hint?: string } {
  const platform = process.platform;

  if (isTermux()) {
    const bootPath = termuxBootScriptPath();
    if (!existsSync(bootPath)) return { removed: false };
    return removeTermuxBootScript(bootPath)
      ? { removed: true, path: bootPath }
      : { removed: false, hint: `Remove manually: rm ${bootPath}` };
  }

  if (platform === 'darwin') {
    const plistPath = join(homedir(), 'Library', 'LaunchAgents', 'com.cosmicstack.mercury.plist');
    if (!existsSync(plistPath)) return { removed: false };
    try { execSync(`launchctl unload ${plistPath}`, { stdio: 'pipe' }); } catch {}
    try {
      unlinkSync(plistPath);
      return { removed: true, path: plistPath };
    } catch {
      return { removed: false, hint: `Remove manually: rm ${plistPath}` };
    }
  }

  if (platform === 'linux') {
    const servicePath = join(homedir(), '.config', 'systemd', 'user', 'mercury.service');
    if (!existsSync(servicePath)) return { removed: false };
    try {
      execSync('systemctl --user stop mercury.service', { stdio: 'pipe' });
      execSync('systemctl --user disable mercury.service', { stdio: 'pipe' });
    } catch {}
    try {
      unlinkSync(servicePath);
      try { execSync('systemctl --user daemon-reload', { stdio: 'pipe' }); } catch {}
      return { removed: true, path: servicePath };
    } catch {
      return { removed: false, hint: `Remove manually: rm ${servicePath}` };
    }
  }

  if (platform === 'win32') {
    const removed = removeWindowsAutostart();
    if (removed.length === 0) return { removed: false };
    return { removed: true, path: removed.join(' + ') };
  }

  return { removed: false, hint: `Unsupported platform for service teardown: ${platform}` };
}

export function showServiceStatus(): void {
  const platform = process.platform;

  if (isTermux()) {
    showTermuxStatus();
    return;
  }

  if (platform === 'darwin') {
    showMacStatus();
  } else if (platform === 'linux') {
    showLinuxStatus();
  } else if (platform === 'win32') {
    showWindowsStatus();
  }
}

export function restartService(): void {
  if (!isServiceInstalled()) throw new Error('Mercury system service is not installed');

  if (isTermux()) {
    // The boot script is not a supervisor: restart the pid-file daemon.
    stopTrackedDaemonSync();
    if (!tryAutoDaemonize()) throw new Error('Failed to respawn the Mercury daemon');
    return;
  }

  if (process.platform === 'darwin') {
    const target = `gui/${process.getuid?.() ?? 0}/com.cosmicstack.mercury`;
    try {
      execSync(`launchctl kickstart -k ${target}`, { stdio: 'inherit' });
    } catch {
      const plistPath = join(homedir(), 'Library', 'LaunchAgents', 'com.cosmicstack.mercury.plist');
      execSync(`launchctl load "${plistPath}"`, { stdio: 'inherit' });
      execSync(`launchctl kickstart -k ${target}`, { stdio: 'inherit' });
    }
    return;
  }

  if (process.platform === 'linux') {
    execSync('systemctl --user restart mercury.service', { stdio: 'inherit' });
    return;
  }

  if (process.platform === 'win32') {
    if (getWindowsServiceMode() === 'run-key') {
      // No scheduler owns the process: stop the tracked daemon, respawn it.
      stopTrackedDaemonSync();
      if (!tryAutoDaemonize()) throw new Error('Failed to respawn the Mercury daemon');
      return;
    }
    try {
      execSync(`schtasks /end /tn "${WIN_TASK_NAME}"`, { stdio: 'pipe', shell: 'cmd.exe' });
    } catch {}
    execSync(`schtasks /run /tn "${WIN_TASK_NAME}"`, { stdio: 'inherit', shell: 'cmd.exe' });
    return;
  }

  throw new Error(`Unsupported platform: ${process.platform}`);
}

export function stopService(): boolean {
  if (process.platform === 'win32') {
    try {
      const state = requireWindowsTaskState();
      if (state === 'unknown') return false;
      if (state === 'missing') {
        if (windowsRunKeyExists()) {
          stopTrackedDaemonSync();
          return !getDaemonStatus().running;
        }
        return true;
      }
      if (state === 'ready' || state === 'disabled') return true;
      execFileSync('schtasks.exe', ['/end', '/tn', WIN_TASK_NAME], {
        stdio: 'pipe', windowsHide: true, timeout: 5000,
      });
      return waitForServiceStop(() => {
        const current = requireWindowsTaskState();
        if (current === 'unknown') throw new Error('Mercury Task Scheduler state is unknown');
        return current === 'missing' || current === 'ready' || current === 'disabled';
      });
    } catch {
      // Neither a failed stop command nor an unavailable state proves a stop.
      return false;
    }
  }
  if (!isServiceInstalled()) return true;
  // Termux: no service-owned process (see isServiceRunning).
  if (isTermux()) return true;

  if (process.platform === 'darwin') {
    const target = `gui/${process.getuid?.() ?? 0}/com.cosmicstack.mercury`;
    try { execSync(`launchctl kill SIGTERM ${target}`, { stdio: 'inherit' }); } catch {}
    return waitForServiceStop();
  }
  if (process.platform === 'linux') {
    execSync('systemctl --user stop mercury.service', { stdio: 'inherit' });
    return !isServiceRunning();
  }
  return true;
}

function waitForServiceStop(hasStopped: () => boolean = () => !isServiceRunning()): boolean {
  const deadline = Date.now() + 5_000;
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline) {
    if (hasStopped()) return true;
    Atomics.wait(waitBuffer, 0, 0, 100);
  }
  return hasStopped();
}

/**
 * Synchronous stop of the pid-file daemon (Windows run-key mode only). The
 * async, graceful path is `stopDaemon()` in daemon.ts — callers that can
 * await should use that; this is the sync fallback for `stopService()`.
 */
function stopTrackedDaemonSync(): void {
  const status = getDaemonStatus();
  if (!status.running || !status.pid) return;
  try { process.kill(status.pid); } catch { return; }
  const deadline = Date.now() + 5_000;
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline && getDaemonStatus().running) {
    Atomics.wait(waitBuffer, 0, 0, 100);
  }
}

// ─── Termux (Termux:Boot) ────────────────────────────────────────────────────
//
// Android has no systemd. The Termux:Boot add-on runs every executable in
// ~/.termux/boot/ once the device has booted; `service install` drops a
// script there that takes a wake lock (so Android does not doze the daemon)
// and runs `mercury up`. No crash recovery — the daemon is tracked by its pid
// file like the Windows run-key mode.

const TERMUX_DEFAULT_PREFIX = '/data/data/com.termux/files/usr';
const TERMUX_BOOT_MARKER = '# Managed by `mercury service install` — remove with `mercury service uninstall`.';

/** `~/.termux/boot/mercury.sh` (Termux:Boot convention). */
export function termuxBootScriptPath(home: string = homedir()): string {
  return posix.join(home, '.termux', 'boot', 'mercury.sh');
}

/** Single-quote one word for POSIX sh. */
function shQuote(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

export interface TermuxBootOptions {
  /** Termux $PREFIX (shebang + PATH). */
  prefix?: string;
  /** Where boot-time output goes (`~/.mercury`). */
  mercuryHome: string;
}

/**
 * The Termux:Boot script for the given `mercury up` argv (absolute node +
 * dist path for npm installs, so the boot shell needs no PATH lookup).
 */
export function buildTermuxBootScript(upArgs: string[], opts: TermuxBootOptions): string {
  const prefix = opts.prefix || TERMUX_DEFAULT_PREFIX;
  const log = posix.join(opts.mercuryHome, 'boot.log');
  return `#!${prefix}/bin/sh
${TERMUX_BOOT_MARKER}
# Termux:Boot runs this after the device boots: keep the CPU awake for the
# daemon, then start Mercury in the background.
export PATH="${prefix}/bin:$PATH"
termux-wake-lock
${upArgs.map(shQuote).join(' ')} >> ${shQuote(log)} 2>&1
`;
}

/** Argv that runs `mercury up` for this install (npm or standalone). */
function termuxUpArgs(): string[] {
  return getServiceLaunchArgs().filter((a) => a !== 'start' && a !== '--daemon').concat('up');
}

/** Write the boot script (mode 0755). Returns its path. */
export function writeTermuxBootScript(upArgs: string[], opts: TermuxBootOptions & { home?: string }): string {
  const path = termuxBootScriptPath(opts.home);
  mkdirSync(posix.dirname(path), { recursive: true });
  writeFileSync(path, buildTermuxBootScript(upArgs, opts), { encoding: 'utf-8', mode: 0o755 });
  chmodSync(path, 0o755); // mode is ignored when the file already existed
  return path;
}

/** Remove the boot script; true when it is gone afterwards. */
export function removeTermuxBootScript(path: string = termuxBootScriptPath()): boolean {
  try {
    unlinkSync(path);
  } catch {}
  return !existsSync(path);
}

function installTermux(): boolean {
  let bootPath: string;
  try {
    bootPath = writeTermuxBootScript(termuxUpArgs(), { prefix: process.env.PREFIX, mercuryHome: getMercuryHome() });
  } catch (err) {
    console.log(chalk.yellow(`  Could not write the Termux:Boot script: ${errorText(err)}`));
    console.log(chalk.dim('  Start Mercury manually with: mercury up'));
    console.log('');
    return false;
  }
  console.log('');
  console.log(chalk.green('  Mercury boot script installed (Termux:Boot)'));
  console.log(chalk.dim(`  Script: ${bootPath}`));
  console.log(chalk.dim(`  Logs: ${posix.join(getMercuryHome(), 'daemon.log')} (boot output: ${posix.join(getMercuryHome(), 'boot.log')})`));
  console.log(chalk.dim('  Starts on device boot (takes a wake lock). No crash recovery on Android.'));
  console.log(chalk.yellow('  Requires the Termux:Boot add-on (F-Droid / GitHub) — open it once after installing.'));
  console.log('');
  console.log(chalk.dim('  Uninstall: mercury service uninstall'));
  console.log('');
  return true;
}

function uninstallTermux(): boolean {
  const bootPath = termuxBootScriptPath();
  if (!existsSync(bootPath)) {
    console.log(chalk.yellow('  Mercury boot script is not installed (Termux).'));
    console.log(chalk.dim(`  Expected: ${bootPath}`));
    console.log('');
    return false;
  }
  if (!removeTermuxBootScript(bootPath)) {
    console.log(chalk.yellow('  Failed to remove the boot script. Remove manually:'));
    console.log(chalk.dim(`    rm ${bootPath}`));
    console.log('');
    return false;
  }
  console.log('');
  console.log(chalk.green('  Mercury boot script removed (Termux:Boot)'));
  console.log(chalk.dim(`  Removed: ${bootPath}`));
  console.log(chalk.dim('  A running daemon keeps running — stop it with: mercury stop'));
  console.log('');
  return true;
}

function showTermuxStatus(): void {
  const bootPath = termuxBootScriptPath();
  const daemon = getDaemonStatus();
  if (existsSync(bootPath)) {
    console.log(`  ${chalk.green('Autostart: Termux:Boot script')} ${chalk.dim(`(${bootPath})`)}`);
  } else {
    console.log(chalk.yellow('  Mercury boot script is not installed (Termux).'));
    console.log(chalk.dim('  Run `mercury service install` to start Mercury on device boot (needs Termux:Boot).'));
  }
  console.log(`  Daemon: ${daemon.running ? chalk.green(`running (PID: ${daemon.pid})`) : chalk.yellow('not running')}`);
  console.log('');
}

// ─── Service file builders (pure; unit-tested) ───────────────────────────────

export interface ServiceFileOptions {
  /** Where daemon stdout/stderr go (`~/.mercury`). */
  mercuryHome: string;
  /** Account home — WorkingDirectory and HOME for the daemon. */
  userHome: string;
  /** PATH the daemon inherits — always `pinnedServicePath()`, never the installing shell's PATH. */
  pathEnv: string;
}

/**
 * The fixed PATH written into service files (ROADMAP P2.2, #103): system
 * directories, the standard package-manager prefixes, and the directory of
 * the node binary that runs the daemon (so approval-lane `npm`/`npx`
 * resolve). It is deliberately NOT the PATH of the shell that ran
 * `mercury service install`: a project-local or user-writable entry there
 * (node_modules/.bin, ~/bin, a cwd-relative entry) would otherwise be
 * baked into every command the daemon runs. Argv-lane commands do not use
 * it at all — they resolve binaries from their own pinned table.
 */
export function pinnedServicePath(platform: NodeJS.Platform, nodeBinDir: string, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === 'win32') {
    const systemRoot = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const dirs = [
      win32.join(systemRoot, 'System32'),
      systemRoot,
      win32.join(systemRoot, 'System32', 'Wbem'),
      win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0'),
      win32.join(programFiles, 'Git', 'cmd'),
      nodeBinDir,
    ];
    return [...new Set(dirs)].join(';');
  }
  const dirs = ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/bin'];
  if (platform === 'darwin') dirs.push('/opt/homebrew/bin');
  // Only an absolute node directory; never a relative or empty entry.
  if (nodeBinDir.startsWith('/')) dirs.push(nodeBinDir);
  return [...new Set(dirs)].join(':');
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** macOS LaunchAgent plist for the given launch argv. */
export function buildLaunchAgentPlist(launchArgs: string[], opts: ServiceFileOptions): string {
  // plist and systemd files are POSIX formats regardless of the host that
  // renders them (CI runs these builders on Windows too), so use posix joins.
  const logPath = posix.join(opts.mercuryHome, 'daemon.log');
  const errPath = posix.join(opts.mercuryHome, 'daemon-error.log');
  const programArgsXml = launchArgs.map((a) => `    <string>${xmlEscape(a)}</string>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.cosmicstack.mercury</string>
  <key>ProgramArguments</key>
  <array>
${programArgsXml}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(errPath)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xmlEscape(opts.pathEnv)}</string>
    <key>HOME</key>
    <string>${xmlEscape(opts.userHome)}</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(opts.userHome)}</string>
</dict>
</plist>`;
}

/** Quote one ExecStart= word per systemd.service(5) (double quotes, `\"` inside). */
function quoteSystemdWord(arg: string): string {
  return /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

/** systemd --user unit for the given launch argv. */
export function buildSystemdUnit(launchArgs: string[], opts: ServiceFileOptions): string {
  const execStart = launchArgs.map(quoteSystemdWord).join(' ');
  return `[Unit]
Description=${SERVICE_DESC}
After=network.target

[Service]
Type=simple
ExecStart=${execStart}
Restart=on-failure
RestartSec=5
Environment=PATH=${opts.pathEnv}
Environment=HOME=${opts.userHome}
WorkingDirectory=${opts.userHome}
StandardOutput=append:${posix.join(opts.mercuryHome, 'daemon.log')}
StandardError=append:${posix.join(opts.mercuryHome, 'daemon-error.log')}

[Install]
WantedBy=default.target`;
}

/**
 * Quote one argv word for a Windows command line (CreateProcess rules as
 * read by node.exe / the CRT): wrap in double quotes when it has whitespace
 * or quotes, escape embedded quotes as `\"`.
 */
export function quoteWindowsArg(arg: string): string {
  if (arg.length === 0) return '""';
  if (!/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

/** A full Windows command line for the launch argv (what the daemon is started with). */
export function buildWindowsCommandLine(launchArgs: string[]): string {
  return launchArgs.map(quoteWindowsArg).join(' ');
}

/**
 * `schtasks /create ... /tr "<command line>"` for cmd.exe. The `/tr` payload
 * is itself a quoted cmd.exe argument, so the launch command line's own
 * quotes must be escaped as `\"` inside it — otherwise a `node.exe` under
 * `C:\Program Files` splits the task into `C:\Program` + garbage.
 * Kept as the manual-fallback hint; the install path uses the XML form.
 */
export function buildSchtasksCreateCommand(launchArgs: string[], taskName: string = WIN_TASK_NAME): string {
  const tr = buildWindowsCommandLine(launchArgs).replace(/"/g, '\\"');
  return `schtasks /create /tn "${taskName}" /tr "${tr}" /sc onlogon /rl limited /f`;
}

/** Windows PowerShell 5.1: part of every Windows 10 and 11. */
export function windowsPowerShellPath(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
  return win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** A PowerShell single-quoted string: nothing inside is expanded; a ' is doubled. */
const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * What the hidden logon task runs: Mercury's own launch argv, with its log
 * going to daemon.log, and its exit code passed back so Task Scheduler's
 * restart-on-failure still sees a crash.
 */
export function hiddenLaunchScript(launchArgs: string[], logFile: string): string {
  return `$env:MERCURY_LOG_FILE=${psQuote(logFile)}; & ${launchArgs.map(psQuote).join(' ')}; exit $LASTEXITCODE`;
}

/** PowerShell's arguments for the hidden launch. Paths can't hold a `"`, so the script quotes cleanly. */
export function hiddenLaunchArguments(launchArgs: string[], logFile: string): string {
  return `-NoProfile -NonInteractive -WindowStyle Hidden -Command "${hiddenLaunchScript(launchArgs, logFile)}"`;
}

/** The launch argv inside a hidden-launch script, or null when it isn't one. */
export function parseHiddenLaunchScript(script: string): string[] | null {
  const m = /&\s+((?:'(?:[^']|'')*'\s*)+);/.exec(script);
  if (!m) return null;
  return [...m[1].matchAll(/'((?:[^']|'')*)'/g)].map((t) => t[1].replace(/''/g, "'"));
}

export interface WindowsTaskOptions {
  /** WorkingDirectory for the daemon (account home). */
  workingDirectory: string;
  /**
   * daemon.log. When set, the task starts Mercury through PowerShell with a
   * hidden window: node.exe is a console program, and launched directly at
   * logon it kept a visible console window open for its whole life, with
   * the log scrolling in it instead of reaching daemon.log.
   */
  logFile?: string;
  /** `DOMAIN\user` the logon trigger is scoped to; omitted → any user logon. */
  userId?: string;
  description?: string;
}

/**
 * Task Scheduler task definition for `schtasks /create /xml`. Command and
 * Arguments are separate XML elements, so the quoting trap of `/tr` cannot
 * recur, and the XML form is the only way to set what `/sc onlogon` cannot:
 *   - RestartOnFailure (3 tries, 1 min apart) — crash recovery;
 *   - ExecutionTimeLimit PT0S — the `/create` default (PT72H) would kill the
 *     daemon after three days;
 *   - MultipleInstancesPolicy IgnoreNew — one daemon per user.
 * Runs with the interactive token at least privilege (no elevation prompt).
 */
export function buildWindowsTaskXml(launchArgs: string[], opts: WindowsTaskOptions): string {
  const command = opts.logFile ? windowsPowerShellPath() : launchArgs[0];
  const commandArgs = opts.logFile ? hiddenLaunchArguments(launchArgs, opts.logFile) : buildWindowsCommandLine(launchArgs.slice(1));
  const userIdXml = opts.userId ? `\n      <UserId>${xmlEscape(opts.userId)}</UserId>` : '';
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${xmlEscape(opts.description ?? SERVICE_DESC)}</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>${userIdXml}
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(command)}</Command>
      <Arguments>${xmlEscape(commandArgs)}</Arguments>
      <WorkingDirectory>${xmlEscape(opts.workingDirectory)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`;
}

/** `schtasks /create /xml` must read UTF-16LE with a BOM. */
/**
 * The saved task XML as text. It is written as UTF-16LE with a BOM (what
 * schtasks reads); reading it as UTF-8 gave garbage, so a stale task was
 * never recognised on Windows.
 */
export function readTaskXmlFile(path: string): string {
  const raw = readFileSync(path);
  if (raw[0] === 0xff && raw[1] === 0xfe) return raw.toString('utf16le').slice(1);
  return raw.toString('utf-8').replace(/^\uFEFF/, '');
}

export function encodeWindowsTaskXml(xml: string): Buffer {
  return Buffer.from(`\uFEFF${xml}`, 'utf16le');
}

/**
 * `reg add` for the per-user Run key (no elevation). The `/d` payload is a
 * quoted cmd.exe argument; reg.exe reads `\"` as a literal quote.
 */
export function buildRunKeyAddCommand(launchArgs: string[]): string {
  const data = buildWindowsCommandLine(launchArgs).replace(/"/g, '\\"');
  return `reg add "${WIN_RUN_KEY}" /v ${WIN_RUN_VALUE} /t REG_SZ /d "${data}" /f`;
}

export function buildRunKeyDeleteCommand(): string {
  return `reg delete "${WIN_RUN_KEY}" /v ${WIN_RUN_VALUE} /f`;
}

/**
 * Launch argv for the Run-key fallback: `mercury start` (no `--daemon`)
 * spawns the hidden, detached daemon and exits, so the login console window
 * only flashes instead of staying open for the daemon's lifetime. A direct
 * `--daemon` launch (what the scheduled task uses, so Task Scheduler owns the
 * process) would leave a visible console at every logon.
 */
export function runKeyLaunchArgs(serviceLaunchArgs: string[]): string[] {
  return serviceLaunchArgs.filter((a) => a !== '--daemon');
}

// ─── macOS ───────────────────────────────────────────────────────────────────

export function serviceFileOptions(): ServiceFileOptions {
  return {
    mercuryHome: getMercuryHome(),
    userHome: homedir(),
    pathEnv: pinnedServicePath(process.platform, dirname(process.execPath)),
  };
}

/**
 * Windows Task Scheduler XML has no environment block, so the daemon pins
 * its own PATH at startup instead (called from runAgent for `--daemon`).
 */
export function pinDaemonPathOnWindows(): void {
  if (process.platform !== 'win32') return;
  process.env.PATH = pinnedServicePath('win32', dirname(process.execPath));
}

function installMac(): void {
  const plistDir = join(homedir(), 'Library', 'LaunchAgents');
  const plistPath = join(plistDir, 'com.cosmicstack.mercury.plist');

  if (!existsSync(plistDir)) {
    mkdirSync(plistDir, { recursive: true });
  }

  const opts = serviceFileOptions();
  const logPath = join(opts.mercuryHome, 'daemon.log');
  const plist = buildLaunchAgentPlist(getServiceLaunchArgs(), opts);

  // A loaded label ignores a rewritten plist, and KeepAlive would keep the
  // OLD install's daemon alive — unload first, then load the new file.
  if (existsSync(plistPath)) {
    try { execSync(`launchctl unload ${plistPath}`, { stdio: 'pipe' }); } catch { /* not loaded */ }
  }
  writeFileSync(plistPath, plist, 'utf-8');

  try {
    execSync(`launchctl load ${plistPath}`, { stdio: 'inherit' });
  } catch {
    console.log(chalk.yellow('  launchctl load failed. Try running:'));
    console.log(chalk.dim(`    launchctl load ${plistPath}`));
  }

  console.log('');
  console.log(chalk.green('  Mercury service installed (macOS LaunchAgent)'));
  console.log(chalk.dim(`  Plist: ${plistPath}`));
  console.log(chalk.dim(`  Logs: ${logPath}`));
  console.log(chalk.dim('  Auto-starts on login. Auto-restarts on crash.'));
  console.log('');
  console.log(chalk.dim('  Uninstall: mercury service uninstall'));
  console.log('');
}

function uninstallMac(): void {
  const plistPath = join(homedir(), 'Library', 'LaunchAgents', 'com.cosmicstack.mercury.plist');

  if (!existsSync(plistPath)) {
    console.log(chalk.yellow('  Mercury service is not installed.'));
    console.log('');
    process.exit(0);
  }

  try {
    execSync(`launchctl unload ${plistPath}`, { stdio: 'inherit' });
  } catch {
    // may already be unloaded
  }

  try {
    unlinkSync(plistPath);
  } catch {
    console.log(chalk.yellow('  Failed to remove plist file. Remove manually:'));
    console.log(chalk.dim(`    rm ${plistPath}`));
  }

  console.log('');
  console.log(chalk.green('  Mercury service uninstalled'));
  console.log('');
}

function showMacStatus(): void {
  const plistPath = join(homedir(), 'Library', 'LaunchAgents', 'com.cosmicstack.mercury.plist');

  if (!existsSync(plistPath)) {
    console.log(chalk.yellow('  Mercury service is not installed.'));
    console.log(chalk.dim('  Run `mercury service install` to set it up.'));
    console.log('');
    return;
  }

  try {
    const output = execSync('launchctl list | grep com.cosmicstack.mercury', { encoding: 'utf-8' }).trim();
    console.log(`  ${chalk.green('Service installed and loaded')}`);
    console.log(chalk.dim(`  ${output}`));
    const drift = serviceDrift();
    if (drift) {
      console.log(chalk.yellow(`  ⚠ The service launches a different install: ${drift.installed}`));
      console.log(chalk.yellow(`    This build is: ${drift.expected} — run \`mercury service install\` to re-point it.`));
    }
  } catch {
    console.log(`  ${chalk.yellow('Service installed but not loaded')}`);
    console.log(chalk.dim(`  Plist: ${plistPath}`));
  }
  console.log('');
}

// ─── Linux ───────────────────────────────────────────────────────────────────

function installLinux(): void {
  const systemdDir = join(homedir(), '.config', 'systemd', 'user');

  if (!existsSync(systemdDir)) {
    mkdirSync(systemdDir, { recursive: true });
  }

  const servicePath = join(systemdDir, 'mercury.service');
  const opts = serviceFileOptions();
  const service = buildSystemdUnit(getServiceLaunchArgs(), opts);

  writeFileSync(servicePath, service, 'utf-8');

  try {
    execSync('systemctl --user daemon-reload', { stdio: 'inherit' });
    execSync('systemctl --user enable mercury.service', { stdio: 'inherit' });
    // restart, not start: a running unit keeps the OLD ExecStart until restarted.
    execSync('systemctl --user restart mercury.service', { stdio: 'inherit' });
  } catch (err) {
    console.log(chalk.yellow('  systemd commands failed. Try running manually:'));
    console.log(chalk.dim('    systemctl --user daemon-reload'));
    console.log(chalk.dim('    systemctl --user enable mercury.service'));
    console.log(chalk.dim('    systemctl --user start mercury.service'));
  }

  try {
    execSync(`loginctl enable-linger ${process.env.USER || ''}`, { stdio: 'inherit' });
  } catch {
    console.log(chalk.yellow('  Enable linger failed (needed for boot-without-login). Try:'));
    console.log(chalk.dim(`    sudo loginctl enable-linger ${process.env.USER || '$USER'}`));
  }

  console.log('');
  console.log(chalk.green('  Mercury service installed (systemd --user)'));
  console.log(chalk.dim(`  Service: ${servicePath}`));
  console.log(chalk.dim(`  Logs: ${join(opts.mercuryHome, 'daemon.log')}`));
  console.log(chalk.dim('  Auto-starts on login. Auto-restarts on crash (5s delay).'));
  console.log('');
  console.log(chalk.dim('  Uninstall: mercury service uninstall'));
  console.log('');
}

function uninstallLinux(): void {
  const servicePath = join(homedir(), '.config', 'systemd', 'user', 'mercury.service');

  if (!existsSync(servicePath)) {
    console.log(chalk.yellow('  Mercury service is not installed.'));
    console.log('');
    process.exit(0);
  }

  try {
    execSync('systemctl --user stop mercury.service', { stdio: 'inherit' });
    execSync('systemctl --user disable mercury.service', { stdio: 'inherit' });
  } catch {
    // may already be stopped
  }

  try {
    unlinkSync(servicePath);
  } catch {
    console.log(chalk.yellow('  Failed to remove service file. Remove manually:'));
    console.log(chalk.dim(`    rm ${servicePath}`));
  }

  try {
    execSync('systemctl --user daemon-reload', { stdio: 'inherit' });
  } catch {}

  console.log('');
  console.log(chalk.green('  Mercury service uninstalled'));
  console.log('');
}

function showLinuxStatus(): void {
  const servicePath = join(homedir(), '.config', 'systemd', 'user', 'mercury.service');

  if (!existsSync(servicePath)) {
    console.log(chalk.yellow('  Mercury service is not installed.'));
    console.log(chalk.dim('  Run `mercury service install` to set it up.'));
    console.log('');
    return;
  }

  try {
    const output = execSync('systemctl --user status mercury.service', { encoding: 'utf-8' }).trim();
    console.log(output);
  } catch (err: any) {
    console.log(chalk.yellow('  Could not get service status:'));
    console.log(chalk.dim(`  ${err.message || err}`));
  }
  console.log('');
}

// ─── Windows ─────────────────────────────────────────────────────────────────

function windowsTaskExists(): boolean {
  return requireWindowsTaskState() !== 'missing';
}

function windowsRunKeyExists(): boolean {
  try {
    execSync(`reg query "${WIN_RUN_KEY}" /v ${WIN_RUN_VALUE}`, { stdio: 'pipe', shell: 'cmd.exe' });
    return true;
  } catch {
    return false;
  }
}

/** Which autostart form is installed (task wins when both exist). */
export function getWindowsServiceMode(): WindowsServiceMode | null {
  if (process.platform !== 'win32') return null;
  if (windowsTaskExists()) return 'task';
  if (windowsRunKeyExists()) return 'run-key';
  return null;
}

/** Remove every autostart form; returns the labels of what was removed. */
function removeWindowsAutostart(): string[] {
  const removed: string[] = [];
  if (windowsTaskExists()) {
    try {
      execSync(`schtasks /delete /tn "${WIN_TASK_NAME}" /f`, { stdio: 'pipe', shell: 'cmd.exe' });
      removed.push(`scheduled task ${WIN_TASK_NAME}`);
    } catch {}
  }
  if (windowsRunKeyExists()) {
    try {
      execSync(buildRunKeyDeleteCommand(), { stdio: 'pipe', shell: 'cmd.exe' });
      removed.push(`${WIN_RUN_KEY}\\${WIN_RUN_VALUE}`);
    } catch {}
  }
  try { unlinkSync(join(getMercuryHome(), WIN_TASK_XML_FILE)); } catch {}
  return removed;
}

function windowsUserId(): string | undefined {
  const user = process.env.USERNAME;
  if (!user) return undefined;
  const domain = process.env.USERDOMAIN;
  return domain ? `${domain}\\${user}` : user;
}

function errorText(err: unknown): string {
  const e = err as { stderr?: Buffer | string; stdout?: Buffer | string; message?: string };
  const out = [e?.stderr, e?.stdout].map((b) => (b ? String(b) : '')).join(' ').trim();
  return (out || e?.message || String(err)).replace(/\s+/g, ' ').trim();
}

/**
 * Install the Windows autostart. Tries the Task Scheduler logon task (XML
 * definition: proper quoting, restart-on-failure, no 72h time limit). When
 * Task Scheduler refuses — logon triggers need elevation for standard
 * users ("Access is denied") — falls back to an HKCU Run entry, which any
 * user can write. Reports which form was installed. Returns the mode, or
 * null when neither could be installed.
 */
function installWindows(): WindowsServiceMode | null {
  const home = getMercuryHome();
  const logPath = join(home, 'daemon.log');
  const launchArgs = getServiceLaunchArgs();
  const schtasksHint = buildSchtasksCreateCommand(launchArgs);

  if (!existsSync(home)) mkdirSync(home, { recursive: true });

  // A previous fallback install must not double-start the daemon.
  const hadRunKey = windowsRunKeyExists();

  let taskError = '';
  const xmlPath = join(home, WIN_TASK_XML_FILE);
  try {
    const xml = buildWindowsTaskXml(launchArgs, { workingDirectory: homedir(), userId: windowsUserId(), logFile: logPath });
    writeFileSync(xmlPath, encodeWindowsTaskXml(xml));
    execSync(`schtasks /create /tn "${WIN_TASK_NAME}" /xml "${xmlPath}" /f`, { stdio: 'pipe', shell: 'cmd.exe' });
  } catch (err) {
    taskError = errorText(err);
    logger.debug({ err: taskError }, 'schtasks /create /xml failed; trying HKCU Run fallback');
  }

  if (!taskError) {
    if (hadRunKey) {
      try { execSync(buildRunKeyDeleteCommand(), { stdio: 'pipe', shell: 'cmd.exe' }); } catch {}
    }
    try {
      execSync(`schtasks /run /tn "${WIN_TASK_NAME}"`, { stdio: 'pipe', shell: 'cmd.exe' });
    } catch {
      console.log(chalk.yellow('  Task created but failed to start immediately. It will start on next login.'));
    }

    console.log('');
    console.log(chalk.green('  Mercury service installed (Windows Task Scheduler)'));
    console.log(chalk.dim(`  Task: ${WIN_TASK_NAME}`));
    console.log(chalk.dim('  Trigger: on logon'));
    console.log(chalk.dim(`  Logs: ${logPath}`));
    console.log(chalk.dim('  Auto-starts on login. Auto-restarts on crash (3 tries, 1 min apart).'));
    console.log('');
    console.log(chalk.dim('  Uninstall: mercury service uninstall'));
    console.log('');
    return 'task';
  }

  const denied = /access is denied|0x80070005|E_ACCESSDENIED/i.test(taskError);
  console.log(chalk.yellow(`  Task Scheduler refused the logon task${denied ? ' (needs an elevated prompt for standard users)' : ''}:`));
  console.log(chalk.dim(`    ${taskError}`));
  console.log(chalk.dim('  Falling back to a per-user startup entry (HKCU Run key — no elevation needed).'));

  try {
    execSync(buildRunKeyAddCommand(runKeyLaunchArgs(launchArgs)), { stdio: 'pipe', shell: 'cmd.exe' });
  } catch (err) {
    console.log(chalk.red(`  Could not write the startup entry either: ${errorText(err)}`));
    console.log(chalk.yellow('  Install the scheduled task from an Administrator prompt:'));
    console.log(chalk.dim(`    ${schtasksHint}`));
    console.log(chalk.dim('  Mercury will still run for this session; run `mercury up` after each login until then.'));
    console.log('');
    return null;
  }

  if (!getDaemonStatus().running) {
    if (!tryAutoDaemonize()) {
      console.log(chalk.yellow('  Startup entry written but the daemon failed to start now. It will start on next login.'));
    }
  }

  console.log('');
  console.log(chalk.green('  Mercury autostart installed (Windows Run key — standard user)'));
  console.log(chalk.dim(`  Entry: ${WIN_RUN_KEY}\\${WIN_RUN_VALUE}`));
  console.log(chalk.dim('  Trigger: on logon'));
  console.log(chalk.dim(`  Logs: ${logPath}`));
  console.log(chalk.yellow('  Auto-starts on login. No crash recovery in this mode — for restart-on-failure,'));
  console.log(chalk.yellow('  run `mercury service install` from an Administrator prompt (installs a scheduled task).'));
  console.log('');
  console.log(chalk.dim('  Uninstall: mercury service uninstall'));
  console.log('');
  return 'run-key';
}

function uninstallWindows(): void {
  const removed = removeWindowsAutostart();
  if (removed.length === 0) {
    console.log(chalk.yellow('  Mercury autostart not found or failed to delete. Remove manually:'));
    console.log(chalk.dim(`    schtasks /delete /tn "${WIN_TASK_NAME}" /f`));
    console.log(chalk.dim(`    ${buildRunKeyDeleteCommand()}`));
    console.log('');
    return;
  }
  console.log('');
  console.log(chalk.green('  Mercury service uninstalled'));
  for (const label of removed) console.log(chalk.dim(`  Removed: ${label}`));
  console.log('');
}

function showWindowsStatus(): void {
  const state = getWindowsTaskState();
  if (state === null) {
    console.log(chalk.yellow('  Mercury Task Scheduler status is unavailable.'));
    console.log(chalk.dim('  Could not determine whether the service is installed or running.'));
    console.log('');
    return;
  }
  if (state !== 'missing') {
    console.log(`  ${chalk.green('Autostart: Task Scheduler logon task')}`);
    console.log(`  State: ${state === 'running' ? chalk.green(state) : chalk.yellow(state)}`);
    console.log('');
    return;
  }
  if (windowsRunKeyExists()) {
    const daemon = getDaemonStatus();
    console.log(`  ${chalk.green('Autostart: HKCU Run entry')} ${chalk.dim(`(${WIN_RUN_KEY}\\${WIN_RUN_VALUE})`)}`);
    console.log(`  Daemon: ${daemon.running ? chalk.green(`running (PID: ${daemon.pid})`) : chalk.yellow('not running')}`);
    console.log(chalk.dim('  No crash recovery in this mode; an Administrator `mercury service install` upgrades it to a scheduled task.'));
    console.log('');
    return;
  }
  console.log(chalk.yellow('  Mercury service is not installed.'));
  console.log(chalk.dim('  Run `mercury service install` to set it up.'));
  console.log('');
}

/**
 * Bring an installed logon task to the hidden launch (1.5.7). Tasks written
 * before it start node.exe directly, which keeps a console window open on
 * the owner's screen for the daemon's whole life. Called when the daemon
 * starts: the task is re-registered with the same launch argv, so it takes
 * effect from the next sign-in, and nothing else about it changes. Quiet and
 * best effort; false when there was nothing to do or it couldn't be done.
 */
export function refreshWindowsTaskIfOutdated(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    if (getWindowsServiceMode() !== 'task') return false;
    const home = getMercuryHome();
    const xmlPath = join(home, WIN_TASK_XML_FILE);
    if (!existsSync(xmlPath)) return false;
    const xml = readTaskXmlFile(xmlPath);
    if (isHiddenWindowsTaskXml(xml)) return false;
    const launchArgs = parseWindowsTaskXml(xml);
    if (launchArgs.length === 0) return false;
    const next = buildWindowsTaskXml(launchArgs, { workingDirectory: homedir(), userId: windowsUserId(), logFile: join(home, 'daemon.log') });
    writeFileSync(xmlPath, encodeWindowsTaskXml(next));
    execSync(`schtasks /create /tn "${WIN_TASK_NAME}" /xml "${xmlPath}" /f`, { stdio: 'pipe', shell: 'cmd.exe', windowsHide: true });
    logger.info('Logon task updated: Mercury now starts with a hidden window from the next sign-in');
    return true;
  } catch (err) {
    logger.debug({ err: errorText(err) }, 'Logon task refresh skipped');
    return false;
  }
}
