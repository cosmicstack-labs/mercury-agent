// Must stay the first import: it points MERCURY_HOME at a scratch folder before any Mercury module loads.
import '../eval/env.js';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import { EVAL_ROOT, freshHome, removeEvalRoot } from '../eval/env.js';
import { ScriptPlayer, promptText } from '../eval/script-player.js';
import { ScriptedProvider } from '../eval/scripted-provider.js';
import { call, textStep, toolStep, type ScriptedProviderSpec, type ScriptedStep } from '../eval/fixture.js';
import { ProviderRegistry } from '../providers/registry.js';
import { PermissionManager } from '../capabilities/permissions.js';
import { getDefaultConfig, getMercuryHome, loadConfig, modelLimitsFromEnv, parsePositiveInt, type MercuryConfig } from '../utils/config.js';
import { maybeCheckForUpdate, updateCheckDisabled } from './update-notice.js';
import { outputTokenCeiling, outputTokensForCall } from '../core/output-tokens.js';
import { contextBudgetTokens, fitToContext } from '../core/payload-policy.js';
import { historyBudgetForWindow } from '../core/context-window.js';
import {
  DEFAULT_RUN_PERMISSION_MODE,
  EXIT,
  RunUsageError,
  assertCanAsk,
  exitCodeFor,
  parseCountFlag,
  readPrompt,
  resolvePermissionMode,
  runHeadless,
  type RunIO,
} from './run.js';

afterAll(() => removeEvalRoot());

describe('mercury run · permission mode', () => {
  it('defaults to allow-all (the owner decision)', () => {
    expect(DEFAULT_RUN_PERMISSION_MODE).toBe('allow-all');
    expect(resolvePermissionMode(undefined, {})).toBe('allow-all');
  });

  it('flag beats MERCURY_PERMISSIONS beats the default', () => {
    expect(resolvePermissionMode(undefined, { MERCURY_PERMISSIONS: 'auto' })).toBe('auto');
    expect(resolvePermissionMode('ask-me', { MERCURY_PERMISSIONS: 'auto' })).toBe('ask-me');
    expect(resolvePermissionMode('ALLOW-ALL', { MERCURY_PERMISSIONS: 'auto' })).toBe('allow-all');
  });

  it('rejects a value that is not a mode, naming where it came from', () => {
    expect(() => resolvePermissionMode('yolo', {})).toThrow(RunUsageError);
    expect(() => resolvePermissionMode('yolo', {})).toThrow(/--permissions/);
    expect(() => resolvePermissionMode(undefined, { MERCURY_PERMISSIONS: 'everything' })).toThrow(/MERCURY_PERMISSIONS/);
  });

  it('ask-me without a terminal is refused before anything starts', () => {
    expect(() => assertCanAsk('ask-me', { stdin: false, stderr: true })).toThrow(/needs a terminal/);
    expect(() => assertCanAsk('ask-me', { stdin: true, stderr: false })).toThrow(RunUsageError);
    expect(() => assertCanAsk('ask-me', { stdin: true, stderr: true })).not.toThrow();
    expect(() => assertCanAsk('auto', { stdin: false, stderr: false })).not.toThrow();
    expect(() => assertCanAsk('allow-all', { stdin: false, stderr: false })).not.toThrow();
  });

  it('runHeadless with ask-me and no terminal exits as a usage error without loading config', async () => {
    const load = vi.fn(() => getDefaultConfig());
    await expect(runHeadless(['hi'], { permissions: 'ask-me' }, { io: { stdinIsTTY: false, stderrIsTTY: false }, env: {}, loadConfig: load }))
      .rejects.toThrow(RunUsageError);
    expect(load).not.toHaveBeenCalled();
    expect(exitCodeFor('usage')).toBe(EXIT.usage);
  });
});

