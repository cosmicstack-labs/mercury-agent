import { createOpenAI } from '@ai-sdk/openai';
import { wrapLanguageModel } from 'ai';
import { BaseProvider } from './base.js';
import type { ProviderConfig } from '../utils/config.js';
import type { LLMResponse, LLMStreamChunk } from './base.js';
import {
  CHATGPT_BACKEND_API, fetchWithChatGPTSession, getValidChatGPTSession, loadChatGPTSession, type ChatGPTSession,
} from '../auth/chatgpt-session.js';
import { applyReasoningToBody, effectiveReasoning } from '../utils/model-prefs.js';

// Fields the codex endpoint does not accept
const UNSUPPORTED_FIELDS = [
  'max_output_tokens', 'temperature', 'top_p',
  'frequency_penalty', 'presence_penalty',
  'service_tier', 'user',
];

/**
 * Sanitise an outgoing request body for the ChatGPT codex/responses endpoint.
 */
function sanitiseBody(raw: string, providerName: string): string {
  const body = JSON.parse(raw);

  // User-chosen reasoning level for this model (dashboard reasoning picker),
  // and a summary of the reasoning so a screen can show the model thinking
  // (the Codex backend serves summaries on every ChatGPT plan).
  if (typeof body.model === 'string') applyReasoningToBody(body, effectiveReasoning(providerName, body.model), { summary: true });

  // Required
  body.store = false;
  body.stream = true;
  if (!body.instructions) body.instructions = 'You are a helpful assistant.';

  // Strip unsupported & undefined/null
  for (const key of UNSUPPORTED_FIELDS) delete body[key];
  for (const key of Object.keys(body)) {
    if (body[key] === undefined || body[key] === null) delete body[key];
  }

  return JSON.stringify(body);
}

/**
 * Consume an SSE stream and build a complete Responses API JSON payload.
 * The codex endpoint's `response.completed` event has empty `output`,
 * so we reconstruct it from intermediate events.
 * Returns a synthetic JSON Response so the SDK's doGenerate can parse it.
 */
