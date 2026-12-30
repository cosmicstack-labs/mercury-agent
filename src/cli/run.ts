/**
 * `mercury run "<task>"` — one task, no questions, then exit (ADR-056).
 *
 * For scripts and benchmark harnesses. The agent is built the way the eval
 * runner builds it (src/eval/runner.ts mirrors runAgent in src/index.ts):
 * the production Agent, ProviderRegistry, CapabilityRegistry, sessions and
 * memory stores, here with the owner's real config, providers and tools,
 * behind a plain stdout channel. Nothing else starts: no daemon, web server,
 * bots, chat channels, plugins, MCP servers, scheduler loop, Ink TUI or
 * update check. It works next to a running daemon: it never registers as
 * the runtime, and its chat and work ledger live in a temporary folder, so
 * neither process overwrites or resumes the other's work.
 *
 * Output: the answer on stdout; progress and tool activity on stderr.
 */
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Tool } from 'ai';
import { Agent } from '../core/agent.js';
import { Scheduler } from '../core/scheduler.js';
import { WorkLedger } from '../core/work-ledger.js';
import { STEPS_PAUSED_BANNER, VERIFICATION_FAILED_BANNER, WORK_NOT_STARTED_BANNER } from '../core/completion-verdict.js';
import { summarizeToolArgs } from '../core/context-window.js';
import { CapabilityRegistry } from '../capabilities/registry.js';
import { BaseChannel } from '../channels/base.js';
import type { ChannelRegistry } from '../channels/registry.js';
import { ProviderRegistry } from '../providers/registry.js';
import { SessionRepository } from '../sessions/repository.js';
import { SkillLoader } from '../skills/loader.js';
import { Identity } from '../soul/identity.js';
import { ShortTermMemory, LongTermMemory, EpisodicMemory } from '../memory/store.js';
import type { ChannelMessage, ChannelType } from '../types/channel.js';
import { loadConfig, parsePositiveInt, type MercuryConfig } from '../utils/config.js';
import { getManual } from '../utils/manual.js';
import { TokenBudget, type TokenLogEntry } from '../utils/tokens.js';
import { TrajectoryRecorder, type ObservedStep } from './trajectory.js';

export type RunPermissionMode = 'allow-all' | 'auto' | 'ask-me';
export const RUN_PERMISSION_MODES: readonly RunPermissionMode[] = ['allow-all', 'auto', 'ask-me'];
/** The owner's call (2026-12-30): a headless run does the work without asking. */
export const DEFAULT_RUN_PERMISSION_MODE: RunPermissionMode = 'allow-all';

export const EXIT = {
  ok: 0,
  /** The task failed: provider error, tool failure the agent gave up on. */
  failed: 1,
  /** Bad flags, no prompt, no provider, Ask Me without a terminal. */
  usage: 2,
  /** The task stopped before it was done (step budget, a check that did not pass, stopped). */
  incomplete: 3,
  timeout: 124,
  interrupted: 130,
} as const;

export type ExitReason = 'completed' | 'paused' | 'failed' | 'stopped' | 'timeout' | 'interrupted' | 'usage';

const EXIT_FOR: Record<ExitReason, number> = {
  completed: EXIT.ok,
  failed: EXIT.failed,
  paused: EXIT.incomplete,
  stopped: EXIT.incomplete,
  timeout: EXIT.timeout,
  interrupted: EXIT.interrupted,
  usage: EXIT.usage,
};

export function exitCodeFor(reason: ExitReason): number {
  return EXIT_FOR[reason];
}

export class RunUsageError extends Error {}

/** --permissions beats MERCURY_PERMISSIONS beats the default (allow-all). */
export function resolvePermissionMode(flag: string | undefined, env: NodeJS.ProcessEnv = process.env): RunPermissionMode {
  const fromFlag = flag?.trim();
  const fromEnv = env.MERCURY_PERMISSIONS?.trim();
  const value = fromFlag || fromEnv;
  if (!value) return DEFAULT_RUN_PERMISSION_MODE;
  const mode = value.toLowerCase();
  if ((RUN_PERMISSION_MODES as readonly string[]).includes(mode)) return mode as RunPermissionMode;
  const source = fromFlag ? '--permissions' : 'MERCURY_PERMISSIONS';
  throw new RunUsageError(`${source} must be one of ${RUN_PERMISSION_MODES.join(', ')} (got "${value}")`);
}