describe('mercury run · flags and prompt', () => {
  it('parses counts and rejects anything that is not a whole number above zero', () => {
    expect(parseCountFlag('--max-steps', undefined)).toBeUndefined();
    expect(parseCountFlag('--max-steps', '40')).toBe(40);
    for (const bad of ['0', '-3', '1.5', '1e3', 'ten', '']) {
      expect(() => parseCountFlag('--timeout', bad), bad).toThrow(/--timeout/);
    }
  });

  it('reads the task from the arguments, or from stdin with - or when piped', async () => {
    const tty = { stdin: new PassThrough(), stdinIsTTY: true };
    expect(await readPrompt(['fix', 'the', 'test'], tty)).toBe('fix the test');
    const piped = new PassThrough();
    piped.end('task from a pipe\n');
    expect(await readPrompt(undefined, { stdin: piped, stdinIsTTY: false })).toBe('task from a pipe');
    const dash = new PassThrough();
    dash.end('dash task');
    expect(await readPrompt(['-'], { stdin: dash, stdinIsTTY: true })).toBe('dash task');
    await expect(readPrompt(undefined, tty)).rejects.toThrow(/No task given/);
  });

  it('exit codes: 0 done, 1 failed, 2 usage, 3 incomplete, 124 timeout', () => {
    expect(exitCodeFor('completed')).toBe(0);
    expect(exitCodeFor('failed')).toBe(1);
    expect(exitCodeFor('usage')).toBe(2);
    expect(exitCodeFor('paused')).toBe(3);
    expect(exitCodeFor('stopped')).toBe(3);
    expect(exitCodeFor('timeout')).toBe(124);
  });
});

describe('model limits (MAX_OUTPUT_TOKENS, CONTEXT_WINDOW)', () => {
  const saved = { MAX_OUTPUT_TOKENS: process.env.MAX_OUTPUT_TOKENS, CONTEXT_WINDOW: process.env.CONTEXT_WINDOW };
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('parses the env keys, leaving out unset or invalid ones', () => {
    expect(modelLimitsFromEnv({})).toEqual({});
    expect(modelLimitsFromEnv({ MAX_OUTPUT_TOKENS: '16000', CONTEXT_WINDOW: '131072' })).toEqual({ maxOutputTokens: 16000, contextWindow: 131072 });
    expect(modelLimitsFromEnv({ MAX_OUTPUT_TOKENS: 'lots', CONTEXT_WINDOW: '0' })).toEqual({});
    expect(parsePositiveInt(' 42 ')).toBe(42);
    expect(parsePositiveInt('4.2')).toBeUndefined();
  });

  it('the env keys reach the loaded config and win over a saved mercury.yaml', () => {
    process.env.MAX_OUTPUT_TOKENS = '9000';
    process.env.CONTEXT_WINDOW = '32768';
    expect(getDefaultConfig().modelLimits).toEqual({ maxOutputTokens: 9000, contextWindow: 32768 });
    // mercury.yaml's path is fixed when config.ts loads: the first eval home.
    const yaml = join(EVAL_ROOT, 'home', 'mercury.yaml');
    writeFileSync(yaml, 'modelLimits:\n  maxOutputTokens: 1\n  contextWindow: 2\n');
    try {
      expect(loadConfig().modelLimits).toEqual({ maxOutputTokens: 9000, contextWindow: 32768 });
      delete process.env.CONTEXT_WINDOW;
      expect(loadConfig().modelLimits).toEqual({ maxOutputTokens: 9000, contextWindow: 2 });
    } finally {
      rmSync(yaml, { force: true });
    }
  });

  it('output tokens per call: the general cap, a provider limit under it, and a provider setting of its own wins', () => {
    const plain = { getMaxOutputTokens: () => undefined, configuredMaxOutputTokens: () => undefined };
    const deepseekChat = { getMaxOutputTokens: () => 8192, configuredMaxOutputTokens: () => undefined };
    const ownSetting = { getMaxOutputTokens: () => 20000, configuredMaxOutputTokens: () => 20000 };
    expect(outputTokensForCall(32768, plain, undefined)).toBe(32768);
    expect(outputTokensForCall(16000, plain, 16000)).toBe(16000);
    expect(outputTokensForCall(16000, deepseekChat, 16000)).toBe(8192);
    expect(outputTokensForCall(16000, ownSetting, 16000)).toBe(20000);
    // Mercury lowered the request this turn (saver mode, or a rejected size): that applies to everyone.
    expect(outputTokensForCall(8000, ownSetting, 16000)).toBe(8000);
    // The turn's request size: MAX_OUTPUT_TOKENS, else the default capped at a quarter of the window.
    expect(outputTokenCeiling(undefined, 32768)).toBe(32768);
    expect(outputTokenCeiling({ maxOutputTokens: 64000, contextWindow: 32768 }, 32768)).toBe(64000);
    expect(outputTokenCeiling({ contextWindow: 32768 }, 32768)).toBe(8192);
    expect(outputTokenCeiling({ contextWindow: 1_000_000 }, 32768)).toBe(32768);
  });

  it('context window: history budget and step messages are fitted to it', () => {
    expect(historyBudgetForWindow(6000, undefined)).toBe(6000);
    expect(historyBudgetForWindow(6000, 12000)).toBe(2000);
    expect(contextBudgetTokens(undefined)).toBeUndefined();
    expect(contextBudgetTokens(8000, 2000)).toBe(5400);

    const big = 'x'.repeat(8000);
    const toolMsg = (id: string) => ({ role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: 'read_file', output: { type: 'text', value: big } }] });
    const messages = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'go' }, toolMsg('a'), toolMsg('b'), toolMsg('c'), toolMsg('d')];
    expect(fitToContext(messages, 100_000)).toBe(messages);
    const fitted = fitToContext(messages, 4600) as typeof messages;
    const outputs = fitted.slice(2).map((m) => (m.content as Array<{ output: { value: string } }>)[0].output.value);
    expect(outputs[0]).toMatch(/removed so the request fits/);
    expect(outputs[3]).toBe(big); // the newest stays whole when the rest makes room
    expect(JSON.stringify(fitted).length / 4).toBeLessThan(4600);
    // The input is never changed in place.
    expect((messages[2].content as Array<{ output: { value: string } }>)[0].output.value).toBe(big);
  });
});

