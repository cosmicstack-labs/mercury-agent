import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { generateText, stepCountIs, streamText, tool } from 'ai';
import { z } from 'zod';
import { afterEach, expect, it, vi } from 'vitest';

const launch = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (original) => ({ ...await original<typeof import('node:child_process')>(), spawn: launch }));

import { fetchCodexModels, withCodex } from './codex-app-server.js';
import { CodexProvider } from './codex.js';

const config = { name: 'codex', enabled: true, apiKey: '', baseUrl: '', model: 'chosen' };
const model = new CodexProvider(config).getModelInstance();
const prompt = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hello' }] }];
const threadId = 'private';

interface Request { id: number; method: string; params: Record<string, unknown> }

// Exercise real line framing, the AI SDK and process teardown without running
// a locally installed Codex or looking up the developer's account.
function server(options: { login?: string; unsafe?: boolean; fail?: boolean; repeat?: boolean; hang?: boolean; approval?: boolean } = {}) {
  const calls: Request[] = [];
  const kill = vi.fn();
  launch.mockImplementation((_command: string, args: string[]) => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdin, stdout, exitCode: null, signalCode: null,
      kill() { kill(); stdout.end(); child.emit('close', 0); },
    });
    function emit(message: object) { stdout.write(JSON.stringify(message) + '\n'); }
    const features = Object.fromEntries(args.filter(v => v.startsWith('features.')).map(v => [v.slice(9).split('=')[0], false]));
    stdin.on('data', buf => {
      const request: Request = JSON.parse(buf.toString());
      calls.push(request);
      const { id, method, params } = request;
      const reply = (result: object) => emit({ id, result });
      if (options.hang || method === 'initialized') return;
      if (method === 'initialize') return reply({});
      if (method === 'account/read') return reply({ account: { type: options.login ?? 'chatgpt' }, requiresOpenaiAuth: true });
      if (method === 'model/list') {
        if (options.fail) return emit({ id, error: { message: 'private diagnostic' } });
        if (params.cursor && !options.repeat) return reply({ data: [{ model: 'other' }, { model: 'chosen', isDefault: true }] });
        return reply({ data: [{ model: 'other' }, { model: 'hidden', hidden: true }], nextCursor: 'more' });
      }
      if (method === 'config/read') return reply({ config: { features, agents: { enabled: false }, mcp_servers: { inherited: {} }, web_search: 'disabled' } });
      if (method === 'thread/start') return reply({
        model: 'chosen', modelProvider: 'openai', thread: { id: threadId, ephemeral: true, environments: [] },
        approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false },
      });
      if (method === 'mcpServerStatus/list') return reply({ data: [{ runtimeStatus: options.unsafe ? 'connected' : 'disabled' }] });
      if (method === 'thread/inject_items') return reply({});
      if (method !== 'turn/start') throw new Error('Unexpected RPC ' + method);
      reply({ turn: { id: 'turn' } });
      if (options.approval) return emit({ method: 'item/commandExecution/requestApproval', id: 500, params: { threadId } });
      if (!calls.some(c => c.method === 'thread/inject_items') && calls.some(c => c.method === 'thread/start' && (c.params.dynamicTools as object[]).length)) {
        return emit({ method: 'item/tool/call', id: 501, params: { threadId, tool: 'mercury_verify', callId: 'call_1', arguments: { value: 5 } } });
      }
      emit({ method: 'item/agentMessage/delta', params: { threadId: 'other', delta: 'unrelated' } });
      for (const delta of ['O', 'K']) emit({ method: 'item/agentMessage/delta', params: { threadId, delta } });
      const last = { inputTokens: 50, cachedInputTokens: 10, outputTokens: 6, reasoningOutputTokens: 4 };
      emit({ method: 'thread/tokenUsage/updated', params: { threadId, tokenUsage: { last } } });
      emit({ method: 'turn/completed', params: { threadId, turn: { status: 'completed' } } });
    });
    return child;
  });
  return { calls, kill };
}

afterEach(() => {
  launch.mockReset();
  vi.unstubAllEnvs();
});

