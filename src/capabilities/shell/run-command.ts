import { tool, zodSchema } from 'ai';
import { z } from 'zod';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { splitShellSegments, type PermissionManager } from '../permissions.js';
import { recordCommand } from '../../undo/shell-targets.js';
import { redactSecrets } from '../../utils/redact.js';
import { logger } from '../../utils/logger.js';
import { pulseProgress, TOOL_PULSE_INTERVAL_MS } from '../../core/progress-pulse.js';
import { planArgvExecution, minimalEnv, type ArgvPlan } from './argv-lane.js';
import { killProcessTree, processTreeAlive, processTreeSpawnOptions, trackProcessTree, untrackProcessTree } from './process-tree.js';
import { withMercuryGwsOnPath } from '../../google/gws-binary.js';
import { commandShell, shellNote } from './windows-shell.js';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_BUFFER = 1024 * 1024;
/** Bound echoed stdout so per-step conversation clones stay small. */
const MAX_OUTPUT_CHARS = 64 * 1024;
const SIGTERM_GRACE_MS = 5_000;

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  /** The agent loop was aborted (user interrupt, watchdog) while the command ran. */
  aborted: boolean;
}

interface ExecOptions {
  /** Abort from the agent loop; the child is terminated when it fires. */
  signal?: AbortSignal;
  /** Called on output and periodically while the child is alive. */
  onActivity?: () => void;
}

/**
 * Approval-lane executor: runs the exact string the user approved through
 * the platform shell.
 */
export function executeCommand(command: string, cwd: string, timeoutMs: number, options: ExecOptions = {}): Promise<ExecResult> {
  const env = shellEnv();
  return superviseChild(() => spawn(command, [], {
    cwd,
    env: withMercuryGwsOnPath(env) ?? env,
    // Git Bash on Windows when installed (see windows-shell.ts), else the platform shell.
    shell: commandShell(),
    stdio: ['pipe', 'pipe', 'pipe'],
    // Windows: no console window per command. Mercury usually runs without
    // one (a detached daemon, or behind Desktop), and a console program
    // started from such a process gets a new visible window of its own.
    windowsHide: true,
    // Its own process group, so a stop ends everything it started.
    ...processTreeSpawnOptions(),
  }), timeoutMs, options);
}

/**
 * The approval lane's environment: the owner's, with the Node that runs
 * Mercury first on PATH. A service PATH often lists an old system Node
 * (/usr/local/bin) before a newer one, so `node`, `npx` and every Node CLI
 * (`hyperframes`, needing Node 22) ran on Node 18 and refused, and the
 * model went round the failure instead of doing the task. Not when Mercury
 * runs as a standalone binary (its executable isn't a Node).
 */
export function shellEnv(source: NodeJS.ProcessEnv = process.env, execPath: string = process.execPath, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const exe = basename(execPath).toLowerCase();
  if (exe !== 'node' && exe !== 'node.exe') return source;
  const sep = platform === 'win32' ? ';' : ':';
  const own = dirname(execPath);
  const rest = (source.PATH ?? source.Path ?? '').split(sep).filter((d) => d && d !== own);
  return { ...source, PATH: [own, ...rest].join(sep) };
}

/**
 * Argv-lane executor: `execFile(absBinary, args)` with no shell and a
 * minimal environment (pinned PATH, no secrets). Used only for commands the
 * argv lane auto-approved.
 */
export function executeArgv(file: string, args: readonly string[], cwd: string, timeoutMs: number, options: ExecOptions = {}): Promise<ExecResult> {
  return superviseChild(() => execFile(file, [...args], {
    cwd,
    env: minimalEnv(),
    shell: false,
    windowsHide: true,
    ...processTreeSpawnOptions(),
    // Output is bounded by the stream handlers below; execFile's own buffer
    // limit would kill a long but legitimate listing.
    maxBuffer: Number.MAX_SAFE_INTEGER,
  }, () => { /* results are collected from the streams */ }), timeoutMs, options);
}

