import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDefaultConfig } from '../utils/config.js';
import { reasoningLevelsFor, resetModelPrefsCache, setModelPref } from '../utils/model-prefs.js';
import { fetchProviderModelCatalog } from '../utils/provider-models.js';
import { createProvider } from './registry.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mercury-minimax-'));
  vi.stubEnv('MERCURY_HOME', home);
  resetModelPrefsCache();
});
afterEach(() => {
  resetModelPrefsCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(home, { recursive: true, force: true });
});

it.each([
  ['https://api.minimax.io/anthropic', 'auto'],
  ['https://api.minimax.cn/anthropic', 'xhigh'],
])('discovers MiniMax-M4 and replays its thinking after a tool call at %s', async (baseUrl, effort) => {
  vi.stubEnv('MINIMAX_BASE_URL', baseUrl);
  vi.stubEnv('MINIMAX_API_KEY', 'fixture-key');
  vi.stubEnv('MINIMAX_MODEL', 'MiniMax-M4');
  const config = getDefaultConfig().providers.minimax;
  const model = config.model;
  expect(reasoningLevelsFor('minimax', model)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  if (effort === 'xhigh') setModelPref('minimax', model, { reasoning: 'xhigh' });
  const thinking = { type: 'thinking', thinking: 'Check the fixture.', signature: 'fixture-signature' };
  let calls = 0;
  vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('x-api-key')).toBe('fixture-key');
    if (String(input) === `${baseUrl}/v1/models`) return Response.json({ data: [{ id: model }] });
    expect(String(input)).toBe(`${baseUrl}/v1/messages`);
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe(model);
    expect(body.output_config?.effort).toBe(effort === 'xhigh' ? 'xhigh' : undefined);
    expect(body.thinking?.type).toBe(effort === 'xhigh' ? 'adaptive' : undefined);
    const first = ++calls === 1;
    if (!first) {
      expect(body.messages[1].content).toContainEqual(thinking);
      expect(body.messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'call_1' });
    }
    return Response.json({
      id: `msg_${calls}`, type: 'message', role: 'assistant', model,
      content: first ? [thinking, { type: 'tool_use', id: 'call_1', name: 'lookup', input: {} }] : [{ type: 'text', text: 'Done.' }],
      stop_reason: first ? 'tool_use' : 'end_turn', stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 },
    });
  });
  const catalog = await fetchProviderModelCatalog('minimax', config, { forceRefresh: true });
  expect(catalog.recommendedModel).toBe(model);
  const provider = await createProvider(config);
  expect(provider.name).toBe('minimax');
  const result = await generateText({
    model: provider.getModelInstance(), prompt: 'Look up the fixture.',
    tools: { lookup: tool({ inputSchema: z.object({}), execute: async () => 'fixture' }) },
    stopWhen: stepCountIs(2),
  });
  expect(calls).toBe(2);
  expect(result.text).toBe('Done.');
});
