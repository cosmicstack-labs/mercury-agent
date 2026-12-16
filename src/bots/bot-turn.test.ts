import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock only streamText; stepCountIs must stay real so the turn loop's
// per-round step budget still applies. The mock must drive onStepFinish
// itself (that is the AI-SDK callback that decrements the budget) and
// return the streamText result shape: fullStream + final text/finishReason
// promises. runBotTurn consumes the deltas as live 'thinking' activity.
vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    streamText: vi.fn(),
  };
});

import { streamText } from 'ai';
import { runBotTurn, classifyFailure, turnCaption, type BotActivityEvent, type BotTurnInput } from './bot-turn.js';
import { MAX_AUTOMATIC_CONTINUATIONS } from '../core/execution-limits.js';

const mockedStreamText = vi.mocked(streamText);

/** streamText-shaped result: async fullStream + final promise fields. */
function streamedResult(opts: { fullStream?: any[]; text: string; finishReason: string; stream?: (opts: any) => any } = { text: '', finishReason: 'stop' }) {
  return {
    fullStream: (async function* () {
      for (const part of opts.fullStream ?? []) {
        if (part.type === '__sleep__') {
          await new Promise((resolve) => setTimeout(resolve, part.ms ?? 350));
          continue;
        }
        yield part;
      }
    })(),
    text: Promise.resolve(opts.text),
    finishReason: Promise.resolve(opts.finishReason),
    usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
  } as any;
}

function turnInput(overrides: Record<string, unknown> = {}): Parameters<typeof runBotTurn>[0] {
  return {
    manifest: {
      id: 'tester',
      name: 'Tester',
      enabled: true,
      autonomy: { maxSteps: 2 },
    } as any,
    trigger: 'chat',
    prompt: 'do the work',
    persona: 'test persona',
    mail: [],
    pollMail: () => [],
    sandbox: { workspace: '/tmp/ws', shared: '/tmp/shared' },
    capabilities: {} as any,
    tools: {},
    userMemory: null,
    provider: {
      name: 'stub',
      getModel: () => 'stub-model',
      getModelInstance: () => ({}),
    } as any,
    tokenBudget: { recordUsage: () => {}, getRemaining: () => 100000 } as any,
    abortSignal: new AbortController().signal,
    ...overrides,
  } as any;
}

beforeEach(() => {
  mockedStreamText.mockReset();
});