function superviseChild(start: () => ChildProcess, timeoutMs: number, options: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let sigkillHandle: ReturnType<typeof setTimeout> | undefined;
    let pulseHandle: ReturnType<typeof setInterval> | undefined;
    const { signal, onActivity } = options;

    let child: ChildProcess;
    try {
      child = start();
    } catch (err: any) {
      resolve({ stdout: '', stderr: `Process error: ${err?.message ?? String(err)}`, exitCode: null, timedOut: false, aborted: false });
      return;
    }

    trackProcessTree(child);
    const onAbort = () => terminate('abort');

    const finish = (exitCode: number | null, timedOut: boolean, aborted = false) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      // NOT the SIGKILL timer: a terminated tree still gets its escalation.
      if (pulseHandle) clearInterval(pulseHandle);
      signal?.removeEventListener('abort', onAbort);
      if (!sigkillHandle) untrackProcessTree(child);
      resolve({ stdout, stderr, exitCode, timedOut, aborted });
    };

    // SIGTERM to the whole tree, then SIGKILL to whatever of it is still
    // alive after a grace period (ADR-038). Used for the tool's own timeout
    // and for an abort from the agent loop (the owner's Stop). Killing only
    // the shell used to leave `npm run build` and friends running.
    const terminate = (reason: 'timeout' | 'abort') => {
      if (settled) return;
      killProcessTree(child, 'SIGTERM');
      sigkillHandle = setTimeout(() => {
        if (processTreeAlive(child)) killProcessTree(child, 'SIGKILL');
        untrackProcessTree(child);
      }, SIGTERM_GRACE_MS);
      sigkillHandle.unref?.();
      finish(null, reason === 'timeout', reason === 'abort');
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      onActivity?.();
      if (stdout.length < MAX_BUFFER) {
        stdout += chunk.toString();
        if (stdout.length > MAX_BUFFER) {
          stdout = stdout.slice(stdout.length - MAX_BUFFER);
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      onActivity?.();
      if (stderr.length < MAX_BUFFER) {
        stderr += chunk.toString();
        if (stderr.length > MAX_BUFFER) {
          stderr = stderr.slice(stderr.length - MAX_BUFFER);
        }
      }
    });

    child.on('error', (err) => {
      stderr += `\nProcess error: ${err.message}`;
      finish(null, false);
    });

    child.on('exit', (code) => {
      finish(code, false);
    });

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    // A quiet build (no output for minutes) is still progress as long as the
    // child is alive and inside its own timeout. Pulse so the stall watchdog
    // does not abort the turn underneath it.
    if (onActivity) {
      pulseHandle = setInterval(onActivity, TOOL_PULSE_INTERVAL_MS);
    }

    if (timeoutMs > 0) {
      timeoutHandle = setTimeout(() => terminate('timeout'), timeoutMs);
    }
  });
}