/** Ask Me needs someone at a terminal: refuse before starting when there is none. */
export function assertCanAsk(mode: RunPermissionMode, tty: { stdin: boolean; stderr: boolean }): void {
  if (mode !== 'ask-me') return;
  if (!tty.stdin || !tty.stderr) {
    throw new RunUsageError('--permissions ask-me needs a terminal to ask on, and stdin or stderr is not one. Use --permissions auto or allow-all for unattended runs.');
  }
}

/** A whole number above zero, or undefined when the flag was not given. */
export function parseCountFlag(name: string, value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = parsePositiveInt(value);
  if (n === undefined) throw new RunUsageError(`${name} must be a whole number above zero (got "${value}")`);
  return n;
}

export interface RunOptions {
  cwd?: string;
  json?: boolean;
  permissions?: string;
  maxSteps?: string | number;
  timeout?: string | number;
  maxOutputTokens?: string | number;
  contextWindow?: string | number;
  /** Write the run as an ATIF trajectory (JSON) to this file. */
  trajectory?: string;
}

export interface RunResult {
  ok: boolean;
  answer: string;
  provider: string | null;
  model: string | null;
  tokens: { input: number; output: number };
  durationMs: number;
  exitReason: ExitReason;
  /** Why it failed, when it did. */
  error?: string;
}

interface Writer { write(text: string): unknown }

export interface RunIO {
  stdout: Writer;
  stderr: Writer;
  stdin: NodeJS.ReadableStream & { isTTY?: boolean };
  stdinIsTTY: boolean;
  stderrIsTTY: boolean;
  /** Ask Me: one line from the person at the terminal. */
  askLine: (question: string) => Promise<string>;
}

export interface RunDeps {
  io?: Partial<RunIO>;
  env?: NodeJS.ProcessEnv;
  loadConfig?: () => MercuryConfig;
  /** Providers for the run (tests pass scripted ones); default: the owner's configured providers. */
  createProviders?: (config: MercuryConfig) => Promise<ProviderRegistry>;
  /** Aborts the run as if interrupted (Ctrl+C). */
  signal?: AbortSignal;
  /** Mercury's version, for the trajectory's agent info. */
  version?: string;
  /** The trajectory's clock (tests). */
  now?: () => Date;
}

function terminalAsk(stdin: NodeJS.ReadableStream, stderr: NodeJS.WritableStream): (question: string) => Promise<string> {
  return (question) => new Promise((resolveAnswer) => {
    const rl = createInterface({ input: stdin, output: stderr, terminal: true });
    rl.question(question, (answer) => { rl.close(); resolveAnswer(answer); });
  });
}

function defaultIO(): RunIO {
  return {
    stdout: process.stdout,
    stderr: process.stderr,
    stdin: process.stdin,
    stdinIsTTY: !!process.stdin.isTTY,
    stderrIsTTY: !!process.stderr.isTTY,
    askLine: terminalAsk(process.stdin, process.stderr),
  };
}

/** The task text: the arguments, or stdin when the argument is `-` or absent and stdin is piped. */
export async function readPrompt(args: string[] | string | undefined, io: Pick<RunIO, 'stdin' | 'stdinIsTTY'>): Promise<string> {
  const joined = (Array.isArray(args) ? args.join(' ') : args ?? '').trim();
  if (joined && joined !== '-') return joined;
  if (joined === '-' || !io.stdinIsTTY) {
    let text = '';
    for await (const chunk of io.stdin) text += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8');
    if (text.trim()) return text.trim();
  }
  throw new RunUsageError('No task given. Use: mercury run "<task>"  (or pipe the task in: echo "<task>" | mercury run -)');
}