describe('runBotTurn step-budget continuation', () => {
  it('continues in-process with a fresh budget instead of pausing, preserving the conversation', async () => {
    // Round 1: burns the 2-step budget with tool calls still pending.
    // Round 2: finishes with text.
    mockedStreamText
      .mockImplementationOnce((opts: any) => {
        opts.onStepFinish?.({ usage: { inputTokens: 5, outputTokens: 2 }, toolCalls: [{ toolName: 'fs_write' }] });
        opts.onStepFinish?.({ usage: { inputTokens: 5, outputTokens: 2 }, toolCalls: [{ toolName: 'fs_write' }] });
        return streamedResult({ text: '', finishReason: 'tool-calls', usage: { inputTokens: 10, outputTokens: 4 } } as any);
      })
      .mockImplementationOnce((opts: any) => {
        opts.onStepFinish?.({ usage: { inputTokens: 5, outputTokens: 2 }, toolCalls: [] });
        return streamedResult({ text: 'all done', finishReason: 'stop', usage: { inputTokens: 5, outputTokens: 2 } } as any);
      });

    const output = await runBotTurn(turnInput());

    expect(output.status).toBe('completed');
    expect(output.output).toBe('all done');
    expect(mockedStreamText).toHaveBeenCalledTimes(2);
    // Tool usage from the pre-refill round is still attributed.
    expect(output.toolsUsed).toEqual(['fs_write']);
    expect(output.tokensIn).toBe(15);

    // The resume nudge carries the SAME conversation forward (messages grow,
    // not rebuild) and tells the model not to re-wrap the task.
    const secondCall = mockedStreamText.mock.calls[1][0] as any;
    const nudges = secondCall.messages.filter((m: any) => String(m.content).includes('[SYSTEM: STEP BUDGET]'));
    expect(nudges).toHaveLength(1);
  });

  it('stays bounded: past the continuation bound it returns paused with step_budget', async () => {
    mockedStreamText.mockImplementation((opts: any) => {
      opts.onStepFinish?.({ usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [{ toolName: 'fs_write' }] });
      opts.onStepFinish?.({ usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [{ toolName: 'fs_write' }] });
      return streamedResult({ text: '', finishReason: 'tool-calls', usage: { inputTokens: 2, outputTokens: 2 } } as any);
    });

    const output = await runBotTurn(turnInput());

    expect(output.status).toBe('paused');
    expect(output.reasonCode).toBe('step_budget');
    // Initial budget + one refill per continuation round.
    expect(mockedStreamText).toHaveBeenCalledTimes(MAX_AUTOMATIC_CONTINUATIONS + 1);
  });

  it('network blips classify as transient (retryable), not unknown_error', () => {
    // The live failure that shipped a lead bot to the DLQ with a needs-you
    // flag: "Cannot connect to API: read ECONNRESET" — a plain connection
    // drop that fell through every transient pattern.
    expect(classifyFailure(new Error('Cannot connect to API: read ECONNRESET'))).toBe('provider_timeout');
    expect(classifyFailure(new Error('getaddrinfo ENOTFOUND api.example.com'))).toBe('provider_timeout');
    expect(classifyFailure(new Error('fetch failed: ECONNREFUSED 1.2.3.4:443'))).toBe('provider_timeout');
    // "The operation timed out." (with a SPACE) is how several providers
    // phrase a deadline miss — it used to fall through to unknown_error and
    // ship long leader-bot turns straight to the DLQ instead of retrying.
    expect(classifyFailure(new Error('The operation timed out.'))).toBe('provider_timeout');
    expect(classifyFailure(new Error('Request timed out after 60000ms'))).toBe('provider_timeout');
    // The SDK hides a cut stream behind its own wrapper and keeps the reason in `cause`: the live
    // failure (`Failed to process successful response`, 6 runs in four days) was classified
    // unknown_error — no retry, DLQ, needs-you — because only the message was read.
    const wrapped = (cause: unknown) =>
      Object.assign(new Error('Failed to process successful response'), { cause });
    expect(classifyFailure(wrapped(new Error('terminated')))).toBe('provider_timeout');
    expect(classifyFailure(wrapped(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })))).toBe('provider_timeout');
    // A 2xx nobody could parse is a provider hiccup, not a permanent condition.
    expect(classifyFailure(wrapped(new SyntaxError('Unexpected end of JSON input')))).toBe('provider_empty');
    // Still-permanent things stay permanent.
    expect(classifyFailure(new Error('401 unauthorized'))).toBe('provider_auth');
    expect(classifyFailure(new Error('permission denied by policy'))).toBe('permission_denied');
  });

  it('an aborted turn during continuation still reports halted, not paused', async () => {
    const controller = new AbortController();
    mockedStreamText
      .mockImplementationOnce((opts: any) => {
        opts.onStepFinish?.({ usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [] });
        opts.onStepFinish?.({ usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [] });
        return streamedResult({ text: '', finishReason: 'tool-calls' } as any);
      })
      .mockImplementationOnce(() => {
        controller.abort();
        throw new Error('Request was aborted');
      });

    const output = await runBotTurn(turnInput({ abortSignal: controller.signal }));

    expect(output.status).toBe('halted');
  });
});
describe('runBotTurn live thinking events', () => {
  const activityEvents: any[] = [];
  function inputWithActivity(overrides: Record<string, unknown> = {}): Parameters<typeof runBotTurn>[0] {
    activityEvents.length = 0;
    return turnInput({ onActivity: (ev: BotActivityEvent) => activityEvents.push(ev), ...overrides });
  }

  it('emits cumulative reasoning/text tails at throttle boundaries and a final flush', async () => {
    mockedStreamText.mockImplementationOnce((opts: any) =>
      streamedResult({
        text: 'final reply text',
        finishReason: 'stop',
        fullStream: [
          { type: 'start-step', request: {}, warnings: [] },
          { type: 'reasoning-delta', id: 'r', text: 'I should check the prices' },
          { type: 'reasoning-delta', id: 'r', text: ' then plan the write' },
          { type: '__sleep__', ms: 350 }, // crosses the 300ms throttle boundary
          { type: 'reasoning-delta', id: 'r', text: ' and now act' },
          { type: 'text-delta', id: 't', text: 'partial reply' },
          { type: 'text-delta', id: 't', text: ' more' },
        ],
      }),
    );
    const output = await runBotTurn(inputWithActivity());

    expect(output.status).toBe('completed');
    const thinking = activityEvents.filter((e) => e.kind === 'thinking');
    // At least the crossed-throttle boundary emission + the final flush.
    expect(thinking.length).toBeGreaterThanOrEqual(2);
    const last = thinking.at(-1);
    expect(last.reasoningTail).toContain('I should check the prices');
    expect(last.reasoningTail).toContain('and now act');
    expect(last.textTail).toBe('partial reply more');
  });

  it('inserts a paragraph break at step boundaries so step narrations do not run together', async () => {
    mockedStreamText.mockImplementationOnce((opts: any) =>
      streamedResult({
        text: 'done',
        finishReason: 'stop',
        fullStream: [
          { type: 'start-step', request: {}, warnings: [] },
          { type: 'text-delta', id: 't', text: 'first step narration' },
          { type: 'start-step', request: {}, warnings: [] },
          { type: 'text-delta', id: 't', text: 'second step narration' },
        ],
      }),
    );
    const output = await runBotTurn(inputWithActivity());
    expect(output.status).toBe('completed');
    const thinking = activityEvents.filter((e) => e.kind === 'thinking');
    const lastTextTail = thinking.at(-1).textTail;
    expect(lastTextTail).toContain('first step narration');
    expect(lastTextTail).toContain('second step narration');
    expect(lastTextTail).toContain('\n\n');
  });

  it('providers without reasoning produce text tails only', async () => {
    mockedStreamText.mockImplementationOnce((opts: any) =>
      streamedResult({
        text: 'reply',
        finishReason: 'stop',
        fullStream: [
          { type: 'text-delta', id: 't', text: 'reply streaming' },
        ],
      }),
    );
    const output = await runBotTurn(inputWithActivity());
    expect(output.status).toBe('completed');
    const thinking = activityEvents.filter((e) => e.kind === 'thinking');
    expect(thinking.length).toBeGreaterThanOrEqual(1);
    expect(thinking.at(-1).textTail).toBe('reply streaming');
    expect(thinking.at(-1).reasoningTail).toBe('');
  });

  it('tails restart with each turn round (a new generation thinks anew)', async () => {
    let round = 0;
    mockedStreamText.mockImplementation((opts: any) => {
      round++;
      if (round === 1) {
        opts.onStepFinish?.({ usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [{ toolName: 'fs_write' }] });
        return streamedResult({ text: '', finishReason: 'tool-calls', fullStream: [{ type: 'text-delta', id: 't', text: 'round one thoughts' }] });
      }
      opts.onStepFinish?.({ usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [] });
      return streamedResult({ text: 'ok', finishReason: 'stop', fullStream: [{ type: 'text-delta', id: 't', text: 'round two thoughts' }] });
    });
    const output = await runBotTurn(inputWithActivity({ manifest: { id: 't', name: 'T', enabled: true, autonomy: { maxSteps: 1 } } as any }));
    expect(output.output).toBe('ok');
    const thinking = activityEvents.filter((e) => e.kind === 'thinking');
    const firstRound = thinking.filter((e) => e.textTail.includes('round one'));
    const secondRound = thinking.filter((e) => e.textTail.includes('round two') && !e.textTail.includes('round one'));
    expect(firstRound.length).toBeGreaterThan(0);
    expect(secondRound.length).toBeGreaterThan(0);
  });
});

