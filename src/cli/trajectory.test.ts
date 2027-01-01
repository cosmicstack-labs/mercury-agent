// Must stay the first import: it points MERCURY_HOME at a scratch folder before any Mercury module loads.
import '../eval/env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import { freshHome, removeEvalRoot } from '../eval/env.js';
import { ScriptPlayer } from '../eval/script-player.js';
import { ScriptedProvider } from '../eval/scripted-provider.js';
import { call, textStep, toolStep, type ScriptedProviderSpec, type ScriptedStep } from '../eval/fixture.js';
import { ProviderRegistry } from '../providers/registry.js';
import { getDefaultConfig, type MercuryConfig } from '../utils/config.js';
import { RunUsageError, resolveTrajectoryPath, runHeadless, type RunIO } from './run.js';
import { ATIF_SCHEMA_VERSION, TrajectoryRecorder } from './trajectory.js';

afterAll(() => removeEvalRoot());

// ── ATIF structure check ────────────────────────────────────────────────────
// Ported from Harbor's pydantic models (harbor 0.24.0, the version the Harness
// Leaderboard pins): src/harbor/models/trajectories/{trajectory,agent,step,
// tool_call,observation,observation_result,metrics,final_metrics}.py.
// Every model there is extra="forbid".

const ATIF_VERSIONS = ['1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8'].map((v) => `ATIF-v${v}`);
type Obj = Record<string, unknown>;

