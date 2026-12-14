/**
 * Meaning-based recall for beliefs (ADR-055).
 *
 * Keyword search (FTS5) only finds a belief that shares words with the
 * question: "what was my deployment preference?" never reached "prefers
 * Docker over Kubernetes". Each belief now also gets an embedding, and recall
 * merges the keyword list with the nearest beliefs by meaning.
 *
 * Embeddings come from the provider Mercury already chats with (its
 * OpenAI-compatible `/embeddings` endpoint), or one the owner names in
 * `memory.embeddings`. Belief text already goes to that provider in every
 * prompt, so this sends nowhere new; a key for some other provider is never
 * used on its own. With no embedding provider, or when a call is slow or
 * fails, recall is keyword-only, as before.
 *
 * Vectors live next to the beliefs (`belief_vectors`, Float32 blobs) and are
 * compared in memory: an owner has hundreds to a few thousand beliefs, so a
 * full scan is well under a millisecond and needs no native extension, which
 * keeps the single-file Bun builds and Termux working.
 */
import { createHash } from 'node:crypto';
import type { SqliteDatabase } from '../utils/sqlite-driver.js';
import type { MercuryConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';

/**
 * Cosine below which a belief is not offered as related in meaning. Small
 * embedding models put unrelated short sentences around 0.1–0.25 and
 * related ones from about 0.35 up.
 */
export const MIN_MEANING_SCORE = 0.3;

/**
 * Models differ in where unrelated sentences land: nomic-embed-text puts
 * them at 0.3–0.45, so a fixed floor let every belief through. With enough
 * beliefs to measure the spread, a belief must also stand out from the rest
 * for this question: at least the mean plus SPREAD_K standard deviations.
 * Measured on nomic-embed-text with 12 beliefs and 10 reworded questions:
 * the right belief passed 10/10, 2 wrong ones came along in all, and 5
 * unrelated questions let through 4 beliefs in all (a fixed 0.3: every one).
 */
export const SPREAD_K = 1.5;
/** Fewer beliefs than this and the spread means little: the floor alone decides. */
export const SPREAD_MIN_BELIEFS = 8;

export interface Embedder {
  /** `provider:model`: vectors from different models are never compared. */
  readonly id: string;
  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>;
}

/** The model to use on a provider when the owner did not name one, or undefined when it has none we know. */
export function defaultEmbeddingModel(provider: string, baseUrl: string): string | undefined {
  const host = (() => { try { return new URL(baseUrl).hostname; } catch { return ''; } })();
  if (host === 'api.openai.com') return 'text-embedding-3-small';
  if (host === 'openrouter.ai') return 'openai/text-embedding-3-small';
  if (host === 'generativelanguage.googleapis.com') return 'gemini-embedding-001';
  if (provider === 'ollamaLocal') return 'nomic-embed-text';
  return undefined;
}

/**
 * The embedder for this Mercury: `memory.embeddings` when set, otherwise the
 * default chat provider's, otherwise none.
 */
export function resolveEmbedder(config: MercuryConfig, defaultProvider: string | undefined, fetchImpl: typeof fetch = fetch): Embedder | null {
  const settings = config.memory.embeddings;
  if (settings?.enabled === false) return null;
  const providers = config.providers as unknown as Record<string, { name?: string; apiKey?: string; baseUrl?: string; enabled?: boolean } | undefined>;
  const find = (n: string) => providers[n] ?? Object.values(providers).find((p) => p?.name === n);
  const explicit = settings?.provider?.trim();
  const name = explicit || defaultProvider;
  if (name) {
    const pc = find(name);
    const model = pc?.baseUrl ? (settings?.model?.trim() || defaultEmbeddingModel(name, pc.baseUrl)) : undefined;
    if (pc?.baseUrl && model) return openAiCompatEmbedder({ provider: name, baseUrl: pc.baseUrl, apiKey: pc.apiKey ?? '', model }, fetchImpl);
    if (explicit) return null;
  }
  // The chat provider has no embeddings (Anthropic, DeepSeek…): a local Ollama
  // the owner turned on embeds on this machine, so nothing goes anywhere new.
  const local = find('ollamaLocal');
  if (local?.enabled && local.baseUrl) {
    return openAiCompatEmbedder({ provider: 'ollamaLocal', baseUrl: local.baseUrl, apiKey: '', model: settings?.model?.trim() || 'nomic-embed-text' }, fetchImpl);
  }
  return null;
}

export function openAiCompatEmbedder(
  opts: { provider: string; baseUrl: string; apiKey: string; model: string },
  fetchImpl: typeof fetch = fetch,
): Embedder {
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/embeddings`;
  return {
    id: `${opts.provider}:${opts.model}`,
    async embed(texts, signal) {
      if (texts.length === 0) return [];
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
        body: JSON.stringify({ model: opts.model, input: texts }),
        signal,
      });
      if (!res.ok) throw new Error(`embeddings ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
      const body = await res.json() as { data?: Array<{ index?: number; embedding?: number[] }> };
      const rows = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (rows.length !== texts.length || rows.some((r) => !Array.isArray(r.embedding) || r.embedding.length === 0)) {
        throw new Error('embeddings: malformed response');
      }
      return rows.map((r) => normalize(Float32Array.from(r.embedding!)));
    },
  };
}