const RUN_CHANNEL_ID = 'cli';

/** First line, one line, short: what stderr shows of a message. */
function oneLine(text: string, max = 200): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * The run's only channel: type `cli`, plain delivery (no status card, no
 * deferred answers). Everything it is given is kept; short notices go to
 * stderr as they come. The answer itself is read from the session at the end.
 */
class RunChannel extends BaseChannel {
  readonly type: ChannelType = 'cli';
  readonly delivered: string[] = [];

  constructor(
    private readonly log: (line: string) => void,
    /** A sent message is held back one line, so the answer is not repeated on stderr. */
    private readonly hold: (line: string, text: string) => void,
    private readonly continueAnswer: (question: string) => Promise<boolean>,
  ) {
    super();
  }

  inject(message: ChannelMessage): void {
    this.emit(message);
  }

  async start(): Promise<void> { this.ready = true; }
  async stop(): Promise<void> { this.ready = false; }

  async send(content: string): Promise<void> {
    if (!content.trim()) return;
    this.delivered.push(content);
    this.hold(`· ${oneLine(content)}`, content);
  }

  async sendFile(filePath: string): Promise<void> {
    this.log(`· file: ${filePath}`);
  }

  async stream(content: AsyncIterable<string>): Promise<string> {
    let full = '';
    for await (const chunk of content) full += chunk;
    if (full.trim()) this.delivered.push(full);
    return full;
  }

  async typing(): Promise<void> {}

  async askToContinue(question: string): Promise<boolean> {
    return this.continueAnswer(question);
  }
}

/** The part of ChannelRegistry the Agent uses, with the one run channel (the real one always starts the Ink TUI). */
class RunChannelRegistry {
  private incoming?: (msg: ChannelMessage) => void;

  constructor(private readonly channel: RunChannel) {
    channel.onMessage((msg) => this.incoming?.(msg));
  }

  get(type: ChannelType): BaseChannel | undefined {
    return type === 'cli' ? this.channel : undefined;
  }

  getChannelForMessage(message: ChannelMessage): BaseChannel | undefined {
    return message.channelType === 'cli' ? this.channel : undefined;
  }

  getCliChannel(): undefined { return undefined; }
  async startAll(): Promise<void> { await this.channel.start(); }
  async stopAll(): Promise<void> { await this.channel.stop(); }
  getActiveChannels(): ChannelType[] { return this.channel.isReady() ? ['cli'] : []; }
  getNotificationChannel(): BaseChannel | undefined { return this.channel; }
  onIncomingMessage(handler: (msg: ChannelMessage) => void): void { this.incoming = handler; }
  register(): void {}
  unregister(): void {}
}

const REFUSAL = /permission denied|fail-closed|user denied|not done:|not run:|blocked:|blocked by|refused|needs (?:you|the owner) to approve|requires approval/i;

/** The first line of a tool result that says a permission check refused the call. */
function refusalIn(output: unknown): string | null {
  let text: string;
  if (typeof output === 'string') text = output;
  else {
    try { text = JSON.stringify(output ?? ''); } catch { return null; }
  }
  const line = text.split('\n').find((l) => REFUSAL.test(l));
  return line ? oneLine(line, 200) : null;
}

/** Real tools, with one stderr line per call (and one more when a permission check refused it). */
class RunCapabilityRegistry extends CapabilityRegistry {
  log: (line: string) => void = () => {};
  private readonly wrapped = new WeakMap<Tool, Tool>();

  private wrapAll(tools: Record<string, Tool>): Record<string, Tool> {
    const out: Record<string, Tool> = {};
    for (const [name, base] of Object.entries(tools)) out[name] = this.wrap(name, base);
    return out;
  }