function atifErrors(doc: unknown): string[] {
  const errors: string[] = [];
  const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
  const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  const optional = (o: Obj, key: string, ok: (v: unknown) => boolean, where: string) => {
    if (o[key] !== undefined && o[key] !== null && !ok(o[key])) errors.push(`${where}.${key} has the wrong type`);
  };
  const only = (o: Obj, keys: string[], where: string) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) errors.push(`${where}: unknown field ${k}`);
  };
  const str = (v: unknown) => typeof v === 'string';
  const optObj = (v: unknown) => isObj(v);
  const num = (v: unknown) => typeof v === 'number';
  const ints = (v: unknown) => Array.isArray(v) && v.every(isInt);
  const nums = (v: unknown) => Array.isArray(v) && v.every(num);
  const isoTime = (v: unknown) => str(v) && !Number.isNaN(Date.parse((v as string).replace(/Z$/, '+00:00')));

  if (!isObj(doc)) return ['root is not an object'];
  only(doc, ['schema_version', 'session_id', 'trajectory_id', 'agent', 'steps', 'notes', 'final_metrics', 'continued_trajectory_ref', 'extra', 'subagent_trajectories'], 'root');
  if (doc.schema_version !== undefined && !ATIF_VERSIONS.includes(doc.schema_version as string)) errors.push(`schema_version ${String(doc.schema_version)} is not accepted`);
  for (const k of ['session_id', 'trajectory_id', 'notes', 'continued_trajectory_ref']) optional(doc, k, str, 'root');
  optional(doc, 'extra', optObj, 'root');

  const agent = doc.agent;
  if (!isObj(agent)) errors.push('agent is required');
  else {
    only(agent, ['name', 'version', 'model_name', 'tool_definitions', 'extra'], 'agent');
    if (!str(agent.name)) errors.push('agent.name is required');
    if (!str(agent.version)) errors.push('agent.version is required');
    optional(agent, 'model_name', str, 'agent');
    optional(agent, 'tool_definitions', (v) => Array.isArray(v) && v.every(isObj), 'agent');
    optional(agent, 'extra', optObj, 'agent');
  }

  const steps = doc.steps;
  if (!Array.isArray(steps) || steps.length < 1) errors.push('steps needs at least one step');
  else {
    steps.forEach((step: unknown, i) => {
      const at = `steps[${i}]`;
      if (!isObj(step)) { errors.push(`${at} is not an object`); return; }
      only(step, ['step_id', 'timestamp', 'source', 'model_name', 'reasoning_effort', 'message', 'reasoning_content', 'tool_calls', 'observation', 'metrics', 'is_copied_context', 'llm_call_count', 'extra'], at);
      if (step.step_id !== i + 1) errors.push(`${at}.step_id must be ${i + 1}`);
      if (!['system', 'user', 'agent'].includes(step.source as string)) errors.push(`${at}.source is not system, user or agent`);
      if (!(str(step.message) || Array.isArray(step.message))) errors.push(`${at}.message is required`);
      optional(step, 'timestamp', isoTime, at);
      optional(step, 'model_name', str, at);
      optional(step, 'reasoning_effort', (v) => str(v) || num(v), at);
      optional(step, 'reasoning_content', str, at);
      optional(step, 'is_copied_context', (v) => typeof v === 'boolean', at);
      optional(step, 'llm_call_count', (v) => isInt(v) && (v as number) >= 0, at);
      optional(step, 'extra', optObj, at);
      if (step.source !== 'agent') {
        for (const k of ['model_name', 'reasoning_effort', 'reasoning_content', 'tool_calls', 'metrics']) {
          if (step[k] !== undefined && step[k] !== null) errors.push(`${at}.${k} is only for agent steps`);
        }
      }
      if (step.source === 'agent' && step.llm_call_count === 0 && (step.metrics != null || step.reasoning_content != null)) {
        errors.push(`${at}: llm_call_count 0 cannot carry metrics or reasoning`);
      }
      const callIds = new Set<string>();
      if (step.tool_calls != null) {
        if (!Array.isArray(step.tool_calls)) errors.push(`${at}.tool_calls is not a list`);
        else step.tool_calls.forEach((tc: unknown, j) => {
          const w = `${at}.tool_calls[${j}]`;
          if (!isObj(tc)) { errors.push(`${w} is not an object`); return; }
          only(tc, ['tool_call_id', 'function_name', 'arguments', 'extra'], w);
          if (!str(tc.tool_call_id)) errors.push(`${w}.tool_call_id is required`);
          else callIds.add(tc.tool_call_id as string);
          if (!str(tc.function_name)) errors.push(`${w}.function_name is required`);
          if (!isObj(tc.arguments)) errors.push(`${w}.arguments must be an object`);
          optional(tc, 'extra', optObj, w);
        });
      }
      if (step.observation != null) {
        const obs = step.observation;
        if (!isObj(obs) || !Array.isArray(obs.results)) errors.push(`${at}.observation.results is required`);
        else {
          only(obs, ['results'], `${at}.observation`);
          obs.results.forEach((r: unknown, j) => {
            const w = `${at}.observation.results[${j}]`;
            if (!isObj(r)) { errors.push(`${w} is not an object`); return; }
            only(r, ['source_call_id', 'content', 'subagent_trajectory_ref', 'extra'], w);
            optional(r, 'source_call_id', str, w);
            optional(r, 'content', (v) => str(v) || Array.isArray(v), w);
            optional(r, 'extra', optObj, w);
            if (str(r.source_call_id) && !callIds.has(r.source_call_id as string)) errors.push(`${w}.source_call_id matches no tool call in the step`);
          });
        }
      }
      if (step.metrics != null) {
        const m = step.metrics;
        if (!isObj(m)) errors.push(`${at}.metrics is not an object`);
        else {
          only(m, ['prompt_tokens', 'completion_tokens', 'cached_tokens', 'cost_usd', 'prompt_token_ids', 'completion_token_ids', 'logprobs', 'extra'], `${at}.metrics`);
          for (const k of ['prompt_tokens', 'completion_tokens', 'cached_tokens']) optional(m, k, isInt, `${at}.metrics`);
          optional(m, 'cost_usd', num, `${at}.metrics`);
          optional(m, 'prompt_token_ids', ints, `${at}.metrics`);
          optional(m, 'completion_token_ids', ints, `${at}.metrics`);
          optional(m, 'logprobs', nums, `${at}.metrics`);
          optional(m, 'extra', optObj, `${at}.metrics`);
        }
      }
    });
  }

  if (doc.final_metrics != null) {
    const f = doc.final_metrics;
    if (!isObj(f)) errors.push('final_metrics is not an object');
    else {
      only(f, ['total_prompt_tokens', 'total_completion_tokens', 'total_cached_tokens', 'total_cost_usd', 'total_steps', 'extra'], 'final_metrics');
      for (const k of ['total_prompt_tokens', 'total_completion_tokens', 'total_cached_tokens']) optional(f, k, isInt, 'final_metrics');
      optional(f, 'total_cost_usd', num, 'final_metrics');
      optional(f, 'total_steps', (v) => isInt(v) && (v as number) >= 0, 'final_metrics');
      optional(f, 'extra', optObj, 'final_metrics');
    }
  }
  return errors;
}