// ── ADR-020: governor, compaction, failure classes, outcome gate ──────────

import { compactMessages, computeOutcome, wrapBotTools, isReadOnlyCommand, isTransientFailure, DEFAULT_TURN_LIMITS, STUB_BATCH, turnCost, botCacheOptions, WRAP_UP_NOTE, MAX_IDENTICAL_FAILURES, buildBotSystemPrompt } from './bot-turn.js';

/** The streamText options the turn loop passes, as the mocks see them. */
type MockOpts = {
  messages: Array<{ role: string; content: string }>;
  tools: Record<string, { execute?: (args: unknown, options: unknown) => Promise<unknown> }>;
  abortSignal?: AbortSignal;
  onStepFinish?: (step: { usage?: { inputTokens?: number; outputTokens?: number }; toolCalls?: unknown[]; toolResults?: unknown[] }) => void;
};
const impl = (fn: (opts: MockOpts) => unknown) => fn as never;
const finished = (text: string, finishReason = 'stop') => streamedResult({ text, finishReason });

describe('classifyFailure (ADR-020)', () => {
  it('treats network cuts and empty streams as transient, unwrapping retry wrappers', () => {
    expect(classifyFailure(new Error('terminated'))).toBe('provider_timeout');
    expect(classifyFailure(new Error('The socket connection was closed unexpectedly'))).toBe('provider_timeout');
    expect(classifyFailure(new Error('Generation was interrupted before completion (no finish signal from provider)'))).toBe('provider_timeout');
    expect(classifyFailure(new Error('No output generated. Check the stream for errors.'))).toBe('provider_empty');
    expect(classifyFailure(new Error('Failed after 3 attempts. Last error: Too many requests'))).toBe('provider_rate_limit');
    expect(classifyFailure(new Error('Failed after 3 attempts. Last error: Internal server error'))).toBe('unknown_error');
    expect(classifyFailure(new Error('No LLM providers available — configure ANTHROPIC_API_KEY'))).toBe('provider_unavailable');
    for (const code of ['provider_timeout', 'provider_empty', 'provider_rate_limit']) expect(isTransientFailure(code)).toBe(true);
    expect(isTransientFailure('provider_unavailable')).toBe(false);
  });

  it('surfaces the stream error instead of the generic "No output generated"', async () => {
    mockedStreamText.mockImplementationOnce(impl(() => ({
      fullStream: (async function* () { yield { type: 'error', error: new Error('invalid_api_key: 401') }; })(),
      text: Promise.reject(new Error('No output generated. Check the stream for errors.')),
      finishReason: Promise.reject(new Error('No output generated. Check the stream for errors.')),
      usage: Promise.resolve({}),
    })));
    const out = await runBotTurn(turnInput());
    expect(out.status).toBe('failed');
    expect(out.error).toContain('invalid_api_key');
    expect(out.reasonCode).toBe('provider_auth');
  });
});

