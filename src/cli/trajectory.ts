/**
 * `mercury run --trajectory <file>`: the run as an ATIF document (Agent
 * Trajectory Interchange Format, Harbor's format; ADR-056 amendment).
 *
 * The shape follows Harbor's pydantic models (harbor 0.24.0,
 * src/harbor/models/trajectories): a root with schema_version, agent and
 * steps; one step for the task (source "user") and one step per model call
 * (source "agent") with its text, reasoning, tool calls, the tool results as
 * the step's observation, and token usage. Every model has extra="forbid",
 * so only the fields named here are written.
 *
 * The recorder is fed from the agent loop's AI SDK step results (Agent.stepObserver)
 * and writes the file after every step, so a run that is killed still leaves
 * what happened so far. finish() writes the final version.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const ATIF_SCHEMA_VERSION = 'ATIF-v1.7';
export const ATIF_AGENT_NAME = 'mercury-agent';

export interface AtifToolCall {
  tool_call_id: string;
  function_name: string;
  arguments: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

export interface AtifObservationResult {
  source_call_id?: string;
  content?: string;
  extra?: Record<string, unknown>;
}

export interface AtifMetrics {
  prompt_tokens?: number;
  completion_tokens?: number;
  cached_tokens?: number;
  cost_usd?: number;
  extra?: Record<string, unknown>;
}

export interface AtifStep {
  step_id: number;
  timestamp?: string;
  source: 'system' | 'user' | 'agent';
  model_name?: string;
  reasoning_effort?: string | number;
  message: string;
  reasoning_content?: string;
  tool_calls?: AtifToolCall[];
  observation?: { results: AtifObservationResult[] };
  metrics?: AtifMetrics;
  llm_call_count?: number;
  extra?: Record<string, unknown>;
}

export interface AtifFinalMetrics {
  total_prompt_tokens?: number;
  total_completion_tokens?: number;
  total_cached_tokens?: number;
  total_cost_usd?: number;
  total_steps?: number;
  extra?: Record<string, unknown>;
}

export interface AtifTrajectory {
  schema_version: typeof ATIF_SCHEMA_VERSION;
  session_id?: string;
  agent: { name: string; version: string; model_name?: string; extra?: Record<string, unknown> };
  steps: AtifStep[];
  notes?: string;
  final_metrics?: AtifFinalMetrics;
  extra?: Record<string, unknown>;
}

/** The parts of an AI SDK StepResult the recorder reads (all optional: providers differ). */
export interface ObservedStep {
  text?: string;
  reasoningText?: string;
  content?: ReadonlyArray<{ type: string; toolCallId?: string; toolName?: string; input?: unknown; output?: unknown; error?: unknown }>;
  toolCalls?: ReadonlyArray<{ toolCallId?: string; toolName?: string; input?: unknown }>;
  toolResults?: ReadonlyArray<{ toolCallId?: string; toolName?: string; output?: unknown }>;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
    outputTokenDetails?: { reasoningTokens?: number };
    cachedInputTokens?: number;
    reasoningTokens?: number;
  };
  finishReason?: string;
  response?: { modelId?: string };
}

export interface ObservedProvider { name: string; model: string }

export interface RunOutcome {
  answer: string;
  exitReason: string;
  ok: boolean;
  error?: string;
  durationMs: number;
  /** Every model call of the run, including the ones outside the tool loop (titles, checks). */
  runTokens?: { input: number; output: number };
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  // AI SDK tool outputs can be wrapped: { type: 'text' | 'json', value }.
  if (value && typeof value === 'object' && 'type' in value && 'value' in value) {
    const v = (value as { type: unknown; value: unknown });
    if (v.type === 'text' || v.type === 'error-text') return text(v.value);
  }
  try { return JSON.stringify(value ?? null) ?? ''; } catch { return String(value); }
}

function argumentsOf(input: unknown): Record<string, unknown> {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>;
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* not JSON */ }
  }
  return input === undefined || input === null ? {} : { input };
}

function pruned<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as T;
}

export class TrajectoryRecorder {
  private readonly steps: AtifStep[] = [];
  private lastWrite = 0;
  private done = false;