  private wrap(name: string, base: Tool): Tool {
    const cached = this.wrapped.get(base);
    if (cached) return cached;
    const execute = base.execute;
    if (!execute) return base;
    const wrapped = {
      ...base,
      execute: async (input: unknown, options: unknown) => {
        const args = summarizeToolArgs(input);
        this.log(`→ ${name}${args ? ` ${args}` : ''}`);
        const output = await (execute as (i: unknown, o: unknown) => unknown)(input, options);
        const refusal = refusalIn(output);
        if (refusal) this.log(`  ✗ ${refusal}`);
        return output;
      },
    } as Tool;
    this.wrapped.set(base, wrapped);
    return wrapped;
  }

  override getTools(): Record<string, Tool> {
    return this.wrapAll(super.getTools());
  }

  override getPlanTools(): Record<string, Tool> {
    return this.wrapAll(super.getPlanTools());
  }
}

/** Counts every model call of the run; the daily budget never stops it (ADR-056). */
class RunTokenBudget extends TokenBudget {
  input = 0;
  output = 0;

  override recordUsage(entry: Omit<TokenLogEntry, 'timestamp'>): void {
    this.input += Number(entry.inputTokens) || 0;
    this.output += Number(entry.outputTokens) || 0;
    super.recordUsage(entry);
  }
}

function pausedBy(text: string): boolean {
  return text.includes(STEPS_PAUSED_BANNER) || text.includes(WORK_NOT_STARTED_BANNER) || text.includes(VERIFICATION_FAILED_BANNER);
}

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/**
 * Run one task and return its result. Never throws for a task that failed;
 * throws RunUsageError for bad input found before the agent starts.
 * With --trajectory, the trajectory is written even when the run throws.
 */
export async function runHeadless(promptArgs: string[] | string | undefined, opts: RunOptions = {}, deps: RunDeps = {}): Promise<RunResult> {
  const started = Date.now();
  const trajectory: { recorder: TrajectoryRecorder | null } = { recorder: null };
  try {
    return await runOnce(promptArgs, opts, deps, started, trajectory);
  } catch (err) {
    if (trajectory.recorder) {
      const error = err instanceof Error ? err.message : String(err);
      try {
        trajectory.recorder.finish({ answer: '', ok: false, exitReason: 'failed', error, durationMs: Date.now() - started });
      } catch { /* the run's own error is the one to report */ }
    }
    throw err;
  }
}

/** A trajectory path that can be written: not a folder. Relative paths are from where mercury was started, not --cwd. */
export function resolveTrajectoryPath(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!value.trim()) throw new RunUsageError('--trajectory needs a file path');
  const path = resolve(value);
  if (existsSync(path) && statSync(path).isDirectory()) throw new RunUsageError(`--trajectory: ${path} is a folder; give a file path such as ${join(path, 'trajectory.json')}`);
  return path;
}