describe('compactMessages', () => {
  const toolMsg = (id: string, value: string) => ({ role: 'tool', content: [{ type: 'tool-result', toolCallId: id, toolName: 'read_file', output: { type: 'text', value } }] });
  it('keeps the newest results (capped) and stubs older ones, a whole batch at a time', () => {
    const big = 'x'.repeat(30_000);
    const olds = Array.from({ length: STUB_BATCH }, (_, i) => toolMsg(`o${i}`, 'old '.repeat(300)));
    const msgs = [
      { role: 'user', content: 'go' },
      ...olds,
      toolMsg('b', big),
      toolMsg('c', 'recent'),
    ];
    const out = compactMessages(msgs as never, { keepRecentToolResults: 2, maxToolResultChars: 1000 }) as unknown as Array<{ content: Array<{ output: { value: string } }> }>;
    expect(out[0]).toBe(msgs[0]);
    for (let i = 1; i <= STUB_BATCH; i++) {
      expect(out[i].content[0].output.value).toContain('more chars trimmed from an earlier step');
      expect(out[i].content[0].output.value.length).toBeLessThan(600);
    }
    const b = out[STUB_BATCH + 1].content[0].output.value;
    expect(b).toContain('[…truncated');
    expect(b.length).toBeLessThan(1100);
    expect(out[STUB_BATCH + 2].content[0].output.value).toBe('recent');
    // Never mutates the originals.
    expect((msgs[STUB_BATCH + 1] as { content: Array<{ output: { value: string } }> }).content[0].output.value).toBe(big);
  });
  // A prompt cache only hits when the request starts exactly like an earlier
  // one. Stubbing one more old result per step changed the start every step.
  it('keeps the start of the request identical from step to step until a batch is due', () => {
    const limits = { keepRecentToolResults: 8, maxToolResultChars: 24_000 };
    const results = Array.from({ length: 8 + 2 * STUB_BATCH }, (_, i) => toolMsg(`t${i}`, `result ${i} `.repeat(100)));
    const send = (n: number) => JSON.stringify(compactMessages([{ role: 'user', content: 'go' }, ...results.slice(0, n)] as never, limits));
    let boundaryMoves = 0;
    for (let n = 2; n <= results.length; n++) {
      const prev = send(n - 1);
      const next = send(n);
      // The previous request minus its closing bracket is a prefix of the next one…
      if (!next.startsWith(prev.slice(0, -1))) boundaryMoves++;
    }
    // …except when a whole batch is stubbed: twice in 2 batches' worth of steps, not every step.
    expect(boundaryMoves).toBe(2);
  });
  it('is a no-op without tool results', () => {
    const msgs = [{ role: 'user', content: 'hi' }];
    expect(compactMessages(msgs as never, DEFAULT_TURN_LIMITS)).toBe(msgs);
  });
  // Measured on api.deepseek.com: a body containing `\ud83c` — what JSON.stringify writes for half a
  // surrogate pair — is refused with 400 "unexpected end of hex escape", and the whole turn dies as
  // unknown_error. The cut used to land inside an emoji, so a half is never sent again.
  it('never truncates inside a surrogate pair', () => {
    const emoji = '\u{1F3A7}';
    const big = `${'x'.repeat(999)}${emoji}${'y'.repeat(500)}`;
    const msgs = [toolMsg('a', big), toolMsg('b', 'ok')];
    const out = compactMessages(msgs as never, { keepRecentToolResults: 2, maxToolResultChars: 1000 }) as unknown as Array<{ content: Array<{ output: { value: string } }> }>;
    const value = out[0].content[0].output.value;
    expect(value).toContain('[…truncated');
    expect(value).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(JSON.stringify({ content: value })).not.toMatch(/\\u[dD][89abAB]/);
  });
  it('strips a lone surrogate that came from somewhere else, even under the cap', () => {
    const half = '\u{1F3A7}'.slice(0, 1);
    const msgs = [toolMsg('a', `output${half}`), toolMsg('b', 'ok')];
    const out = compactMessages(msgs as never, { keepRecentToolResults: 2, maxToolResultChars: 1000 }) as unknown as Array<{ content: Array<{ output: { value: string } }> }>;
    expect(out[0].content[0].output.value).toBe('output');
    expect(JSON.stringify({ content: out[0].content[0].output.value })).not.toMatch(/\\u[dD][89abAB]/);
  });
});

describe('prompt cache', () => {
  it('cache hits count at a tenth toward the per-turn cap', () => {
    expect(turnCost(100_000, 0, 1_000)).toBe(101_000);
    expect(turnCost(100_000, 90_000, 1_000)).toBe(10_000 + 9_000 + 1_000);
    // A provider reporting more cached than sent never makes spend negative.
    expect(turnCost(100, 500, 0)).toBe(10);
  });
  it('a stable per-bot cache key goes only to OpenAI and ChatGPT, never to other OpenAI-shaped servers', () => {
    expect(botCacheOptions('openai', 'scout')).toEqual({ openai: { promptCacheKey: 'mercury-bot-scout' } });
    expect(botCacheOptions('chatgptWeb', 'scout')).toEqual({ openai: { promptCacheKey: 'mercury-bot-scout' } });
    for (const name of ['deepseek', 'ollamaCloud', 'aimlapi', 'anthropic', 'openaiCompat', 'mercuryCloud']) {
      expect(botCacheOptions(name, 'scout')).toBeUndefined();
    }
  });
});