  constructor(
    private readonly path: string,
    private readonly info: { version: string; modelName?: string; sessionId?: string; extra?: Record<string, unknown> },
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The task, as the first step. */
  user(task: string, at: Date = this.now()): void {
    this.steps.push({ step_id: this.steps.length + 1, timestamp: at.toISOString(), source: 'user', message: task });
    this.write(true);
  }

  /** One model call of the agent loop (an AI SDK step), with its tool calls and their results. */
  agentStep(step: ObservedStep, provider: ObservedProvider | null): void {
    if (this.done) return;
    const calls: AtifToolCall[] = (step.toolCalls ?? []).map((tc, i) => ({
      tool_call_id: tc.toolCallId || `call_${this.steps.length + 1}_${i + 1}`,
      function_name: tc.toolName || 'unknown',
      arguments: argumentsOf(tc.input),
    }));
    const ids = new Set(calls.map((c) => c.tool_call_id));
    const results: AtifObservationResult[] = [];
    const parts = step.content ?? [];
    const fromContent = parts.filter((p) => p.type === 'tool-result' || p.type === 'tool-error');
    if (fromContent.length > 0) {
      for (const p of fromContent) {
        const error = p.type === 'tool-error';
        results.push(pruned({
          source_call_id: p.toolCallId && ids.has(p.toolCallId) ? p.toolCallId : undefined,
          content: error ? `Error: ${text(p.error)}` : text(p.output),
          extra: error ? { is_error: true } : undefined,
        }));
      }
    } else {
      for (const r of step.toolResults ?? []) {
        results.push(pruned({ source_call_id: r.toolCallId && ids.has(r.toolCallId) ? r.toolCallId : undefined, content: text(r.output) }));
      }
    }
    const u = step.usage ?? {};
    const cached = num(u.inputTokenDetails?.cacheReadTokens) ?? num(u.cachedInputTokens);
    const reasoningTokens = num(u.outputTokenDetails?.reasoningTokens) ?? num(u.reasoningTokens);
    const cacheWrite = num(u.inputTokenDetails?.cacheWriteTokens);
    const metricsExtra = pruned({ reasoning_tokens: reasoningTokens, cache_write_tokens: cacheWrite });
    const metrics: AtifMetrics = pruned({
      prompt_tokens: num(u.inputTokens),
      completion_tokens: num(u.outputTokens),
      cached_tokens: cached,
      extra: Object.keys(metricsExtra).length ? metricsExtra : undefined,
    });
    const stepExtra = pruned({ provider: provider?.name, finish_reason: step.finishReason });
    this.steps.push(pruned({
      step_id: this.steps.length + 1,
      timestamp: this.now().toISOString(),
      source: 'agent' as const,
      model_name: step.response?.modelId || provider?.model || undefined,
      message: step.text ?? '',
      reasoning_content: step.reasoningText?.trim() ? step.reasoningText : undefined,
      tool_calls: calls.length ? calls : undefined,
      observation: results.length ? { results } : undefined,
      metrics: Object.keys(metrics).length ? metrics : undefined,
      llm_call_count: 1,
      extra: Object.keys(stepExtra).length ? stepExtra : undefined,
    }));
    this.write(false);
  }

  /**
   * The end of the run. The answer becomes its own agent step when it is not
   * already the last model text (Mercury can add to it after the model, for
   * example a note that the step budget ran out); a run that did not finish
   * gets a system step saying why. Throws when the file cannot be written.
   */
  finish(outcome: RunOutcome): AtifTrajectory {
    if (!this.done) {
      const lastAgent = [...this.steps].reverse().find((s) => s.source === 'agent');
      const answer = outcome.answer.trim();
      if (answer && lastAgent?.message.trim() !== answer) {
        this.steps.push({
          step_id: this.steps.length + 1,
          timestamp: this.now().toISOString(),
          source: 'agent',
          message: answer,
          // No model call: the answer as Mercury delivered it.
          llm_call_count: 0,
          extra: { final_answer: true },
        });
      }
      if (!outcome.ok) {
        this.steps.push({
          step_id: this.steps.length + 1,
          timestamp: this.now().toISOString(),
          source: 'system',
          message: `Run ended: ${outcome.exitReason}${outcome.error ? `. ${outcome.error}` : ''}`,
          extra: { exit_reason: outcome.exitReason },
        });
      }
      this.done = true;
    }
    const doc = this.document(outcome);
    this.writeDoc(doc, true);
    return doc;
  }

  document(outcome?: RunOutcome): AtifTrajectory {
    const metrics = this.steps.map((s) => s.metrics).filter((m): m is AtifMetrics => !!m);
    const total = (key: 'prompt_tokens' | 'completion_tokens' | 'cached_tokens') => {
      const values = metrics.map((m) => m[key]).filter((v): v is number => typeof v === 'number');
      return values.length ? values.reduce((a, b) => a + b, 0) : undefined;
    };
    const finalExtra = outcome?.runTokens ? { run_input_tokens: outcome.runTokens.input, run_output_tokens: outcome.runTokens.output } : undefined;
    return pruned({
      schema_version: ATIF_SCHEMA_VERSION,
      session_id: this.info.sessionId,
      agent: pruned({ name: ATIF_AGENT_NAME, version: this.info.version || 'unknown', model_name: this.info.modelName }),
      steps: this.steps.map((s) => ({ ...s })),
      final_metrics: pruned({
        total_prompt_tokens: total('prompt_tokens'),
        total_completion_tokens: total('completion_tokens'),
        total_cached_tokens: total('cached_tokens'),
        total_steps: this.steps.length,
        extra: finalExtra,
      }),
      extra: pruned({
        ...this.info.extra,
        partial: outcome ? !outcome.ok : true,
        exit_reason: outcome?.exitReason,
        ok: outcome?.ok,
        error: outcome?.error,
        duration_ms: outcome?.durationMs,
      }),
    });
  }

  /** During the run: at most one write a second, so a long run is not slowed by rewriting a big file. */
  private write(force: boolean): void {
    const at = Date.now();
    if (!force && at - this.lastWrite < 1000) return;
    this.writeDoc(this.document());
  }

  /** Written whole to a temp file, then renamed: a reader never sees half a document. */
  private writeDoc(doc: AtifTrajectory, strict = false): void {
    this.lastWrite = Date.now();
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
      renameSync(tmp, this.path);
    } catch (err) {
      // During the run a failed write is retried at the next step; only the last one is reported.
      if (strict) throw err;
    }
  }
}