describe('ATIF structure check (the port itself)', () => {
  it('rejects what Harbor rejects', () => {
    expect(atifErrors({ schema_version: 'ATIF-v9', agent: { name: 'x', version: '1' }, steps: [] })).toEqual(expect.arrayContaining([
      expect.stringMatching(/schema_version/), expect.stringMatching(/at least one step/),
    ]));
    const bad = {
      agent: { name: 'x', version: '1', color: 'red' },
      steps: [
        { step_id: 2, source: 'user', message: 'hi', metrics: { prompt_tokens: 1 } },
        { step_id: 2, source: 'agent', message: '', tool_calls: [{ tool_call_id: 'a', function_name: 'f', arguments: [] }], observation: { results: [{ source_call_id: 'b' }] } },
      ],
    };
    const errors = atifErrors(bad);
    expect(errors).toEqual(expect.arrayContaining([
      'agent: unknown field color',
      'steps[0].step_id must be 1',
      'steps[0].metrics is only for agent steps',
      'steps[1].tool_calls[0].arguments must be an object',
      'steps[1].observation.results[0].source_call_id matches no tool call in the step',
    ]));
  });
});

// ── The recorder ────────────────────────────────────────────────────────────

function clock(start = Date.parse('2026-12-30T10:00:00Z')): () => Date {
  let t = start;
  return () => new Date((t += 1000));
}