describe('prompt cache in a turn', () => {
  it('records cache hits, and a cached turn is not cut off by tokens it barely paid for', async () => {
    const recorded: unknown[] = [];
    mockedStreamText.mockImplementation(impl((opts) => {
      // 400k sent, 360k of it from cache: 76k counted against the 300k cap.
      opts.onStepFinish?.({ usage: { inputTokens: 200_000, outputTokens: 10, inputTokenDetails: { cacheReadTokens: 180_000 } } as never, toolCalls: [], toolResults: [] });
      opts.onStepFinish?.({ usage: { inputTokens: 200_000, outputTokens: 10, inputTokenDetails: { cacheReadTokens: 180_000 } } as never, toolCalls: [], toolResults: [] });
      return finished('done');
    }));
    const out = await runBotTurn(turnInput({ tokenBudget: { recordUsage: (u: unknown) => recorded.push(u), getRemaining: () => 100000 } }));
    expect(out.status).toBe('completed');
    expect(out.tokensIn).toBe(400_000);
    expect(out.tokensCached).toBe(360_000);
    expect(recorded[0]).toMatchObject({ inputTokens: 400_000, cachedInputTokens: 360_000 });
  });

  it('sends the per-bot cache key to ChatGPT and nothing extra to other providers', async () => {
    const seen: unknown[] = [];
    mockedStreamText.mockImplementation(impl((opts) => { seen.push((opts as { providerOptions?: unknown }).providerOptions); return finished('done'); }));
    await runBotTurn(turnInput({ provider: { name: 'chatgptWeb', getModel: () => 'm', getModelInstance: () => ({}) } }));
    await runBotTurn(turnInput({ provider: { name: 'deepseek', getModel: () => 'm', getModelInstance: () => ({}) } }));
    expect(seen).toEqual([{ openai: { promptCacheKey: 'mercury-bot-tester' } }, undefined]);
  });

  it('Anthropic: each step marks the newest messages, so the next step reads them from cache', async () => {
    let shaped: Array<{ role: string; providerOptions?: unknown }> = [];
    mockedStreamText.mockImplementation(impl((opts) => {
      const prepare = (opts as unknown as { prepareStep: (a: { messages: unknown[] }) => { messages: typeof shaped } }).prepareStep;
      shaped = prepare({ messages: opts.messages }).messages;
      return finished('done');
    }));
    await runBotTurn(turnInput({ provider: { name: 'anthropic', getModel: () => 'm', getModelInstance: () => ({ provider: 'anthropic.messages' }) } }));
    const marker = { anthropic: { cacheControl: { type: 'ephemeral' } } };
    expect(shaped[0]).toMatchObject({ role: 'system', providerOptions: marker });
    expect(shaped[shaped.length - 1]).toMatchObject({ role: 'user', providerOptions: marker });
  });
});

