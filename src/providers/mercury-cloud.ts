import { createOpenAI } from '@ai-sdk/openai';
import { generateText, streamText } from 'ai';
import { BaseProvider, type MediaEndpoint } from './base.js';
import type { ProviderConfig } from '../utils/config.js';
import type { LLMResponse, LLMStreamChunk } from './base.js';
import { logger } from '../utils/logger.js';
import type { CloudTokenStore } from '../cloud/token-store.js';

/** How often to ask Mercury Cloud again which models see images. */
const VISION_RECHECK_MS = 30 * 60_000;

export class MercuryCloudProvider extends BaseProvider {
  readonly name: string;
  readonly model: string;
  private client: ReturnType<typeof createOpenAI>;
  private modelInstance: ReturnType<ReturnType<typeof createOpenAI>['languageModel']>;
  private tokenStore: CloudTokenStore | null;
  private removeTokenListener: (() => void) | null = null;
  private readonly usesAccessKey: boolean;
  private cloudVision: boolean | undefined;
  private visionLookup: Promise<void> | null = null;
  private visionCheckedAt = 0;

  constructor(config: ProviderConfig, tokenStore: CloudTokenStore | null = null) {
    super(config);
    this.name = config.name;
    this.model = config.model;
    this.tokenStore = tokenStore;

    this.usesAccessKey = config.apiKey?.startsWith('sk-mc-') ?? false;
    const jwt = this.usesAccessKey ? config.apiKey! : tokenStore?.getJwt() ?? config.apiKey ?? 'cloud-jwt-placeholder';
    this.client = createOpenAI({
      apiKey: jwt,
      baseURL: config.baseUrl?.endsWith('/v1') ? config.baseUrl : `${config.baseUrl}/v1`,
      headers: this.cloudHeaders(),
    });
    this.modelInstance = this.client.chat(config.model);

    // Swap the cached JWT whenever the shared token store rotates. This
    // replaces the old independent 3-minute proactive refresh timer, which
    // raced the WS client for the single-use refresh token and eventually
    // burned it.
    if (tokenStore && !this.usesAccessKey) {
      this.removeTokenListener = tokenStore.addListener((tokens) => {
        this.rebuildClient(tokens.jwt);
      });
    }
    // Ask Cloud early which of its models see images, so the first turn knows.
    if ((tokenStore || this.usesAccessKey) && config.vision === undefined) this.lookUpVision();
  }

  private cloudHeaders(): Record<string, string> | undefined {
    if (!this.tokenStore) return undefined;
    return { 'X-Agent-Id': this.tokenStore.getAgentId() };
  }

