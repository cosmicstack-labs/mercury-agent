import { generateText, streamText } from 'ai';
import type { ProviderConfig } from '../utils/config.js';
import { effectiveReasoning } from '../utils/model-prefs.js';
import { BaseProvider, type LLMResponse, type LLMStreamChunk } from './base.js';
import { startCodexThread, withCodex } from './codex-app-server.js';
import type { WireModel } from './reasoning-wire.js';

type Options = Parameters<WireModel['doGenerate']>[0];
type Result = Awaited<ReturnType<WireModel['doGenerate']>>;
type Usage = Result['usage'];

const toolName = (name: string) => 'mercury_' + name;

function prepare(options: Options) {
  const instructions: string[] = [];
  const history: object[] = [];
  const input: object[] = [];
  for (const [index, message] of options.prompt.entries()) {
    if (message.role === 'system') {
      instructions.push(message.content);
      continue;
    }
    // Only the new user message starts a turn. Replay history with its
    // original roles, including tool call IDs and results.
    const current = index === options.prompt.length - 1 && message.role === 'user';
    for (const part of message.content) {
      if (part.type === 'text') {
        if (current) input.push({ type: 'text', text: part.text, text_elements: [] });
        else history.push({
          type: 'message', role: message.role,
          content: [{ type: message.role === 'assistant' ? 'output_text' : 'input_text', text: part.text }],
        });
      } else if (part.type === 'file') {
        if (!part.mediaType.startsWith('image/') || part.data instanceof URL) {
          throw new Error('Codex accepts text and inline images only.');
        }
        const image = typeof part.data === 'string' ? part.data : Buffer.from(part.data).toString('base64');
        const url = 'data:' + part.mediaType + ';base64,' + image;
        if (current) input.push({ type: 'image', url });
        else history.push({ type: 'message', role: message.role, content: [{ type: 'input_image', image_url: url }] });
      } else if (part.type === 'tool-call') {
        history.push({ type: 'function_call', name: toolName(part.toolName), call_id: part.toolCallId, arguments: JSON.stringify(part.input) });
      } else if (part.type === 'tool-result') {
        const value = part.output.type === 'execution-denied' ? part.output.reason ?? 'Denied' : part.output.value;
        history.push({ type: 'function_call_output', call_id: part.toolCallId, output: typeof value === 'string' ? value : JSON.stringify(value) });
      }
    }
  }
  if (!input.length) input.push({ type: 'text', text: 'Continue from the preceding conversation.', text_elements: [] });

  const choice = options.toolChoice;
  const tools = (options.tools ?? []).flatMap(tool => {
    if (tool.type !== 'function' || choice?.type === 'none' || (choice?.type === 'tool' && choice.toolName !== tool.name)) return [];
    return [{
      type: 'function', name: toolName(tool.name), description: tool.description ?? tool.name,
      inputSchema: tool.inputSchema, deferLoading: false,
    }];
  });
  if (choice?.type === 'tool' || choice?.type === 'required') instructions.push('Call one of the supplied Mercury tools.');
  return { instructions: instructions.join('\n\n') || 'You are a helpful assistant.', history, input, tools };
}