async function runOnce(
  promptArgs: string[] | string | undefined,
  opts: RunOptions,
  deps: RunDeps,
  started: number,
  trajectory: { recorder: TrajectoryRecorder | null },
): Promise<RunResult> {
  const io: RunIO = { ...defaultIO(), ...deps.io } as RunIO;
  const env = deps.env ?? process.env;
  // stderr: one line per event. The latest sent message waits until the next
  // line, and is dropped at the end when it is the answer (stdout has it).
  const pending: { held: { line: string; text: string } | null } = { held: null };
  const flush = () => {
    if (pending.held) io.stderr.write(`${pending.held.line}\n`);
    pending.held = null;
  };
  const log = (line: string) => { flush(); io.stderr.write(`${line}\n`); };
  const hold = (line: string, text: string) => { flush(); pending.held = { line, text }; };

  // Everything that can be wrong with the request is checked before anything starts.
  const mode = resolvePermissionMode(opts.permissions, env);
  assertCanAsk(mode, { stdin: io.stdinIsTTY, stderr: io.stderrIsTTY });
  const maxSteps = parseCountFlag('--max-steps', opts.maxSteps);
  const timeoutSeconds = parseCountFlag('--timeout', opts.timeout);
  const maxOutputTokens = parseCountFlag('--max-output-tokens', opts.maxOutputTokens);
  const contextWindow = parseCountFlag('--context-window', opts.contextWindow);
  const cwd = resolve(opts.cwd ?? process.cwd());
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new RunUsageError(`--cwd: ${cwd} is not a folder`);
  const trajectoryPath = resolveTrajectoryPath(opts.trajectory);
  const argText = (Array.isArray(promptArgs) ? promptArgs.join(' ') : promptArgs ?? '').trim();
  if (mode === 'ask-me' && (argText === '' || argText === '-')) {
    throw new RunUsageError('With --permissions ask-me the terminal is needed for questions: give the task as an argument, not on stdin.');
  }
  const prompt = await readPrompt(promptArgs, io);

  const config = (deps.loadConfig ?? loadConfig)();
  config.modelLimits = {
    ...(config.modelLimits ?? {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
  };

  let providers: ProviderRegistry;
  if (deps.createProviders) {
    providers = await deps.createProviders(config);
  } else {
    const { initCloudTokenStore } = await import('../cloud/token-store.js');
    const cloudTokenStore = config.cloud.enabled && config.cloud.jwt && config.cloud.agentId ? initCloudTokenStore(config) : null;
    providers = await ProviderRegistry.create(config, cloudTokenStore);
  }
  if (!providers.hasProviders()) {
    throw new RunUsageError('No model provider is set up. Set OPENAI_COMPAT_BASE_URL, OPENAI_COMPAT_API_KEY and OPENAI_COMPAT_MODEL in ~/.mercury/.env, or run `mercury doctor`.');
  }

  // A daily budget must not stop a run partway: 0 means no ceiling. Only the
  // budget object sees it; the owner's saved budget is untouched.
  const tokenBudget = new RunTokenBudget({ ...config, tokens: { ...config.tokens, dailyBudget: 0 } });

  // This run's chat and work ledger: its own, never the daemon's.
  const scratch = mkdtempSync(join(tmpdir(), 'mercury-run-'));
  const sessions = new SessionRepository({ rootDir: join(scratch, 'sessions'), autoMigrate: false });

  const skillLoader = new SkillLoader();
  const skills = skillLoader.discover();
  const scheduler = new Scheduler(config);
  const capabilities = new RunCapabilityRegistry(skillLoader, scheduler, tokenBudget);
  capabilities.log = log;
  capabilities.setChatCommandContext({
    toolNames: () => capabilities.getToolNames(),
    skillNames: () => skills.map((s) => s.name),
    config: () => config,
    tokenBudget: () => tokenBudget,
    manual: () => getManual(),
    memorySummary: () => ({ total: 0, subconsciousTotal: 0, byType: {}, learningPaused: false }),
    memoryRecent: () => [],
    memorySearch: () => [],
    memorySetLearningPaused: () => {},
    memoryClear: () => 0,
    memoryGetSubconscious: () => [],
    memoryIsShareLearning: () => false,
    memorySetShareLearning: () => {},
  });
  if (env.GITHUB_TOKEN) {
    const { setGitHubToken } = await import('../utils/github.js');
    setGitHubToken(env.GITHUB_TOKEN);
  }
  capabilities.registerAll();
  capabilities.setGlobalCwd(cwd);
  capabilities.setCwd(cwd);
  capabilities.permissions.addTempScope(cwd, true, true);

  // Permissions for this run only; nothing is saved (permission-mode.json is never written).
  // In allow-all and auto there is nobody to ask: whatever would ask is
  // refused, including the floors that ask even under Allow All (reading
  // ~/.mercury/.env, the prompt-injection guard). Auto is fail-closed, as
  // for unattended bots: granted scopes (the task's folder) and safe
  // commands run, everything else is refused.
  const refusals: string[] = [];
  let askQueue: Promise<unknown> = Promise.resolve();
  if (mode === 'ask-me') {
    capabilities.permissions.onAsk((question: string) => {
      const answer = askQueue.then(async () => {
        io.stderr.write(`\n? ${question}\n`);
        const reply = (await io.askLine('  Allow? [y]es / [n]o / [a]lways: ')).trim().toLowerCase();
        return reply === 'a' || reply === 'always' ? 'always' : reply === 'y' || reply === 'yes' ? 'yes' : 'no';
      });
      askQueue = answer.catch(() => undefined);
      return answer;
    });
  } else {
    if (mode === 'allow-all') capabilities.permissions.setAllowAll(true);
    else capabilities.permissions.setFailClosed(true);
    capabilities.permissions.onAsk(async (question: string) => {
      const what = oneLine(question, 160);
      refusals.push(what);
      log(`✗ refused (--permissions ${mode}, nobody to ask): ${what}`);
      return 'no';
    });
  }

  const channel = new RunChannel(log, hold, async (question) => {
    if (mode !== 'ask-me') {
      log(`✗ not continued (--permissions ${mode}, nobody to ask): ${oneLine(question, 160)}`);
      return false;
    }
    const reply = (await io.askLine(`\n? ${oneLine(question, 400)}\n  Continue? [y]es / [n]o: `)).trim().toLowerCase();
    return reply === 'y' || reply === 'yes';
  });
  const registry = new RunChannelRegistry(channel);

  const agent = new Agent(
    config,
    providers,
    new Identity(),
    new ShortTermMemory(config),
    new LongTermMemory(config),
    new EpisodicMemory(config),
    // No second brain: a one-shot task neither reads nor writes the owner's memories.
    null,
    registry as unknown as ChannelRegistry,
    tokenBudget,
    capabilities,
    scheduler,
    sessions,
  );
  const ledger = new WorkLedger({ filePath: join(scratch, 'work-ledger.json') });
  agent.useWorkLedger(ledger);
  agent.setSkillLoader(skillLoader);
  // Not the runtime owner: no scheduler heartbeat, no recovery of other work, no suggestions.
  agent.terminalOnly = true;
  agent.headless = true;
  agent.permissionModeOverride = mode;
  if (maxSteps !== undefined) agent.maxSteps = maxSteps;

  const provider = providers.getDefault();
  log(`mercury run · ${provider.name} · ${provider.getModel()} · ${cwd} · permissions ${mode}`);

  const runId = `run-${process.pid}-${Date.now().toString(36)}`;
  const recorder = trajectoryPath
    ? new TrajectoryRecorder(trajectoryPath, {
      version: deps.version ?? 'unknown',
      modelName: provider.getModel(),
      sessionId: runId,
      extra: { provider: provider.name, permissions: mode },
    }, deps.now)
    : null;
  if (recorder) {
    trajectory.recorder = recorder;
    recorder.user(prompt, deps.now?.() ?? new Date(started));
    agent.stepObserver = (step, by) => recorder.agentStep(step as ObservedStep, by);
  }

  await agent.birth();
  await agent.wake();

  const message: ChannelMessage = {
    id: runId,
    channelId: RUN_CHANNEL_ID,
    channelType: 'cli',
    senderId: 'owner',
    content: prompt,
    timestamp: Date.now(),
  };
  const workKey = `channel:cli:${message.id}`;

  // Set from a timer or a signal (an object, so the checks below see the change).
  const halt: { by: 'timeout' | 'interrupted' | null } = { by: null };
  const stop = async (why: 'timeout' | 'interrupted') => {
    if (halt.by) return;
    halt.by = why;
    log(why === 'timeout' ? `✗ timed out after ${timeoutSeconds}s; stopping` : '✗ interrupted; stopping');
    try { await agent.stopAllWork('stopped'); } catch { /* best effort */ }
  };
  const timer = timeoutSeconds ? setTimeout(() => { void stop('timeout'); }, timeoutSeconds * 1000) : null;
  const onAbort = () => { void stop('interrupted'); };
  deps.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    channel.inject(message);
    // Done when no turn runs or waits, and the work is not waiting for an
    // automatic retry (a retry timer re-queues it in this process).
    // Once stopped, wait at most 10 s for the turn to wind down.
    let settled = 0;
    let giveUpAt = Infinity;
    while (settled < 3) {
      await sleep(50);
      const entry = ledger.get(workKey);
      const waiting = entry?.status === 'queued' || entry?.status === 'running';
      settled = agent.isIdle() && (!waiting || halt.by) ? settled + 1 : 0;
      if (halt.by && giveUpAt === Infinity) giveUpAt = Date.now() + 10_000;
      if (Date.now() > giveUpAt) break;
    }
  } finally {
    if (timer) clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onAbort);
  }

  const entry = ledger.get(workKey);
  // The run has its own session store, so every reply in it is this task's.
  const replies = sessions.list().flatMap((s) => s.messages).filter((m) => m.role === 'assistant' && m.kind === 'message');
  const answerMessage = replies.at(-1);
  const meta = (answerMessage?.metadata ?? {}) as Record<string, unknown>;
  const lastDelivered = channel.delivered.at(-1) ?? '';
  const answer = (answerMessage?.content ?? entry?.finalResponse ?? lastDelivered).trim();
  if (pending.held?.text.trim() === answer) pending.held = null;
  flush();

  let exitReason: ExitReason;
  if (halt.by) exitReason = halt.by;
  else if (entry?.status === 'completed' && answerMessage) exitReason = pausedBy(answer) ? 'paused' : 'completed';
  else if (entry?.status === 'paused') exitReason = 'paused';
  else if (entry?.status === 'cancelled') exitReason = 'stopped';
  else exitReason = pausedBy(answer) ? 'paused' : 'failed';

  try { await agent.sleep(); } catch { /* best effort */ }
  try { rmSync(scratch, { recursive: true, force: true }); } catch { /* temp folder */ }

  const ok = exitReason === 'completed';
  const result: RunResult = {
    ok,
    answer,
    provider: typeof meta.provider === 'string' ? meta.provider : provider.name,
    model: typeof meta.model === 'string' ? meta.model : provider.getModel(),
    tokens: { input: tokenBudget.input, output: tokenBudget.output },
    durationMs: Date.now() - started,
    exitReason,
  };
  if (!ok) {
    result.error = exitReason === 'timeout' ? `Stopped after the ${timeoutSeconds}s timeout.`
      : exitReason === 'interrupted' ? 'Interrupted.'
        : entry?.error || oneLine(answer, 400) || 'The task ended without an answer.';
    if (refusals.length) result.error += ` Refused without asking: ${refusals.slice(0, 5).join('; ')}`;
  }
  if (recorder) {
    trajectory.recorder = null; // written here; the caller's error path must not write it again
    try {
      recorder.finish({ answer, ok, exitReason, error: result.error, durationMs: result.durationMs, runTokens: result.tokens });
    } catch (err) {
      io.stderr.write(`✗ could not write the trajectory to ${trajectoryPath}: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
  return result;
}

function writeAndWait(stream: NodeJS.WritableStream, text: string): Promise<void> {
  return new Promise((done) => { stream.write(text, () => done()); });
}

/** The `mercury run` command: prints the result and returns the exit code. */
export async function runCommand(promptArgs: string[] | undefined, opts: RunOptions, version?: string): Promise<number> {
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigint);
  const started = Date.now();
  let result: RunResult;
  try {
    result = await runHeadless(promptArgs, opts, { signal: controller.signal, version });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const exitReason: ExitReason = err instanceof RunUsageError ? 'usage' : 'failed';
    result = { ok: false, answer: '', provider: null, model: null, tokens: { input: 0, output: 0 }, durationMs: Date.now() - started, exitReason, error: message };
  } finally {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigint);
  }
  if (opts.json) await writeAndWait(process.stdout, `${JSON.stringify(result)}\n`);
  else if (result.ok) await writeAndWait(process.stdout, `${result.answer}\n`);
  else await writeAndWait(process.stderr, `✗ ${result.exitReason}: ${result.error ?? 'no answer'}\n`);
  return exitCodeFor(result.exitReason);
}