  private rebuildClient(jwt: string): void {
    const baseUrl = this.config.baseUrl || '';
    this.client = createOpenAI({
      apiKey: jwt,
      baseURL: baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`,
      headers: this.cloudHeaders(),
    });
    this.modelInstance = this.client.chat(this.model);
  }

  destroy(): void {
    this.removeTokenListener?.();
    this.removeTokenListener = null;
  }

  async generateText(prompt: string, systemPrompt: string): Promise<LLMResponse> {
    await this.ensureFreshToken().catch(() => {});

    try {
      const result = await generateText({
        model: this.modelInstance,
        system: systemPrompt,
        prompt,
      });

      return {
        text: result.text,
        inputTokens: result.usage?.inputTokens ?? 0,
        outputTokens: result.usage?.outputTokens ?? 0,
        totalTokens: (result.usage?.inputTokens ?? 0) + (result.usage?.outputTokens ?? 0),
        model: this.model,
        provider: this.name,
      };
    } catch (err: any) {
      if (this.isRetryableError(err) && this.tokenStore && !this.usesAccessKey) {
        logger.warn('Mercury Cloud 401 — refreshing token and retrying...');
        try {
          const rotated = await this.tokenStore.rotate();
          this.rebuildClient(rotated.jwt);
        } catch (rotateErr: any) {
          logger.warn({ err: rotateErr.message }, 'Mercury Cloud reactive refresh failed');
          throw err;
        }
        const result = await generateText({
          model: this.modelInstance,
          system: systemPrompt,
          prompt,
        });

        return {
          text: result.text,
          inputTokens: result.usage?.inputTokens ?? 0,
          outputTokens: result.usage?.outputTokens ?? 0,
          totalTokens: (result.usage?.inputTokens ?? 0) + (result.usage?.outputTokens ?? 0),
          model: this.model,
          provider: this.name,
        };
      }
      throw err;
    }
  }

  async *streamText(prompt: string, systemPrompt: string): AsyncIterable<LLMStreamChunk> {
    await this.ensureFreshToken().catch(() => {});

    try {
      const result = streamText({
        model: this.modelInstance,
        system: systemPrompt,
        prompt,
      });

      for await (const chunk of (await result).textStream) {
        yield { text: chunk, done: false };
      }
      yield { text: '', done: true };
    } catch (err: any) {
      // streamText previously had no 401-retry path, which meant a streaming
      // chat would fail where a non-streaming chat would recover. Retry once
      // after a reactive rotation.
      if (!this.isRetryableError(err) || !this.tokenStore || this.usesAccessKey) throw err;
      logger.warn('Mercury Cloud stream 401 — refreshing token and retrying...');
      try {
        const rotated = await this.tokenStore.rotate();
        this.rebuildClient(rotated.jwt);
      } catch (rotateErr: any) {
        logger.warn({ err: rotateErr.message }, 'Mercury Cloud reactive stream refresh failed');
        throw err;
      }
      const result = streamText({
        model: this.modelInstance,
        system: systemPrompt,
        prompt,
      });
      for await (const chunk of (await result).textStream) {
        yield { text: chunk, done: false };
      }
      yield { text: '', done: true };
    }
  }

  isAvailable(): boolean {
    return this.config.model.length > 0;
  }

  private isRetryableError(err: any): boolean {
    const status = err?.statusCode ?? err?.status ?? err?.response?.status;
    if (typeof status === 'number') return status === 401;
    const msg = err?.message || '';
    return msg.includes('401') || msg.includes('Unauthorized');
  }

  async ensureFreshToken(): Promise<void> {
    if (!this.tokenStore || this.usesAccessKey) return;
    try {
      const jwt = await this.tokenStore.rotateIfExpired();
      this.rebuildClient(jwt);
    } catch (err: any) {
      logger.warn({ err: err.message }, 'Mercury Cloud token refresh failed');
    }
  }

  async mediaEndpoint(): Promise<MediaEndpoint | undefined> {
    await this.ensureFreshToken().catch(() => {});
    const baseUrl = this.config.baseUrl || '';
    const jwt = this.usesAccessKey ? this.config.apiKey : this.tokenStore?.getJwt() ?? this.config.apiKey;
    if (!baseUrl || !jwt) return undefined;
    return {
      baseUrl: baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`,
      headers: { Authorization: `Bearer ${jwt}`, ...(this.cloudHeaders() ?? {}) },
    };
  }

  /**
   * Whether this model sees images (photos, screenshots, images from tools):
   * what the owner declared (`providers.mercuryCloud.vision`), else what
   * Mercury Cloud's model list says (`vision`), else unknown and the model's
   * name decides. The lookup runs in the background, so a turn never waits.
   */
  override get seesImages(): boolean | undefined {
    if (this.config.vision !== undefined) return this.config.vision;
    this.lookUpVision();
    return this.cloudVision;
  }

  private lookUpVision(): void {
    if (this.visionLookup || Date.now() - this.visionCheckedAt < VISION_RECHECK_MS) return;
    this.visionLookup = (async () => {
      const endpoint = await this.mediaEndpoint();
      if (!endpoint) return;
      const res = await fetch(`${endpoint.baseUrl}/models`, { headers: endpoint.headers, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return;
      const body = await res.json() as { data?: Array<{ id?: unknown; vision?: unknown }> };
      const entry = Array.isArray(body.data) ? body.data.find((model) => model?.id === this.model) : undefined;
      // An older Cloud doesn't say; then the name decides, as before.
      if (typeof entry?.vision === 'boolean') this.cloudVision = entry.vision;
    })()
      .catch((err) => logger.debug({ err: err instanceof Error ? err.message : String(err) }, 'Could not ask Mercury Cloud which models see images'))
      .finally(() => {
        this.visionCheckedAt = Date.now();
        this.visionLookup = null;
      });
  }

  async getModelInstanceAsync(): Promise<any> {
    await this.ensureFreshToken();
    return this.modelInstance;
  }

  getModelInstance(): any {
    if (!this.usesAccessKey && this.tokenStore?.isJwtNearExpiry()) {
      this.tokenStore.rotateIfExpired().catch((err) => {
        logger.warn({ err: err.message }, 'Mercury Cloud token refresh failed in getModelInstance');
      });
    }
    return this.modelInstance;
  }
}