export function createRunCommandTool(permissions: PermissionManager, getCwd: () => string, setCwd: (dir: string) => boolean | void) {
  return tool({
    description: `Run a shell command in the current working directory. Use the cd tool to change directories first — cd commands within this tool only affect chained commands (e.g., "cd /path && ls"), not subsequent calls.
Blocked commands (sudo, rm -rf /, etc.) are never executed.
Simple read-only commands (ls, cat, grep, find, git status/log/diff, ...) with no pipes, redirection, variables or globs run without asking, executed directly (no shell).
Everything else — including pipelines and && chains — prompts the user for approval before execution.
The optional timeout parameter sets how long (in seconds) the command can run before being killed (default 120, max 600). For very long builds or test suites, set a higher timeout or use /bg to run the command in the background.${shellNote() ? `\n${shellNote()}` : ''}`,
    inputSchema: zodSchema(z.object({
      command: z.string().describe('The shell command to execute'),
      timeout: z.number().min(10).max(600).default(120).optional().describe('Timeout in seconds (default 120, max 600). Increase for long-running commands like builds or test suites.'),
    })),
    execute: async ({ command, timeout }, toolOptions?: { abortSignal?: AbortSignal }) => {
      const cwd = getCwd();
      const check = await permissions.checkShellCommand(command, { cwd });
      if (!check.allowed) {
        return `Error: ${check.reason}`;
      }

      const timeoutMs = (timeout ?? 120) * 1000;

      // Any command the argv lane can express runs through execFile, whichever
      // lane approved it; only commands that need a shell reach one.
      const plan = planArgvExecution(command);
      if (plan?.kind === 'builtin') {
        return runBuiltin(plan, cwd, setCwd);
      }
      if (check.lane === 'argv' && !plan) {
        // Classified for the argv lane but no longer executable that way
        // (e.g. the binary vanished): never fall back to a shell unapproved.
        return 'Error: command could not be executed without a shell; it requires approval.';
      }

      // Undo (ADR-054): keep copies of what this command will change before it runs.
      try { recordCommand(command, cwd, splitShellSegments); } catch (err) { logger.debug({ err }, 'Undo: could not read the command'); }

      try {
        logger.info({ cmd: command, cwd, timeoutMs, lane: plan ? 'argv' : 'shell' }, 'Executing command');
        const execOptions = { signal: toolOptions?.abortSignal, onActivity: pulseProgress };
        const result = plan
          ? await executeArgv(plan.file, plan.args, cwd, timeoutMs, execOptions)
          : await executeCommand(command, cwd, timeoutMs, execOptions);

        if (result.stdout || result.stderr) {
          detectCd(command, cwd, setCwd);
        }

        if (result.aborted) {
          const partial = result.stdout?.trim();
          let msg = '⛔ Command stopped: the turn was interrupted before it finished.';
          if (partial) msg += `\nPartial output:\n${redactSecrets(partial.split('\n').slice(-30).join('\n'))}`;
          return msg;
        }

        if (result.timedOut) {
          const partial = result.stdout?.trim();
          let msg = `⏱ Command timed out after ${timeoutMs / 1000}s.`;
          if (partial) {
            const lines = partial.split('\n');
            const preview = redactSecrets(lines.length > 30 ? lines.slice(-30).join('\n') : partial);
            const boundedPreview = preview.length > MAX_OUTPUT_CHARS
              ? preview.slice(0, MAX_OUTPUT_CHARS) + '\n[Preview truncated]'
              : preview;
            msg += `\nPartial output:\n${boundedPreview}`;
          }
          msg += '\n\nTo run long commands in the background, use /bg <command>.';
          return msg;
        }

        const trimmedOutput = result.stdout?.trim() || '(no output)';
        // Bound the tool result echoed into the LLM conversation: the AI SDK
        // retains per-step conversation clones for every remaining agent
        // step, so unbounded command output compounds into O(N²) heap.
        const boundedOutput = trimmedOutput.length > MAX_OUTPUT_CHARS
          ? trimmedOutput.slice(0, MAX_OUTPUT_CHARS) + `\n\n[Output truncated: showing first ${Math.round(MAX_OUTPUT_CHARS / 1024)}KB of ${Math.round(trimmedOutput.length / 1024)}KB. Re-run with head/tail/grep for specific sections.]`
          : trimmedOutput;
        // Command output can contain environment secrets (env, config files,
        // API responses) — anything echoed into the conversation ends up in
        // session transcripts and logs. Redact before echoing.
        const redactedOutput = redactSecrets(boundedOutput);
        if (result.exitCode !== 0 && result.exitCode !== null) {
          let msg = `Command exited with code ${result.exitCode}`;
          if (redactedOutput && redactedOutput !== '(no output)') msg += `\nOutput: ${redactedOutput}`;
          if (result.stderr?.trim()) msg += `\nError: ${redactSecrets(result.stderr.trim().slice(0, MAX_OUTPUT_CHARS))}`;
          return msg;
        }

        detectCd(command, cwd, setCwd);
        return redactedOutput;
      } catch (err: any) {
        let msg = `Command failed: ${err.message || String(err)}`;
        return msg;
      }
    },
  });
}

/** `cd` in the argv lane: change the tool cwd in-process (it is a shell builtin). */
function runBuiltin(plan: Extract<ArgvPlan, { kind: 'builtin' }>, cwd: string, setCwd: (dir: string) => boolean | void): string {
  const target = plan.argv[1] ?? homedir();
  const resolved = isAbsolute(target) ? resolve(target) : resolve(cwd, target);
  try {
    if (!statSync(resolved).isDirectory()) return `Error: Not a directory: ${resolved}`;
  } catch {
    return `Error: Directory not found: ${resolved}`;
  }
  if (setCwd(resolved) === false) {
    return `Error: you can only change directory inside your own work folders. Use absolute paths to work with ${resolved}.`;
  }
  return `Changed directory to ${resolved}`;
}

function detectCd(command: string, currentCwd: string, setCwd: (dir: string) => boolean | void): void {
  const trimmed = command.trim();

  const cdOnly = trimmed.match(/^cd\s+(.+)$/);
  if (cdOnly) {
    const target = cdOnly[1].replace(/^["']|["']$/g, '').replace(/^~/, homedir());
    const resolved = isAbsolute(target) ? target : resolve(currentCwd, target);
    if (existsSync(resolved)) {
      setCwd(resolved);
    }
    return;
  }

  const cdChain = trimmed.match(/cd\s+(.+?)\s*&&/);
  if (cdChain) {
    const target = cdChain[1].replace(/^["']|["']$/g, '').replace(/^~/, homedir());
    const resolved = isAbsolute(target) ? target : resolve(currentCwd, target);
    if (existsSync(resolved)) {
      setCwd(resolved);
    }
  }
}