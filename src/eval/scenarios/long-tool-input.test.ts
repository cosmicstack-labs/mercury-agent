import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MockLanguageModelV3 } from 'ai/test';
import type { LanguageModelV3StreamPart } from '@ai-sdk/provider';
import type { ChannelMessage } from '../../types/channel.js';
import { EvalHarness } from '../runner.js';

/**
 * A model writing a long file streams the file as the tool call's arguments:
 * minutes of output with no text and no tool event. That is the model
 * working, so the stall check must not abort it (it used to, after 4 minutes
 * of no text). Real silence must still be caught.
 *
 * The stall window and heartbeat are shrunk to milliseconds here: 300 ms of
 * stall window against 1.2 s of streamed arguments.
 */

const tick = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 2, text: 2, reasoning: 0 } };

/** First call: a create_file whose arguments trickle in over `ms`, with `quiet` = no parts at all meanwhile. Second call: "Done." */
function writerModel(path: string, content: string, ms: number, quiet = false): MockLanguageModelV3 {
  let calls = 0;
  return new MockLanguageModelV3({
    provider: 'eval.writer',
    modelId: 'writer',
    doStream: async () => {
      calls++;
      if (calls > 1) {
        return { stream: new ReadableStream<LanguageModelV3StreamPart>({ start(c) {
          for (const p of [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Done.' }, { type: 'text-end', id: 't' },
            { type: 'finish', usage: USAGE, finishReason: { unified: 'stop', raw: 'stop' } },
          ] as LanguageModelV3StreamPart[]) c.enqueue(p);
          c.close();
        } }) };
      }
      const input = JSON.stringify({ path, content });
      return { stream: new ReadableStream<LanguageModelV3StreamPart>({ async start(c) {
        c.enqueue({ type: 'stream-start', warnings: [] } as LanguageModelV3StreamPart);
        c.enqueue({ type: 'tool-input-start', id: 'w1', toolName: 'create_file' } as LanguageModelV3StreamPart);
        const steps = 12;
        for (let i = 0; i < steps; i++) {
          await sleep(ms / steps);
          if (!quiet) c.enqueue({ type: 'tool-input-delta', id: 'w1', delta: input.slice((i * input.length) / steps, ((i + 1) * input.length) / steps) } as LanguageModelV3StreamPart);
        }
        if (quiet) c.enqueue({ type: 'tool-input-delta', id: 'w1', delta: input } as LanguageModelV3StreamPart);
        c.enqueue({ type: 'tool-input-end', id: 'w1' } as LanguageModelV3StreamPart);
        c.enqueue({ type: 'tool-call', toolCallId: 'w1', toolName: 'create_file', input } as LanguageModelV3StreamPart);
        c.enqueue({ type: 'finish', usage: USAGE, finishReason: { unified: 'tool-calls', raw: 'tool_use' } } as LanguageModelV3StreamPart);
        c.close();
      } }) };
    },
  });
}

async function run(quiet: boolean) {
  vi.stubEnv('MERCURY_MAX_STALL_MS', '300');
  vi.stubEnv('MERCURY_HEARTBEAT_MS', '100');
  vi.stubEnv('MERCURY_FIRST_RESPONSE_TIMEOUT_MS', '0');
  const harness = await EvalHarness.create({
    name: quiet ? 'silent-writer' : 'long-tool-input',
    turns: [],
    providers: [{ name: 'writer' }],
    channel: { streaming: true },
  }, { fakeTimers: false });
  const path = join(harness.workDir, 'scene.py');
  const content = 'from manim import *\n' + 'x = 1\n'.repeat(400);
  const model = writerModel('scene.py', content, 1_200, quiet);
  for (const p of harness.providers) (p as unknown as { getModelInstance: () => unknown }).getModelInstance = () => model;
  const message: ChannelMessage = { id: 'm1', channelId: 'chat', channelType: harness.channel.type, senderId: 'eval-user', content: 'Write scene.py', timestamp: Date.now() };
  harness.channel.inject(message);
  await tick(20);
  await harness.agent.whenIdle();
  const all = harness.channel.events.map((e) => ('text' in e ? String(e.text) : '')).join('\n');
  return { harness, path, content, all };
}

describe('eval · a long tool call is the model working, not a stall', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  afterAll(async () => {
    const { removeEvalRoot } = await import('../env.js');
    removeEvalRoot();
  });

  it('streams a file for 4× the stall window without being aborted, and writes it', async () => {
    const { harness, path, content, all } = await run(false);
    try {
      expect(all).not.toMatch(/stalled provider/i);
      expect(existsSync(path) && readFileSync(path, 'utf8')).toBe(content);
      expect(all).toContain('Done.');
    } finally {
      await harness.dispose();
    }
  }, 30_000);

  it('real silence for longer than the window is still caught as a stall', async () => {
    const { harness, all } = await run(true);
    try {
      expect(all).toMatch(/stalled provider/i);
    } finally {
      await harness.dispose();
    }
  }, 30_000);
});