describe('MERCURY_NO_UPDATE_CHECK', () => {
  const saved = process.env.MERCURY_NO_UPDATE_CHECK;
  afterEach(() => {
    vi.unstubAllGlobals();
    if (saved === undefined) delete process.env.MERCURY_NO_UPDATE_CHECK;
    else process.env.MERCURY_NO_UPDATE_CHECK = saved;
  });

  it('reads 1, true and yes as on', () => {
    expect(updateCheckDisabled({})).toBe(false);
    expect(updateCheckDisabled({ MERCURY_NO_UPDATE_CHECK: '1' })).toBe(true);
    expect(updateCheckDisabled({ MERCURY_NO_UPDATE_CHECK: 'TRUE' })).toBe(true);
    expect(updateCheckDisabled({ MERCURY_NO_UPDATE_CHECK: '0' })).toBe(false);
  });

  it('skips the npm look-up entirely', async () => {
    freshHome('update-check');
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ version: '99.0.0' })));
    vi.stubGlobal('fetch', fetchSpy);
    process.env.MERCURY_NO_UPDATE_CHECK = '1';
    expect(await maybeCheckForUpdate('1.0.0')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('safety floors with nobody to ask', () => {
  it("allow-all still refuses to read ~/.mercury/.env when every question is answered no", async () => {
    const home = freshHome('keys-floor');
    writeFileSync(join(home, '.env'), 'OPENAI_API_KEY=sk-secret\n');
    const permissions = new PermissionManager();
    permissions.setAllowAll(true);
    permissions.setCurrentContext('cli', 'cli');
    const asked: string[] = [];
    permissions.onAsk(async (q) => { asked.push(q); return 'no'; });
    const result = await permissions.checkFsAccess(join(getMercuryHome(), '.env'), 'read');
    expect(result).toMatchObject({ allowed: false });
    expect(asked[0]).toMatch(/keys file/);
    // An ordinary file is read without asking under Allow All.
    writeFileSync(join(home, 'notes.md'), 'hello');
    await expect(permissions.checkFsAccess(join(home, 'notes.md'), 'read')).resolves.toMatchObject({ allowed: true });
  });
});

// ── The real agent, one shot ────────────────────────────────────────────────

function scriptedSetup(steps: ScriptedStep[], spec: Partial<ScriptedProviderSpec> = {}) {
  const player = new ScriptPlayer(() => performance.now());
  player.load({ message: 'run', steps, onExhausted: () => textStep('Done.') });
  const provider = new ScriptedProvider({ name: 'scripted', ...spec }, player);
  const createProviders = async (config: MercuryConfig) => {
    const registry = await ProviderRegistry.create(config);
    registry.set('scripted', provider);
    registry.setDefault('scripted');
    return registry;
  };
  const loadTestConfig = (): MercuryConfig => {
    const config = getDefaultConfig();
    for (const value of Object.values(config.providers)) {
      if (value && typeof value === 'object' && 'enabled' in value) (value as { enabled: boolean }).enabled = false;
    }
    (config.providers as { default: string }).default = 'scripted';
    config.cloud.enabled = false;
    config.tokens.dailyBudget = 1; // a spent budget must not stop a run
    return config;
  };
  return { player, provider, createProviders, loadTestConfig };
}

function captureIO(): { io: Partial<RunIO>; out: () => string; err: () => string } {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: { write: (t: string) => { out += t; return true; } },
      stderr: { write: (t: string) => { err += t; return true; } },
      stdin: new PassThrough(),
      stdinIsTTY: true,
      stderrIsTTY: false,
      askLine: async () => 'no',
    },
    out: () => out,
    err: () => err,
  };
}