describe('TrajectoryRecorder', () => {
  it('maps AI SDK steps to ATIF: text, reasoning, tool calls, results, errors, usage', () => {
    const home = freshHome('atif-unit');
    const path = join(home, 'logs', 'trajectory.json');
    const rec = new TrajectoryRecorder(path, { version: '1.5.8', modelName: 'm-1', sessionId: 's-1' }, clock());
    rec.user('Fix the test');
    rec.agentStep({
      text: 'Reading the file.',
      reasoningText: 'The test file first.',
      toolCalls: [{ toolCallId: 'c1', toolName: 'read_file', input: { path: 'a.ts' } }, { toolCallId: 'c2', toolName: 'run_command', input: { command: 'false' } }],
      content: [
        { type: 'text' },
        { type: 'tool-result', toolCallId: 'c1', toolName: 'read_file', output: 'const a = 1;' },
        { type: 'tool-error', toolCallId: 'c2', toolName: 'run_command', error: new Error('exit 1') },
      ],
      usage: { inputTokens: 900, outputTokens: 50, inputTokenDetails: { cacheReadTokens: 800, cacheWriteTokens: 0 }, outputTokenDetails: { reasoningTokens: 20 } },
      finishReason: 'tool-calls',
      response: { modelId: 'm-1-2026' },
    }, { name: 'openai-compat', model: 'm-1' });
    rec.agentStep({ text: 'Done.', toolCalls: [], usage: { inputTokens: 1000, outputTokens: 5 }, finishReason: 'stop' }, { name: 'openai-compat', model: 'm-1' });
    const doc = rec.finish({ answer: 'Done.', ok: true, exitReason: 'completed', durationMs: 1234, runTokens: { input: 2000, output: 60 } });

    expect(atifErrors(doc)).toEqual([]);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(JSON.parse(JSON.stringify(doc)));
    expect(doc.schema_version).toBe(ATIF_SCHEMA_VERSION);
    expect(doc.agent).toEqual({ name: 'mercury-agent', version: '1.5.8', model_name: 'm-1' });
    expect(doc.steps.map((s) => s.source)).toEqual(['user', 'agent', 'agent']);
    const [task, first, last] = doc.steps;
    expect(task).toMatchObject({ step_id: 1, message: 'Fix the test', timestamp: '2026-12-30T10:00:01.000Z' });
    expect(first).toMatchObject({
      model_name: 'm-1-2026',
      message: 'Reading the file.',
      reasoning_content: 'The test file first.',
      tool_calls: [
        { tool_call_id: 'c1', function_name: 'read_file', arguments: { path: 'a.ts' } },
        { tool_call_id: 'c2', function_name: 'run_command', arguments: { command: 'false' } },
      ],
      observation: { results: [
        { source_call_id: 'c1', content: 'const a = 1;' },
        { source_call_id: 'c2', content: 'Error: exit 1', extra: { is_error: true } },
      ] },
      metrics: { prompt_tokens: 900, completion_tokens: 50, cached_tokens: 800, extra: { reasoning_tokens: 20, cache_write_tokens: 0 } },
      llm_call_count: 1,
      extra: { provider: 'openai-compat', finish_reason: 'tool-calls' },
    });
    // The answer is the last model text: no extra step.
    expect(last).toMatchObject({ step_id: 3, message: 'Done.', model_name: 'm-1' });
    expect(doc.final_metrics).toEqual({
      total_prompt_tokens: 1900, total_completion_tokens: 55, total_cached_tokens: 800, total_steps: 3,
      extra: { run_input_tokens: 2000, run_output_tokens: 60 },
    });
    expect(doc.extra).toMatchObject({ partial: false, exit_reason: 'completed', ok: true, duration_ms: 1234 });
  });

  it('adds the delivered answer and why the run ended when they are not in the steps', () => {
    const home = freshHome('atif-ended');
    const rec = new TrajectoryRecorder(join(home, 't.json'), { version: '1' }, clock());
    rec.user('task');
    rec.agentStep({ text: 'Working.', toolCalls: [{ toolCallId: 'x', toolName: 'list_dir', input: '{"path":"."}' }], toolResults: [{ toolCallId: 'x', output: { files: ['a'] } }] }, null);
    const doc = rec.finish({ answer: 'Working.\n\nPaused: the step budget ran out.', ok: false, exitReason: 'paused', error: 'Paused.', durationMs: 5 });
    expect(atifErrors(doc)).toEqual([]);
    expect(doc.steps[1]).toMatchObject({ tool_calls: [{ arguments: { path: '.' } }], observation: { results: [{ source_call_id: 'x', content: '{"files":["a"]}' }] } });
    expect(doc.steps[2]).toMatchObject({ source: 'agent', llm_call_count: 0, message: 'Working.\n\nPaused: the step budget ran out.', extra: { final_answer: true } });
    expect(doc.steps[3]).toMatchObject({ source: 'system', message: 'Run ended: paused. Paused.' });
    expect(doc.extra).toMatchObject({ partial: true, exit_reason: 'paused' });
  });

  it('a step after finish is ignored, and the file is written as the run goes', () => {
    const home = freshHome('atif-live');
    const path = join(home, 'live.json');
    const rec = new TrajectoryRecorder(path, { version: '1' }, clock());
    rec.user('task');
    // Written right away: a run that is killed still leaves the task.
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ steps: [{ source: 'user' }], extra: { partial: true } });
    rec.finish({ answer: '', ok: false, exitReason: 'timeout', durationMs: 1 });
    rec.agentStep({ text: 'late' }, null);
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    expect(doc.steps.map((s: { source: string }) => s.source)).toEqual(['user', 'system']);
    expect(atifErrors(doc)).toEqual([]);
  });

  it('--trajectory must be a file, not a folder', () => {
    const home = freshHome('atif-path');
    expect(resolveTrajectoryPath(undefined)).toBeUndefined();
    expect(() => resolveTrajectoryPath(home)).toThrow(RunUsageError);
    expect(() => resolveTrajectoryPath(' ')).toThrow(/needs a file path/);
    expect(resolveTrajectoryPath(join(home, 'new', 't.json'))).toBe(join(home, 'new', 't.json'));
  });
});