describe('fewer wasted steps', () => {
  it('near the token cap the run is asked to wrap up, with only the closing tools, and closes instead of being cut off', async () => {
    const steps: Array<{ note: boolean; active?: string[] }> = [];
    mockedStreamText.mockImplementation(impl((opts) => {
      const o = opts as unknown as { prepareStep: (a: { messages: unknown[] }) => { messages: Array<{ content: unknown }>; activeTools?: string[] } };
      // Step 1: 250k of a 300k cap (over 80%).
      let p = o.prepareStep({ messages: opts.messages });
      steps.push({ note: false, active: p.activeTools });
      opts.onStepFinish?.({ usage: { inputTokens: 250_000, outputTokens: 10 }, toolCalls: [{ toolName: 'read_file', toolCallId: 'a', input: { path: 'x' } }], toolResults: [{ toolCallId: 'a', output: { type: 'text', value: 'ok' } }] });
      // Step 2: wrap-up — note appended, closers only; the bot reports.
      p = o.prepareStep({ messages: opts.messages });
      steps.push({ note: p.messages[p.messages.length - 1]?.content === WRAP_UP_NOTE, active: p.activeTools });
      void opts.tools.bot_report.execute?.({ summary: 'Half done: drafted the intro, outline is in the workspace.' }, {});
      opts.onStepFinish?.({ usage: { inputTokens: 20_000, outputTokens: 10 }, toolCalls: [{ toolName: 'bot_report', toolCallId: 'b', input: {} }], toolResults: [] });
      return finished('');
    }));
    const out = await runBotTurn(turnInput({ trigger: 'mailbox', manifest: { id: 't', name: 'T', enabled: true, autonomy: { maxSteps: 5 } } }));
    expect(steps[0]).toEqual({ note: false, active: undefined });
    expect(steps[1].note).toBe(true);
    expect(steps[1].active).toEqual(['bot_report', 'bot_no_update', 'bot_report_failure']);
    expect(out.status).toBe('completed');
    expect(out.report?.summary).toContain('Half done');
  });

  it('a step that jumps past the cap still gets its wrap-up step; a closed run is never cut off', async () => {
    const wrapped: boolean[] = [];
    mockedStreamText.mockImplementation(impl((opts) => {
      const o = opts as unknown as { prepareStep: (a: { messages: unknown[] }) => { activeTools?: string[] } };
      o.prepareStep({ messages: opts.messages });
      // 0 → 110% of the cap in one step: not tripped yet.
      opts.onStepFinish?.({ usage: { inputTokens: 330_000, outputTokens: 10 }, toolCalls: [], toolResults: [] });
      expect(opts.abortSignal?.aborted).toBe(false);
      wrapped.push(Boolean(o.prepareStep({ messages: opts.messages }).activeTools));
      void opts.tools.bot_report.execute?.({ summary: 'Wrapped up.' }, {});
      opts.onStepFinish?.({ usage: { inputTokens: 40_000, outputTokens: 10 }, toolCalls: [], toolResults: [] });
      expect(opts.abortSignal?.aborted).toBe(false);
      return finished('');
    }));
    const out = await runBotTurn(turnInput({ manifest: { id: 't', name: 'T', enabled: true, autonomy: { maxSteps: 5 } } }));
    expect(wrapped).toEqual([true]);
    expect(out.status).toBe('completed');
  });

  it('the run stops as soon as it is closed, with no extra step to say "done"', async () => {
    let stop: Array<(a: unknown) => boolean> = [];
    mockedStreamText.mockImplementation(impl((opts) => {
      stop = (opts as unknown as { stopWhen: Array<(a: unknown) => boolean> }).stopWhen;
      void opts.tools.bot_report.execute?.({ summary: 'Done.' }, {});
      return finished('');
    }));
    await runBotTurn(turnInput());
    expect(Array.isArray(stop)).toBe(true);
    expect(stop.some((cond) => cond({ steps: [] }))).toBe(true);
  });

  it('a call that failed the same way twice is not run a third time; a different call still runs', async () => {
    let runs = 0;
    const tools = wrapBotTools({
      read_file: { execute: async () => { runs++; return 'Error: file not found: brief.md'; } } as never,
    }, { sandbox: { workspace: '/w', shared: '/s' }, limits: DEFAULT_TURN_LIMITS, onDelivered: () => {} });
    const call = (path: string) => (tools.read_file as { execute: (a: unknown, o: unknown) => Promise<string> }).execute({ path }, {});
    for (let i = 0; i < MAX_IDENTICAL_FAILURES; i++) await call('brief.md');
    const third = await call('brief.md');
    expect(runs).toBe(MAX_IDENTICAL_FAILURES);
    expect(third).toContain('It was not run again');
    expect(third).toContain('file not found');
    await call('other.md');
    expect(runs).toBe(MAX_IDENTICAL_FAILURES + 1);
  });

  it('a call that succeeds is never blocked, however often it repeats', async () => {
    let runs = 0;
    const tools = wrapBotTools({ list_dir: { execute: async () => { runs++; return 'a.md\nb.md'; } } as never },
      { sandbox: { workspace: '/w', shared: '/s' }, limits: DEFAULT_TURN_LIMITS, onDelivered: () => {} });
    for (let i = 0; i < 5; i++) await (tools.list_dir as { execute: (a: unknown, o: unknown) => Promise<string> }).execute({ path: '.' }, {});
    expect(runs).toBe(5);
  });

  it('the rules ask for independent calls in one step', () => {
    const { stable } = buildBotSystemPrompt(turnInput());
    expect(stable).toContain('make independent tool calls together in ONE step');
  });
});

describe('turn governor', () => {
  it('stops a turn that exceeds the per-turn token cap and reports it as turn_budget, not an escalation', async () => {
    let rounds = 0;
    mockedStreamText.mockImplementation(impl((opts) => {
      rounds++;
      // Each step burns 200k tokens; the cap is 300k.
      opts.onStepFinish?.({ usage: { inputTokens: 200_000, outputTokens: 10 }, toolCalls: [{ toolName: 'read_file', toolCallId: 't1', input: { path: 'a' } }], toolResults: [{ toolCallId: 't1', output: { type: 'text', value: 'ok' } }] });
      opts.onStepFinish?.({ usage: { inputTokens: 200_000, outputTokens: 10 }, toolCalls: [], toolResults: [] });
      const aborted = opts.abortSignal?.aborted;
      return finished(aborted ? '' : 'still going', aborted ? 'other' : 'tool-calls');
    }));
    const out = await runBotTurn(turnInput({ trigger: 'cron', manifest: { id: 't', name: 'T', enabled: true, autonomy: { maxSteps: 2 } } }));
    expect(out.status).toBe('failed');
    expect(out.reasonCode).toBe('turn_budget');
    expect(out.tokensIn).toBeGreaterThanOrEqual(300_000);
    expect(rounds).toBe(1);
    expect(out.output).toContain('300k-token cap');
  });

  it('honours a per-bot maxTokensPerTurn override', async () => {
    mockedStreamText.mockImplementation(impl((opts) => {
      opts.onStepFinish?.({ usage: { inputTokens: 900, outputTokens: 10 }, toolCalls: [], toolResults: [] });
      return finished('done');
    }));
    const out = await runBotTurn(turnInput({ manifest: { id: 't', name: 'T', enabled: true, autonomy: { maxSteps: 3, maxTokensPerTurn: 500 } } }));
    expect(out.reasonCode).toBe('turn_budget');
  });
});

