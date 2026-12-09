import { describe, expect, it } from 'vitest';
import { describeToolInput, stepAwareTextStream, type ToolInputProgress } from './agent.js';

/**
 * The step-aware text stream inserts a paragraph break at every agentic step
 * boundary — otherwise the SDK's raw concatenation produced word salad in the
 * live tail ("…in this project.Found the situation…"). AI SDK 6 renamed the
 * step-boundary part from 'step-start' to 'start-step'; both names must
 * produce the separator (this test locks the fix for the v6 rename).
 */
async function collect(stream: AsyncIterable<string>): Promise<string> {
  let out = '';
  for await (const chunk of stream) out += chunk;
  return out;
}

describe('stepAwareTextStream', () => {
  it('separates narration of consecutive steps under the AI SDK 6 name (start-step)', async () => {
    const fullStream = [
      { type: 'start' },
      { type: 'start-step', request: {}, warnings: [] },
      { type: 'text-delta', id: 't1', text: 'Let me investigate the cloud sync situation in this project.' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'run_command', input: {} },
      { type: 'finish-step', usage: {}, finishReason: 'tool-calls', rawFinishReason: 'stop', providerMetadata: undefined },
      { type: 'start-step', request: {}, warnings: [] },
      { type: 'text-delta', id: 't2', text: 'Found the situation. Let me look deeper at the data layer.' },
      { type: 'finish-step', usage: {}, finishReason: 'stop', rawFinishReason: 'stop', providerMetadata: undefined },
      { type: 'finish', finishReason: 'stop', rawFinishReason: 'stop', totalUsage: {} },
    ];
    const text = await collect(stepAwareTextStream(fullStream as any));
    expect(text).toBe(
      'Let me investigate the cloud sync situation in this project.' +
      '\n\n' +
      'Found the situation. Let me look deeper at the data layer.',
    );
  });

  it('keeps the legacy v4/v5 name (step-start) working too', async () => {
    const fullStream = [
      { type: 'start-step' },
      { type: 'text-delta', id: 't1', text: 'first' },
      { type: 'step-start' },
      { type: 'text-delta', id: 't2', text: 'second' },
    ];
    expect(await collect(stepAwareTextStream(fullStream as any))).toBe('first\n\nsecond');
  });

  it('no leading break before the first step, none after a step that only called tools', async () => {
    const fullStream = [
      { type: 'start-step' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'list_dir', input: {} },
      { type: 'start-step' },
      { type: 'text-delta', id: 't1', text: 'narration only here' },
    ];
    expect(await collect(stepAwareTextStream(fullStream as any))).toBe('narration only here');
  });

  it('reasoning deltas surface via the preview callback and never reach the text', async () => {
    const previews: Array<string | null> = [];
    const fullStream = [
      { type: 'start-step' },
      { type: 'reasoning-delta', id: 'r1', text: 'thinking hard' },
      { type: 'text-delta', id: 't1', text: 'answer text' },
      { type: 'finish-step', usage: {}, finishReason: 'stop', rawFinishReason: 'stop', providerMetadata: undefined },
    ];
    const text = await collect(stepAwareTextStream(fullStream as any, (p) => previews.push(p)));
    expect(text).toBe('answer text');
    expect(previews.length).toBeGreaterThan(0);
    expect(previews.at(-1)).toBeNull(); // cleared once text starts
  });

  it('every step gets its own thinking block: a tool call or a new step closes it', async () => {
    const events: Array<string | null> = [];
    const fullStream = [
      { type: 'start-step' },
      { type: 'reasoning-delta', id: 'r1', text: 'plan A' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'read_file', input: {} },
      { type: 'start-step' },
      { type: 'reasoning-delta', id: 'r2', text: 'plan B' },
      { type: 'start-step' },
      { type: 'text-delta', id: 't1', text: 'done' },
    ];
    await collect(stepAwareTextStream(fullStream as any, (preview, delta) => events.push(preview === null ? null : delta ?? '')));
    expect(events).toEqual(['plan A', null, 'plan B', null, null]);
  });
});

describe('tool call arguments streaming in (a long file being written)', () => {
  async function* parts(list: unknown[]) { for (const p of list) yield p; }

  it('reports each chunk of arguments with the running size, and keeps the text unchanged', async () => {
    const seen: Array<{ tool: string; chars: number }> = [];
    const text = await collect(stepAwareTextStream(parts([
      { type: 'text-delta', text: 'Writing it now.' },
      { type: 'tool-input-start', id: 'c1', toolName: 'create_file' },
      { type: 'tool-input-delta', id: 'c1', delta: '{"path":"scenes/scene.py",' },
      { type: 'tool-input-delta', id: 'c1', delta: '"content":"from manim import *"}' },
      { type: 'tool-input-end', id: 'c1' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'create_file', input: '{}' },
    ]) as never, undefined, (p) => seen.push({ tool: p.toolName, chars: p.chars })));
    expect(text).toBe('Writing it now.');
    expect(seen).toEqual([
      { tool: 'create_file', chars: 0 },
      { tool: 'create_file', chars: 26 },
      { tool: 'create_file', chars: 58 },
    ]);
  });

  it('accepts the other naming of the same parts (toolCallId / inputTextDelta)', async () => {
    const seen: ToolInputProgress[] = [];
    await collect(stepAwareTextStream(parts([
      { type: 'tool-input-start', toolCallId: 'c2', toolName: 'run_command' },
      { type: 'tool-input-delta', toolCallId: 'c2', inputTextDelta: '{"command":"ls"}' },
    ]) as never, undefined, (p) => seen.push({ ...p })));
    expect(seen.at(-1)).toMatchObject({ id: 'c2', toolName: 'run_command', chars: 16 });
  });

  it('ends a thinking block when a tool call starts', async () => {
    const events: Array<string | null> = [];
    await collect(stepAwareTextStream(parts([
      { type: 'reasoning-delta', text: 'plan the scene' },
      { type: 'tool-input-start', id: 'c3', toolName: 'create_file' },
    ]) as never, (preview) => events.push(preview)));
    expect(events).toContain(null);
  });

  it('describes the call for the live status line', () => {
    const base = { id: 'x', chars: 14_500, head: '{"path":"/home/me/videos/scene.py","content":"' };
    expect(describeToolInput({ ...base, toolName: 'create_file' })).toBe('Writing scene.py · 14 KB');
    expect(describeToolInput({ ...base, toolName: 'edit_file', chars: 300 })).toBe('Writing scene.py · 300 B');
    expect(describeToolInput({ id: 'x', toolName: 'write_file', chars: 10, head: '{"content":"' })).toBe('Writing a file · 10 B');
    expect(describeToolInput({ id: 'x', toolName: 'run_command', chars: 2048, head: '{"command":"' })).toBe('Preparing run_command · 2 KB');
  });
});