it('shares only concurrent lookups, filters and paginates the signed-in catalog', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'private-key');
  const { calls, kill } = server();
  const result = fetchCodexModels();
  expect(fetchCodexModels()).toBe(result);
  expect(await result).toEqual({ recommendedModel: 'chosen', models: ['other'] });
  expect(calls.map(c => c.method)).toEqual(['initialize', 'initialized', 'account/read', 'model/list', 'model/list']);
  expect(calls[2].params).toEqual({ refreshToken: false });
  const [command, args, opts] = launch.mock.calls[0];
  expect(command).toBe('codex');
  expect(args).toContain('app-server');
  expect(opts.env.OPENAI_API_KEY).toBeUndefined();
  expect(existsSync(opts.cwd)).toBe(false);
  expect(kill).toHaveBeenCalledOnce();
  await fetchCodexModels();
  expect(launch).toHaveBeenCalledTimes(2);
});

it('rejects API key sessions and never starts a turn or lists models for one', async () => {
  const { calls } = server({ login: 'apiKey' });
  await expect(fetchCodexModels()).rejects.toThrow('codex login');
  expect(calls.at(-1)?.method).toBe('account/read');
});

it('bounds broken pagination and hides server diagnostics', async () => {
  server({ repeat: true });
  await expect(fetchCodexModels()).rejects.toThrow('Codex App Server');
  server({ fail: true });
  await expect(fetchCodexModels()).rejects.toThrow(/^Codex App Server could not complete the request\. Check the CLI version and sign-in\.$/);
});

it('streams only the private thread, records usage and disables inherited tools', async () => {
  const { calls } = server();
  const result = streamText({ model, prompt: 'hello', maxRetries: 0 });
  expect(await result.text).toBe('OK');
  expect(await result.totalUsage).toMatchObject({ inputTokens: 50, outputTokens: 6, reasoningTokens: 4 });
  const start = calls.find(c => c.method === 'thread/start')!;
  expect(start.params).toMatchObject({
    model: 'chosen', ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', environments: [],
    config: { mcp_servers: { inherited: { enabled: false, required: false } } },
  });
  expect(launch.mock.calls[0][1]).toEqual(expect.arrayContaining(['features.hooks=false', 'features.shell_tool=false', 'features.apps=false']));
});

it('returns tool requests to Mercury and replays the result with the original call ID', async () => {
  const { calls, kill } = server();
  const execute = vi.fn(async ({ value }: { value: number }) => 'result-' + value);
  const result = await generateText({
    model, prompt: 'verify', maxRetries: 0, stopWhen: stepCountIs(2),
    tools: { verify: tool({ inputSchema: z.object({ value: z.number() }), execute }) },
  });
  expect(result.text).toBe('OK');
  expect(execute).toHaveBeenCalledOnce();
  expect(calls.find(c => c.method === 'thread/inject_items')?.params.items).toEqual([
    expect.objectContaining({ role: 'user' }),
    expect.objectContaining({ type: 'function_call', call_id: 'call_1', name: 'mercury_verify' }),
    { type: 'function_call_output', call_id: 'call_1', output: 'result-5' },
  ]);
  expect(kill).toHaveBeenCalledTimes(2);
});

it('fails closed before the prompt when inherited tools remain active', async () => {
  const { calls } = server({ unsafe: true });
  await expect(model.doGenerate({ prompt })).rejects.toThrow('isolate');
  expect(calls.some(c => c.method === 'turn/start')).toBe(false);
});

it('never answers approval requests or sends tokens to the subprocess', async () => {
  const { calls, kill } = server({ approval: true });
  await expect(model.doGenerate({ prompt })).rejects.toThrow('Codex App Server');
  expect(calls.at(-1)?.method).toBe('turn/start');
  expect(kill).toHaveBeenCalledOnce();
});

it('terminates the owned process when a pending RPC is cancelled', async () => {
  const { kill } = server({ hang: true });
  const controller = new AbortController();
  const request = withCodex(controller.signal, async () => true);
  controller.abort();
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(kill).toHaveBeenCalledOnce();
});