export async function sseToJsonResponse(sseResponse: Response): Promise<Response> {
  const text = await sseResponse.text();
  const lines = text.split('\n');

  let responseObj: Record<string, any> | null = null;
  const outputItems: Record<string, any>[] = [];
  const contentParts: Map<string, any[]> = new Map(); // itemId → parts[]

  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    const data = line.slice(6).trim();
    if (data === '[DONE]') continue;

    let parsed: any;
    try { parsed = JSON.parse(data); } catch { continue; }

    switch (parsed.type) {
      case 'response.completed':
        responseObj = parsed.response;
        break;
      case 'response.output_item.added':
        if (parsed.item) {
          outputItems[parsed.output_index] = { ...parsed.item, content: [] };
        }
        break;
      case 'response.output_item.done':
        // The finished item: a tool call's arguments and a reasoning item's
        // encrypted content only arrive here (when added, a call's arguments
        // are still ""). Keep text already collected if this one has none.
        if (parsed.item && parsed.output_index !== undefined) {
          const prev = outputItems[parsed.output_index];
          const content = Array.isArray(parsed.item.content) && parsed.item.content.length ? parsed.item.content : prev?.content ?? [];
          outputItems[parsed.output_index] = { ...prev, ...parsed.item, content };
        }
        break;
      case 'response.function_call_arguments.done':
        // Older streams may finish a call's arguments without an item.done.
        if (parsed.output_index !== undefined && typeof parsed.arguments === 'string') {
          const item = outputItems[parsed.output_index];
          if (item) item.arguments = parsed.arguments;
        }
        break;
      case 'response.output_text.done':
        // Attach completed text to the right output item
        if (parsed.output_index !== undefined) {
          const item = outputItems[parsed.output_index];
          if (item) {
            if (!item.content) item.content = [];
            item.content[parsed.content_index ?? 0] = {
              type: 'output_text',
              text: parsed.text ?? '',
              annotations: [],
            };
          }
        }
        break;
      case 'response.content_part.done':
        // Also capture from content_part.done as fallback
        if (parsed.part && parsed.output_index !== undefined) {
          const item = outputItems[parsed.output_index];
          if (item && !item.content?.[parsed.content_index ?? 0]) {
            if (!item.content) item.content = [];
            item.content[parsed.content_index ?? 0] = parsed.part;
          }
        }
        break;
    }
  }

  if (!responseObj) {
    return new Response(JSON.stringify({ error: { message: 'No response.completed event found' } }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Reconstruct output with the text we collected
  responseObj.output = outputItems.filter(Boolean);

  return new Response(JSON.stringify(responseObj), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

export class ChatGPTWebProvider extends BaseProvider {
  readonly name: string;
  readonly model: string;
  private cachedModelInstance: any = null;

  constructor(config: ProviderConfig) {
    super(config);
    this.name = config.name;
    this.model = config.model;
  }

  async generateText(_prompt: string, _systemPrompt: string): Promise<LLMResponse> {
    throw new Error('Use getModelInstance() with the AI SDK agent loop');
  }

  async *streamText(_prompt: string, _systemPrompt: string): AsyncIterable<LLMStreamChunk> {
    throw new Error('Use getModelInstance() with the AI SDK agent loop');
  }

  isAvailable(): boolean {
    // An expired access token can still be renewed before the request.
    return !!loadChatGPTSession()?.accountId;
  }

  getModelInstance(): any {
    if (!this.cachedModelInstance) {
      const client = createOpenAI({
        apiKey: 'chatgpt-oauth-token', // dummy — real auth is in custom fetch
        baseURL: `${CHATGPT_BACKEND_API}/codex`,
        fetch: async (url, init) => {
          // The SDK can reuse this client across turns and token rotations.
          const session = await getValidChatGPTSession();
          if (!session?.accountId) throw new Error('Check your ChatGPT sign-in with `mercury doctor`.');

          // Detect whether the SDK requested streaming
          let wasStreaming = false;
          const modifiedInit = { ...init };

          if (init?.body && typeof init.body === 'string') {
            try {
              const parsed = JSON.parse(init.body);
              wasStreaming = parsed.stream === true;
            } catch { /* ignore */ }

            try {
              modifiedInit.body = sanitiseBody(init.body, this.name);
            } catch { /* pass through */ }
          }

          const send = (current: ChatGPTSession) => {
            const headers = new Headers(init?.headers);
            headers.set('Authorization', `Bearer ${current.accessToken}`);
            headers.set('ChatGPT-Account-Id', current.accountId);
            headers.set('User-Agent', `mercury-agent/1.0 (${process.platform} ${process.arch})`);
            headers.delete('api-key');
            return globalThis.fetch(url, { ...modifiedInit, headers, redirect: 'error' });
          };
          const response = typeof modifiedInit.body === 'string'
            ? await fetchWithChatGPTSession(session, send, init?.signal)
            : await send(session);

          // If the SDK did NOT request streaming (doGenerate path),
          // the codex endpoint still returns SSE because we forced stream:true.
          // Consume the SSE and return a synthetic JSON response.
          if (!wasStreaming && response.ok) {
            return sseToJsonResponse(response);
          }

          return response;
        },
      });

      // Use the Responses API (not Chat Completions). The codex endpoint only
      // works with store:false (sanitiseBody forces it), so the SDK must know
      // too: otherwise it replays earlier reasoning/tool items as
      // `item_reference` ids, which the server rejects as "not found" on the
      // first call after a tool runs. Requesting encrypted reasoning lets
      // those items be sent back inline instead, as the Codex CLI does.
      this.cachedModelInstance = wrapLanguageModel({
        model: client.responses(this.model as any),
        middleware: {
          specificationVersion: 'v3',
          transformParams: async ({ params }) => {
            const openai = (params.providerOptions?.openai ?? {}) as { include?: string[] } & Record<string, unknown>;
            const include = new Set<string>([...(openai.include ?? []), 'reasoning.encrypted_content']);
            return {
              ...params,
              providerOptions: {
                ...params.providerOptions,
                openai: { ...openai, store: false, include: [...include] },
              },
            };
          },
        },
      });
    }

    return this.cachedModelInstance;
  }
}