function normalize(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const n = Math.sqrt(sum);
  if (n > 0) for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

/** Vectors are unit length, so the dot product is the cosine. */
export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function beliefText(b: { statement: string; detail: string | null }): string {
  return b.detail ? `${b.statement}. ${b.detail}` : b.statement;
}

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

function toBlob(v: Float32Array): Uint8Array {
  return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
}

function fromBlob(raw: unknown): Float32Array | null {
  if (!(raw instanceof Uint8Array) || raw.byteLength % 4 !== 0) return null;
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

/** The `belief_vectors` table and an in-memory copy for one model. */
export class BeliefVectorStore {
  private cache: { model: string; vectors: Map<string, Float32Array> } | null = null;

  constructor(private db: SqliteDatabase) {}

  init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS belief_vectors (
        belief_id TEXT PRIMARY KEY,
        model TEXT NOT NULL,
        text_hash TEXT NOT NULL,
        vec BLOB NOT NULL
      );
    `);
  }

  /** Beliefs still in use whose vector is missing, from another model, or for older wording. */
  pending(ownerKey: string, model: string, limit: number): Array<{ id: string; text: string; hash: string }> {
    const rows = this.db.prepare(`
      SELECT b.id AS id, b.statement AS statement, b.detail AS detail, v.model AS model, v.text_hash AS hash
      FROM beliefs b LEFT JOIN belief_vectors v ON v.belief_id = b.id
      WHERE b.owner_key = ? AND b.status IN ('candidate','held','confirmed','contested')
      ORDER BY b.updated_at DESC`).all(ownerKey) as Array<{ id: string; statement: string; detail: string | null; model: string | null; hash: string | null }>;
    const out: Array<{ id: string; text: string; hash: string }> = [];
    for (const r of rows) {
      const text = beliefText(r);
      const hash = hashOf(text);
      if (r.model === model && r.hash === hash) continue;
      out.push({ id: r.id, text, hash });
      if (out.length >= limit) break;
    }
    return out;
  }

  put(rows: Array<{ id: string; hash: string; vec: Float32Array }>, model: string): void {
    const stmt = this.db.prepare('INSERT OR REPLACE INTO belief_vectors (belief_id, model, text_hash, vec) VALUES (?, ?, ?, ?)');
    for (const r of rows) stmt.run(r.id, model, r.hash, toBlob(r.vec));
    if (this.cache?.model === model) for (const r of rows) this.cache.vectors.set(r.id, r.vec);
  }

  /** Every stored vector for this model, by belief id. */
  all(model: string): Map<string, Float32Array> {
    if (this.cache?.model === model) return this.cache.vectors;
    const vectors = new Map<string, Float32Array>();
    const rows = this.db.prepare('SELECT belief_id AS id, vec FROM belief_vectors WHERE model = ?').all(model) as Array<{ id: string; vec: unknown }>;
    for (const r of rows) {
      const v = fromBlob(r.vec);
      if (v) vectors.set(r.id, v);
    }
    this.cache = { model, vectors };
    return vectors;
  }

  /**
   * Belief ids nearest to `query`, best first: at or above `minScore`, and,
   * with SPREAD_MIN_BELIEFS or more, standing out from the rest by SPREAD_K
   * standard deviations.
   */
  nearest(query: Float32Array, model: string, limit: number, minScore: number): Array<{ id: string; score: number }> {
    const all: Array<{ id: string; score: number }> = [];
    for (const [id, v] of this.all(model)) all.push({ id, score: cosine(query, v) });
    let cut = minScore;
    if (all.length >= SPREAD_MIN_BELIEFS) {
      const mean = all.reduce((n, s) => n + s.score, 0) / all.length;
      const sd = Math.sqrt(all.reduce((n, s) => n + (s.score - mean) ** 2, 0) / all.length);
      cut = Math.max(minScore, mean + SPREAD_K * sd);
    }
    return all.filter((s) => s.score >= cut).sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

/**
 * Keyword and meaning lists merged by reciprocal rank: a belief high on
 * either list ranks high, and one on both ranks highest.
 */
export function fuseRanks(lists: string[][], k = 60): string[] {
  const score = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (k + rank + 1)));
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Embeds beliefs in the background and the owner's question on the way to the reply. */
export class SemanticRecall {
  private pausedUntil = 0;
  private indexing: Promise<number> | null = null;
  private queryCache = new Map<string, Float32Array>();
  private warned = false;

  constructor(
    private embedder: Embedder,
    private store: BeliefVectorStore,
    private ownerKey: string,
    private opts: { batch?: number; queryTimeoutMs?: number; pauseMs?: number } = {},
  ) {}

  get model(): string { return this.embedder.id; }

  private usable(): boolean { return Date.now() >= this.pausedUntil; }

  private fail(err: unknown, what: string): void {
    // A missing model or a bad key fails every call: back off instead of
    // paying a round-trip on every turn, and say so once.
    this.pausedUntil = Date.now() + (this.opts.pauseMs ?? 30 * 60_000);
    const message = err instanceof Error ? err.message : String(err);
    if (!this.warned) {
      this.warned = true;
      logger.warn({ embedder: this.embedder.id, err: message }, `Memory: ${what} failed — using keyword recall only for now (set memory.embeddings to choose a provider, or enabled: false)`);
    } else {
      logger.debug({ embedder: this.embedder.id, err: message }, `Memory: ${what} failed`);
    }
  }

  /** Embed beliefs that have no current vector. One run at a time; returns how many were stored. */
  index(): Promise<number> {
    if (this.indexing) return this.indexing;
    if (!this.usable()) return Promise.resolve(0);
    const run = (async () => {
      let stored = 0;
      try {
        for (;;) {
          const batch = this.store.pending(this.ownerKey, this.model, this.opts.batch ?? 64);
          if (batch.length === 0) break;
          const vecs = await this.embedder.embed(batch.map((b) => b.text), AbortSignal.timeout(30_000));
          this.store.put(batch.map((b, i) => ({ id: b.id, hash: b.hash, vec: vecs[i] })), this.model);
          stored += batch.length;
          if (batch.length < (this.opts.batch ?? 64)) break;
        }
        if (stored > 0) logger.debug({ stored, embedder: this.model }, 'Memory: beliefs embedded');
      } catch (err) {
        this.fail(err, 'embedding beliefs');
      }
      return stored;
    })();
    // Cleared after the assignment: a run with nothing to do settles at once,
    // and clearing inside it left the finished run in place forever.
    this.indexing = run;
    void run.finally(() => { if (this.indexing === run) this.indexing = null; });
    return this.indexing;
  }

  /** The question's vector, or null when embeddings are paused, slow or failing. */
  async embedQuery(query: string): Promise<Float32Array | null> {
    const key = query.trim().toLowerCase().slice(0, 500);
    if (!key || !this.usable()) return null;
    const hit = this.queryCache.get(key);
    if (hit) return hit;
    try {
      const [vec] = await this.embedder.embed([key], AbortSignal.timeout(this.opts.queryTimeoutMs ?? 1500));
      this.queryCache.set(key, vec);
      if (this.queryCache.size > 100) this.queryCache.delete(this.queryCache.keys().next().value!);
      return vec;
    } catch (err) {
      // One slow answer is not a broken provider: skip this turn, keep trying.
      if ((err as Error)?.name === 'TimeoutError') {
        logger.debug({ embedder: this.embedder.id }, 'Memory: question embedding timed out — keyword recall this turn');
      } else {
        this.fail(err, 'embedding the question');
      }
      return null;
    }
  }
}