describe('outcome gate', () => {
  const sandbox = { workspace: '/tmp/ws', shared: '/tmp/shared' };
  it('classifies the trace: notes are none, outside writes and commands are actions, deliveries win', () => {
    const ok = (name: string, arg?: string, task?: boolean) => ({ name, ok: true, arg, ...(task ? { task } : {}) });
    expect(computeOutcome({ trace: [ok('read_file', '/x'), ok('write_file', '/tmp/shared/record.md')], deliveries: [], expects: 'work', text: 'Filed the record.', sandbox })).toBe('none');
    expect(computeOutcome({ trace: [ok('write_file', '/home/u/site/index.html')], deliveries: [], expects: 'work', text: '', sandbox })).toBe('action');
    expect(computeOutcome({ trace: [ok('run_command', 'ls -la && cmp a b')], deliveries: [], expects: 'work', text: '', sandbox })).toBe('none');
    expect(computeOutcome({ trace: [ok('run_command', 'npm run build')], deliveries: [], expects: 'work', text: '', sandbox })).toBe('action');
    expect(computeOutcome({ trace: [{ name: 'run_command', ok: false, arg: 'npm run build' }], deliveries: [], expects: 'work', text: '', sandbox })).toBe('none');
    expect(computeOutcome({ trace: [ok('bot_send', 'crew-1', true)], deliveries: [], expects: 'work', text: '', sandbox })).toBe('delegated');
    expect(computeOutcome({ trace: [], deliveries: ['/home/u/Documents/Mercury/Writer/2026-10-10 Piece.md'], expects: 'work', text: '', sandbox })).toBe('deliverable');
    expect(computeOutcome({ trace: [], deliveries: [], expects: 'message', text: 'Here is my report.', sandbox })).toBe('message');
    expect(computeOutcome({ trace: [], deliveries: [], expects: 'message', text: '   ', sandbox })).toBe('none');
    expect(isReadOnlyCommand('cat a | grep b')).toBe(true);
    expect(isReadOnlyCommand('cat a | tee b')).toBe(false);
  });

  it('nudges a work run that only wrote notes exactly once, then journals none + the false claim', async () => {
    const prompts: string[] = [];
    mockedStreamText.mockImplementation(impl((opts) => {
      prompts.push(opts.messages.at(-1)?.content ?? '');
      opts.onStepFinish?.({ usage: { inputTokens: 10, outputTokens: 5 }, toolCalls: [{ toolName: 'write_file', toolCallId: 'w', input: { path: '/tmp/shared/cycle-record.md', content: 'x' } }], toolResults: [{ toolCallId: 'w', output: { type: 'text', value: 'Wrote file' } }] });
      return finished('Record filed and delivered.');
    }));
    const out = await runBotTurn(turnInput({ trigger: 'cron', manifest: { id: 't', name: 'T', enabled: true, autonomy: { maxSteps: 3 } } }));
    expect(out.status).toBe('completed');
    expect(out.outcome).toBe('none');
    expect(out.outcomeNudged).toBe(true);
    expect(out.claimedWithoutAction).toBe(true);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('[outcome check]');
    expect(out.toolCalls).toBe(2);
    expect(out.steps).toBe(0); // the mock never fires onStepStart
  });

  it('does not nudge a check routine or a reply-contract run', async () => {
    mockedStreamText.mockImplementation(impl(() => finished('All quiet.')));
    const check = await runBotTurn(turnInput({ trigger: 'cron', expects: 'check' }));
    expect(check.outcome).toBe('none');
    expect(check.outcomeNudged).toBe(false);
    const reply = await runBotTurn(turnInput({ trigger: 'chat' }));
    expect(reply.outcome).toBe('message');
    expect(mockedStreamText).toHaveBeenCalledTimes(2);
  });

  it('a delivery during the turn makes the outcome deliverable with the path recorded', async () => {
    const deliver = { execute: async () => 'Delivered to /home/u/Documents/Mercury/T/2026-10-10 Piece.md — the owner\'s outputs zone.' } as never;
    // The tool runs inside the stream (as the SDK would run it), so the
    // wrapper's capture lands before the turn computes its outcome.
    mockedStreamText.mockImplementation(impl((opts) => ({
      fullStream: (async function* () {
        const r = await opts.tools.bot_deliver.execute!({ file: 'x.md' }, {} as never);
        opts.onStepFinish?.({ usage: { inputTokens: 10, outputTokens: 5 }, toolCalls: [{ toolName: 'bot_deliver', toolCallId: 'd', input: { file: 'x.md' } }], toolResults: [{ toolCallId: 'd', output: { type: 'text', value: r } }] });
        yield { type: 'text-delta', text: 'Delivered.' };
      })(),
      text: Promise.resolve('Delivered.'),
      finishReason: Promise.resolve('stop'),
      usage: Promise.resolve({}),
    })));
    const out = await runBotTurn(turnInput({ trigger: 'cron', tools: { bot_deliver: deliver } }));
    expect(out.outcome).toBe('deliverable');
    expect(out.deliverables).toEqual(['/home/u/Documents/Mercury/T/2026-10-10 Piece.md']);
    expect(out.claimedWithoutAction).toBe(false);
  });
});