// ── Through the real agent ──────────────────────────────────────────────────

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
    return config;
  };
  return { createProviders, loadTestConfig };
}

const quietIO = (): Partial<RunIO> => ({
  stdout: { write: () => true },
  stderr: { write: () => true },
  stdin: new PassThrough(),
  stdinIsTTY: true,
  stderrIsTTY: false,
  askLine: async () => 'no',
});

describe('mercury run --trajectory', () => {
  it('writes a valid ATIF trajectory with the task, each model call, tool call and result, and the answer', async () => {
    const home = freshHome('run-atif');
    const work = join(home, 'work');
    mkdirSync(work, { recursive: true });
    const path = join(home, 'logs', 'trajectory.json');
    const { createProviders, loadTestConfig } = scriptedSetup([
      toolStep([call('create_file', { path: join(work, 'hello.txt'), content: 'hi' })], undefined, { inputTokens: 400, outputTokens: 30 }),
      textStep('Wrote hello.txt.', { inputTokens: 450, outputTokens: 8 }),
    ]);
    const result = await runHeadless(['write hello.txt'], { cwd: work, trajectory: path }, {
      io: quietIO(), env: {}, createProviders, loadConfig: loadTestConfig, version: '9.9.9',
    });
    expect(result).toMatchObject({ ok: true, exitReason: 'completed' });
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    expect(atifErrors(doc)).toEqual([]);
    expect(doc.agent).toMatchObject({ name: 'mercury-agent', version: '9.9.9' });
    expect(doc.steps[0]).toMatchObject({ step_id: 1, source: 'user', message: 'write hello.txt' });
    const toolStepDoc = doc.steps.find((s: { tool_calls?: unknown[] }) => s.tool_calls?.length);
    expect(toolStepDoc).toMatchObject({
      source: 'agent',
      tool_calls: [{ function_name: 'create_file', arguments: { path: join(work, 'hello.txt'), content: 'hi' } }],
      metrics: { prompt_tokens: 400, completion_tokens: 30 },
    });
    expect(toolStepDoc.observation.results[0].source_call_id).toBe(toolStepDoc.tool_calls[0].tool_call_id);
    expect(doc.steps.at(-1)).toMatchObject({ source: 'agent', message: result.answer });
    expect(doc.final_metrics.total_steps).toBe(doc.steps.length);
    expect(doc.extra).toMatchObject({ partial: false, exit_reason: 'completed', provider: 'scripted', permissions: 'allow-all' });
  }, 30_000);

  it('a run that times out still writes what happened, ending with why', async () => {
    const home = freshHome('run-atif-timeout');
    const path = join(home, 'trajectory.json');
    const { createProviders, loadTestConfig } = scriptedSetup([textStep('never sent')], { waitForAbortOnCalls: [1] });
    const result = await runHeadless(['wait forever'], { cwd: home, timeout: 1, trajectory: path }, { io: quietIO(), env: {}, createProviders, loadConfig: loadTestConfig });
    expect(result.exitReason).toBe('timeout');
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    expect(atifErrors(doc)).toEqual([]);
    expect(doc.steps[0]).toMatchObject({ source: 'user', message: 'wait forever' });
    expect(doc.steps.at(-1)).toMatchObject({ source: 'system', message: expect.stringMatching(/^Run ended: timeout/) });
    expect(doc.extra).toMatchObject({ partial: true, exit_reason: 'timeout' });
  }, 30_000);

  it('without --trajectory no trajectory file is written', async () => {
    const home = freshHome('run-no-atif');
    const { createProviders, loadTestConfig } = scriptedSetup([textStep('ok')]);
    await runHeadless(['hi'], { cwd: home }, { io: quietIO(), env: {}, createProviders, loadConfig: loadTestConfig });
    expect(existsSync(join(home, 'trajectory.json'))).toBe(false);
  }, 30_000);
});