async function step(model: string, options: Options, signal: AbortSignal, delta?: (text: string) => void): Promise<Result> {
  const { instructions, history, input, tools } = prepare(options);
  return withCodex(signal, async client => {
    const threadId = await startCodexThread(client, model, instructions, tools);
    if (history.length) await client.call('thread/inject_items', { threadId, items: history });
    let text = '';
    const content: Result['content'] = [];
    const usage: Usage = {
      inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: undefined, text: undefined, reasoning: undefined },
    };
    const params = {
      threadId, input, environments: [], effort: effectiveReasoning('codex', model),
      outputSchema: options.responseFormat?.type === 'json' ? options.responseFormat.schema : undefined,
    };
    for await (const frame of client.turn(params)) {
      const p = frame.params;
      if (p?.threadId !== threadId) continue;
      if (frame.method === 'item/agentMessage/delta' && p.delta) {
        text += p.delta;
        delta?.(p.delta);
      } else if (frame.method === 'thread/tokenUsage/updated' && p.tokenUsage?.last) {
        const u = p.tokenUsage.last;
        usage.inputTokens = { total: u.inputTokens, noCache: u.inputTokens - u.cachedInputTokens, cacheRead: u.cachedInputTokens, cacheWrite: undefined };
        usage.outputTokens = { total: u.outputTokens, text: u.outputTokens - u.reasoningOutputTokens, reasoning: u.reasoningOutputTokens };
      } else if (frame.method === 'item/tool/call') {
        // End the ephemeral step here. The AI SDK dispatches this through
        // Mercury's own tool permissions and passes the result to the next step.
        const tool = tools.find(t => t.name === p.tool);
        if (!tool || !p.callId || p.arguments === undefined) throw new Error('Codex requested a tool outside the Mercury tool list.');
        content.push({ type: 'tool-call', toolCallId: p.callId, toolName: tool.name.slice('mercury_'.length), input: JSON.stringify(p.arguments) });
        break;
      } else if (frame.method === 'turn/completed') {
        if (p.turn?.status !== 'completed' || !text) throw new Error('Codex did not complete this turn. Check the selected model and sign-in.');
        break;
      }
    }
    const usedTool = content.length > 0;
    if (text) content.unshift({ type: 'text', text });
    return { content, usage, finishReason: { unified: usedTool ? 'tool-calls' : 'stop', raw: undefined }, warnings: [] };
  });
}

function turnSignal(options: Options, extra?: AbortSignal) {
  const signals = [AbortSignal.timeout(300_000)];
  if (options.abortSignal) signals.push(options.abortSignal);
  if (extra) signals.push(extra);
  return AbortSignal.any(signals);
}

export class CodexProvider extends BaseProvider {
  readonly name = 'codex';
  readonly model: string;

  constructor(config: ProviderConfig) {
    super(config);
    this.model = config.model;
  }

  isAvailable(): boolean {
    return this.config.enabled && !!this.model;
  }

  getModelInstance(): WireModel {
    if (!this.isAvailable()) throw new Error('Enable Codex in "mercury doctor" first.');
    const model = this.model;
    return {
      provider: this.name, modelId: model, specificationVersion: 'v3', supportedUrls: {},
      doGenerate: options => step(model, options, turnSignal(options)),
      async doStream(options) {
        const cancel = new AbortController();
        const signal = turnSignal(options, cancel.signal);
        return { stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            let started = false;
            void step(model, options, signal, delta => {
              if (!started) controller.enqueue({ type: 'text-start', id: 'reply' });
              started = true;
              controller.enqueue({ type: 'text-delta', id: 'reply', delta });
            }).then(result => {
              if (cancel.signal.aborted) return;
              if (started) controller.enqueue({ type: 'text-end', id: 'reply' });
              for (const item of result.content) if (item.type === 'tool-call') controller.enqueue(item);
              controller.enqueue({ type: 'finish', finishReason: result.finishReason, usage: result.usage });
              controller.close();
            }).catch(error => controller.error(error));
          },
          cancel() { cancel.abort(); },
        }) };
      },
    };
  }

  async generateText(prompt: string, systemPrompt: string): Promise<LLMResponse> {
    const { text, usage } = await generateText({ model: this.getModelInstance(), prompt, system: systemPrompt });
    return {
      text, provider: this.name, model: this.model,
      inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, totalTokens: usage.totalTokens ?? 0,
    };
  }

  async *streamText(prompt: string, systemPrompt: string): AsyncIterable<LLMStreamChunk> {
    const result = streamText({ model: this.getModelInstance(), prompt, system: systemPrompt });
    for await (const text of result.textStream) yield { text, done: false };
    yield { text: '', done: true };
  }
}