describe('shared-folder write budget', () => {
  const sandbox = { workspace: '/tmp/ws', shared: '/tmp/shared' };
  const writes: string[] = [];
  const write = { execute: async (args: { path: string }) => { writes.push(args.path); return `Wrote ${args.path}`; } } as never;
  it('warns past the soft limit and refuses past the hard limit, but never limits the private workspace', async () => {
    writes.length = 0;
    const tools = wrapBotTools({ write_file: write as never }, { sandbox, limits: { ...DEFAULT_TURN_LIMITS, sharedWrites: { softFiles: 1, softBytes: 100, hardFiles: 2, hardBytes: 1000 } }, onDelivered: () => {} });
    const a = await tools.write_file.execute!({ path: '/tmp/shared/a.md', content: 'x'.repeat(50) }, {} as never);
    expect(String(a)).toBe('Wrote /tmp/shared/a.md');
    const b = await tools.write_file.execute!({ path: '/tmp/shared/b.md', content: 'x'.repeat(60) }, {} as never);
    expect(String(b)).toContain('[Note: this run has written 2 files');
    const c = await tools.write_file.execute!({ path: '/tmp/shared/c.md', content: 'x' }, {} as never);
    expect(String(c)).toMatch(/^Error: shared-folder write budget/);
    expect(writes).toEqual(['/tmp/shared/a.md', '/tmp/shared/b.md']);
    const p = await tools.write_file.execute!({ path: '/tmp/ws/notes.md', content: 'x'.repeat(5000) }, {} as never);
    expect(String(p)).toBe('Wrote /tmp/ws/notes.md');
    // Relative paths resolve against the private workspace, not the shared folder.
    const r = await tools.write_file.execute!({ path: 'draft.md', content: 'x' }, {} as never);
    expect(String(r)).toBe('Wrote draft.md');
  });
});

describe('turnCaption — files without a caption', () => {
  const img = { kind: 'image' as const, path: '/tmp/a.png', mime: 'image/png', name: 'a.png' };

  it('keeps a real prompt untouched', () => {
    expect(turnCaption('  describe this  ', [img])).toBe('describe this');
  });

  it('names the files when there is no text at all', () => {
    // An empty text block is rejected by providers: the photo says what it is.
    expect(turnCaption('', [img])).toBe('(Attached: a.png)');
    expect(turnCaption('   ', [img, { ...img, name: 'b.pdf', kind: 'document' as const }]))
      .toBe('(Attached: a.png, b.pdf)');
  });

  it('falls back to "file" when a name is missing, never to an empty string', () => {
    expect(turnCaption('', [{ kind: 'image', path: '/tmp/x.webp' }])).toBe('(Attached: file)');
  });

  it('stays empty with neither text nor files', () => {
    expect(turnCaption('', [])).toBe('');
  });
});

describe('bot memory follows the daily token budget', () => {
  type Limits = { maxRecords: number; maxChars: number };

  const memoryStore = (byMeaning: boolean, asked: Limits[]) => {
    const recall = (_query: string, limits: Limits) => {
      asked.push(limits);
      const lines = Array.from({ length: limits.maxRecords }, (_, i) => `- [preference] belief ${i}`);
      return { records: [], context: ['Relevant user memory:', ...lines].join('\n') };
    };
    return {
      retrieveRelevant: recall,
      retrieveRelevantByMeaning: async (query: string, limits: Limits) => {
        if (!byMeaning) throw new Error('no embedder');
        return recall(query, limits);
      },
    };
  };

  async function turnWithBudget(usedPercent: number, byMeaning: boolean) {
    const asked: Limits[] = [];
    let system = '';
    mockedStreamText.mockImplementation(impl((opts) => {
      system = opts.messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
      return finished('done');
    }));
    await runBotTurn(turnInput({
      userMemory: memoryStore(byMeaning, asked),
      tokenBudget: { recordUsage: () => {}, getRemaining: () => 100000, getUsagePercentage: () => usedPercent },
    }));
    return { memories: system.split('\n').filter((line) => line.startsWith('- [preference]')).length, asked };
  }

  it('a bot near the end of its budget gets fewer memories than one with a fresh budget', async () => {
    const fresh = await turnWithBudget(0, true);
    const nearlyUsed = await turnWithBudget(95, true);
    expect(fresh.memories).toBe(8);
    expect(nearlyUsed.memories).toBe(2);
    expect(fresh.asked).toEqual([{ maxRecords: 8, maxChars: 1440 }]);
    expect(nearlyUsed.asked).toEqual([{ maxRecords: 2, maxChars: 360 }]);
  });

  it('keyword recall, the fallback when recall by meaning fails, follows the same rule', async () => {
    const fresh = await turnWithBudget(0, false);
    const nearlyUsed = await turnWithBudget(95, false);
    expect(fresh.memories).toBe(8);
    expect(nearlyUsed.memories).toBe(2);
    expect(fresh.asked).toEqual([{ maxRecords: 8, maxChars: 1440 }]);
    expect(nearlyUsed.asked).toEqual([{ maxRecords: 2, maxChars: 360 }]);
  });
});