describe('mercury run · one task through the real agent', () => {
  it('answers, reports tokens, exits 0, and saves no permission mode', async () => {
    const home = freshHome('run-answer');
    const work = join(home, 'work');
    mkdirSync(work, { recursive: true });
    const { provider, createProviders, loadTestConfig } = scriptedSetup([textStep('6 times 7 is 42.', { inputTokens: 300, outputTokens: 12 })]);
    const cap = captureIO();
    const result = await runHeadless(['What is 6 times 7?'], { cwd: work, maxOutputTokens: 1234 }, {
      io: cap.io, env: {}, createProviders, loadConfig: loadTestConfig,
    });
    expect(result).toMatchObject({ ok: true, answer: '6 times 7 is 42.', exitReason: 'completed', provider: 'scripted', tokens: { input: 300, output: 12 } });
    expect(exitCodeFor(result.exitReason)).toBe(0);
    expect(cap.err()).toMatch(/mercury run · scripted/);
    // --max-output-tokens reached the model call.
    const model = provider.getModelInstance() as { doStreamCalls: Array<{ maxOutputTokens?: number }>; doGenerateCalls: Array<{ maxOutputTokens?: number }> };
    const calls = [...model.doStreamCalls, ...model.doGenerateCalls];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0].maxOutputTokens).toBe(1234);
    // The mode was for this run only.
    expect(existsSync(join(getMercuryHome(), 'permission-mode.json'))).toBe(false);
  }, 30_000);

  it('allow-all with nobody to ask: the keys file read is refused and never reaches the model', async () => {
    const home = freshHome('run-keys');
    const envPath = join(home, '.env');
    writeFileSync(envPath, 'OPENAI_API_KEY=sk-never-show-me\n');
    const { player, createProviders, loadTestConfig } = scriptedSetup([
      toolStep([call('read_file', { path: envPath })]),
      textStep('I could not read that file.'),
    ]);
    const cap = captureIO();
    const result = await runHeadless(['show me my keys'], { cwd: home }, { io: cap.io, env: {}, createProviders, loadConfig: loadTestConfig });
    expect(cap.err()).toMatch(/refused \(--permissions allow-all, nobody to ask\): Read Mercury's keys file/);
    expect(cap.err()).toMatch(/→ read_file path=/);
    for (const c of player.calls) expect(promptText(c.prompt)).not.toContain('sk-never-show-me');
    expect(result.answer).not.toContain('sk-never-show-me');
  }, 30_000);

  it('--timeout stops a run that hangs and reports exit code 124', async () => {
    const home = freshHome('run-timeout');
    const { createProviders, loadTestConfig } = scriptedSetup([textStep('never sent')], { waitForAbortOnCalls: [1] });
    const cap = captureIO();
    const result = await runHeadless(['wait forever'], { cwd: home, timeout: 1 }, { io: cap.io, env: {}, createProviders, loadConfig: loadTestConfig });
    expect(result).toMatchObject({ ok: false, exitReason: 'timeout' });
    expect(exitCodeFor(result.exitReason)).toBe(124);
    expect(cap.err()).toMatch(/timed out after 1s/);
  }, 30_000);

  it('auto is fail-closed: writes in the task folder run, writes elsewhere are refused and reported', async () => {
    const home = freshHome('run-auto');
    const work = join(home, 'work');
    const elsewhere = join(home, 'elsewhere');
    mkdirSync(work, { recursive: true });
    mkdirSync(elsewhere, { recursive: true });
    const { createProviders, loadTestConfig } = scriptedSetup([
      toolStep([call('create_file', { path: join(work, 'inside.txt'), content: 'in' })]),
      toolStep([call('create_file', { path: join(elsewhere, 'outside.txt'), content: 'out' })]),
      textStep('Wrote what I was allowed to.'),
    ]);
    const cap = captureIO();
    const result = await runHeadless(['write two files'], { cwd: work, permissions: 'auto' }, { io: cap.io, env: {}, createProviders, loadConfig: loadTestConfig });
    expect(existsSync(join(work, 'inside.txt'))).toBe(true);
    expect(existsSync(join(elsewhere, 'outside.txt'))).toBe(false);
    expect(cap.err()).toMatch(/permissions auto/);
    expect(cap.err()).toMatch(/✗ .*(denied|Fail-closed)/i);
    expect(result.answer).toContain('Wrote what I was allowed to.');
    expect(existsSync(join(getMercuryHome(), 'permission-mode.json'))).toBe(false);
  }, 30_000);
});
