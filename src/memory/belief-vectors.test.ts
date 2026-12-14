import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecondBrainDB, isBetterSqlite3Available } from './second-brain-db.js';
import { BeliefStore } from './beliefs.js';
import {
  BeliefVectorStore, MIN_MEANING_SCORE, SemanticRecall, cosine, defaultEmbeddingModel, fuseRanks,
  openAiCompatEmbedder, resolveEmbedder, type Embedder,
} from './belief-vectors.js';
import type { MercuryConfig } from '../utils/config.js';

const sqliteAvailable = isBetterSqlite3Available();
const dirs: string[] = [];
const dbs: SecondBrainDB[] = [];

function make() {
  const dir = mkdtempSync(join(tmpdir(), 'mercury-vectors-'));
  dirs.push(dir);
  const db = new SecondBrainDB(join(dir, 'sb.db'));
  db.init();
  dbs.push(db);
  const beliefs = new BeliefStore(db.connection, 'user:owner');
  beliefs.init();
  const vectors = new BeliefVectorStore(db.connection);
  vectors.init();
  return { beliefs, vectors };
}

afterEach(() => {
  while (dbs.length) { try { dbs.pop()!.close(); } catch { /* already closed */ } }
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/**
 * A stand-in embedding model: each text maps onto a few "concepts", so two
 * sentences with no word in common can still be close in meaning, the way
 * a real model places them.
 */
const CONCEPTS: Array<[RegExp, number]> = [
  [/docker|kubernetes|deploy|container|hosting/i, 0],
  [/coffee|tea|drink/i, 1],
  [/morning|early|wake/i, 2],
  [/typescript|javascript|code/i, 3],
];
function fakeEmbedder(calls: string[][] = []): Embedder {
  return {
    id: 'fake:concepts',
    async embed(texts) {
      calls.push(texts);
      return texts.map((t) => {
        const v = new Float32Array(5);
        for (const [re, i] of CONCEPTS) if (re.test(t)) v[i] = 1;
        v[4] = 0.2; // a little shared noise, as real vectors have
        const n = Math.hypot(...v);
        return v.map((x) => x / n);
      });
    },
  };
}

function held(beliefs: BeliefStore, statement: string): string {
  const r = beliefs.apply({ op: 'owner_stated', kind: 'preference', statement, excerpt: statement, sessionId: 's1' })!;
  return r.belief.id;
}

describe.skipIf(!sqliteAvailable)('meaning-based recall', () => {
  it('finds a belief that shares no words with the question (the Docker example)', async () => {
    const { beliefs, vectors } = make();
    const docker = held(beliefs, 'Prefers Docker over Kubernetes for side projects');
    held(beliefs, 'Drinks coffee black, no sugar');
    const question = 'what was my deployment preference again';

    // Keyword search alone misses it.
    expect(beliefs.searchRelevant(question, 5).map((b) => b.id)).not.toContain(docker);

    const recall = new SemanticRecall(fakeEmbedder(), vectors, 'user:owner');
    expect(await recall.index()).toBe(2);
    const vec = (await recall.embedQuery(question))!;
    const near = vectors.nearest(vec, recall.model, 20, MIN_MEANING_SCORE);
    const found = beliefs.searchHybrid(question, near, 5);
    expect(found[0]?.id).toBe(docker);
    expect(found.map((b) => b.statement)).not.toContain('Drinks coffee black, no sugar');
  });

  it('keeps keyword hits and ranks a belief on both lists first', async () => {
    const { beliefs, vectors } = make();
    const both = held(beliefs, 'Prefers Docker containers for deploys');
    const keywordOnly = held(beliefs, 'Docker Desktop license is paid by the company');
    const recall = new SemanticRecall(fakeEmbedder(), vectors, 'user:owner');
    await recall.index();
    const vec = (await recall.embedQuery('docker deploy'))!;
    const found = beliefs.searchHybrid('docker deploy', vectors.nearest(vec, recall.model, 20, MIN_MEANING_SCORE), 5).map((b) => b.id);
    expect(found[0]).toBe(both);
    expect(found).toContain(keywordOnly);
  });

  it('embeds only new or reworded beliefs, and survives a reopen (blob round-trip)', async () => {
    const { beliefs, vectors } = make();
    const id = held(beliefs, 'Wakes up early and works best in the morning');
    const calls: string[][] = [];
    const recall = new SemanticRecall(fakeEmbedder(calls), vectors, 'user:owner');
    await recall.index();
    expect(await recall.index()).toBe(0);
    expect(calls).toHaveLength(1);

    beliefs.edit(id, { statement: 'Works best early in the morning, before 9' });
    expect(await recall.index()).toBe(1);

    const fresh = new BeliefVectorStore((vectors as unknown as { db: ConstructorParameters<typeof BeliefVectorStore>[0] }).db);
    const stored = fresh.all('fake:concepts').get(id)!;
    expect(stored).toBeInstanceOf(Float32Array);
    expect(cosine(stored, stored)).toBeCloseTo(1, 5);
  });

  it('a failing provider falls back to keywords and backs off instead of retrying every turn', async () => {
    const { vectors } = make();
    const embed = vi.fn(async () => { throw new Error('embeddings 404: model not found'); });
    const recall = new SemanticRecall({ id: 'x:y', embed }, vectors, 'user:owner');
    expect(await recall.embedQuery('hello there')).toBeNull();
    expect(await recall.embedQuery('another question')).toBeNull();
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it('a slow answer skips one turn without backing off', async () => {
    const { vectors } = make();
    let n = 0;
    const embed = vi.fn(async () => {
      n++;
      if (n === 1) { const e = new Error('slow'); e.name = 'TimeoutError'; throw e; }
      return [new Float32Array([1, 0])];
    });
    const recall = new SemanticRecall({ id: 'x:y', embed }, vectors, 'user:owner');
    expect(await recall.embedQuery('first')).toBeNull();
    expect(await recall.embedQuery('second')).not.toBeNull();
  });
});

describe('embedding provider choice', () => {
  const config = (providers: Record<string, unknown>, embeddings?: unknown) =>
    ({ providers, memory: { embeddings } }) as unknown as MercuryConfig;

  it('uses the chat provider when it has embeddings', () => {
    const c = config({ openai: { name: 'openai', apiKey: 'k', baseUrl: 'https://api.openai.com/v1' } });
    expect(resolveEmbedder(c, 'openai')?.id).toBe('openai:text-embedding-3-small');
  });

  it('never sends to another provider just because its key is set', () => {
    const c = config({
      openai: { name: 'openai', apiKey: 'k', baseUrl: 'https://api.openai.com/v1' },
      deepseek: { name: 'deepseek', apiKey: 'k', baseUrl: 'https://api.deepseek.com' },
    });
    expect(resolveEmbedder(c, 'deepseek')).toBeNull();
  });

  it('falls back to a local Ollama the owner turned on, never to another cloud provider', () => {
    const c = config({
      anthropic: { name: 'anthropic', apiKey: 'k', baseUrl: 'https://api.anthropic.com' },
      openai: { name: 'openai', apiKey: 'k', baseUrl: 'https://api.openai.com/v1' },
      ollamaLocal: { name: 'ollamaLocal', baseUrl: 'http://127.0.0.1:11434/v1', enabled: true },
    });
    expect(resolveEmbedder(c, 'anthropic')?.id).toBe('ollamaLocal:nomic-embed-text');
    const off = config({
      anthropic: { name: 'anthropic', apiKey: 'k', baseUrl: 'https://api.anthropic.com' },
      ollamaLocal: { name: 'ollamaLocal', baseUrl: 'http://127.0.0.1:11434/v1', enabled: false },
    });
    expect(resolveEmbedder(off, 'anthropic')).toBeNull();
    // An explicit provider without embeddings stays off rather than switching.
    expect(resolveEmbedder(config({ deepseek: { name: 'deepseek', apiKey: 'k', baseUrl: 'https://api.deepseek.com' }, ollamaLocal: { name: 'ollamaLocal', baseUrl: 'http://127.0.0.1:11434/v1', enabled: true } }, { provider: 'deepseek' }), 'deepseek')).toBeNull();
  });

  it('follows memory.embeddings, and enabled: false turns it off', () => {
    const providers = {
      openai: { name: 'openai', apiKey: 'k', baseUrl: 'https://api.openai.com/v1' },
      deepseek: { name: 'deepseek', apiKey: 'k', baseUrl: 'https://api.deepseek.com' },
    };
    expect(resolveEmbedder(config(providers, { provider: 'openai', model: 'text-embedding-3-large' }), 'deepseek')?.id).toBe('openai:text-embedding-3-large');
    expect(resolveEmbedder(config(providers, { enabled: false }), 'openai')).toBeNull();
  });

  it('knows the usual embedding models', () => {
    expect(defaultEmbeddingModel('openrouter', 'https://openrouter.ai/api/v1')).toBe('openai/text-embedding-3-small');
    expect(defaultEmbeddingModel('ollamaLocal', 'http://127.0.0.1:11434/v1')).toBe('nomic-embed-text');
    expect(defaultEmbeddingModel('x', 'https://generativelanguage.googleapis.com/v1beta/openai')).toBe('gemini-embedding-001');
    expect(defaultEmbeddingModel('anthropic', 'https://api.anthropic.com')).toBeUndefined();
  });

  it('calls the OpenAI-compatible endpoint and returns unit vectors in input order', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toEqual({ model: 'm', input: ['a', 'b'] });
      return new Response(JSON.stringify({ data: [{ index: 1, embedding: [0, 2] }, { index: 0, embedding: [3, 4] }] }));
    });
    const e = openAiCompatEmbedder({ provider: 'p', baseUrl: 'https://x.test/v1/', apiKey: 'k', model: 'm' }, fetchImpl as unknown as typeof fetch);
    const [a, b] = await e.embed(['a', 'b']);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://x.test/v1/embeddings');
    expect([...a]).toEqual([expect.closeTo(0.6, 5), expect.closeTo(0.8, 5)]);
    expect([...b]).toEqual([0, 1]);
  });
});

describe.skipIf(!sqliteAvailable)('the meaning cut-off adapts to the model', () => {
  it('with many beliefs, only those that stand out pass, even when all clear the floor', () => {
    const { vectors } = make();
    // Twelve beliefs all at cosine 0.35–0.45 with the question (a model whose unrelated scores sit high), one at 0.8.
    const q = Float32Array.from([1, 0]);
    const at = (c: number) => Float32Array.from([c, Math.sqrt(1 - c * c)]);
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, hash: 'h', vec: at(0.35 + (i % 6) * 0.02) }));
    rows.push({ id: 'right', hash: 'h', vec: at(0.8) });
    vectors.put(rows, 'm');
    expect(vectors.nearest(q, 'm', 10, MIN_MEANING_SCORE).map((n) => n.id)).toEqual(['right']);
  });

  it('with few beliefs, the floor alone decides', () => {
    const { vectors } = make();
    const at = (c: number) => Float32Array.from([c, Math.sqrt(1 - c * c)]);
    vectors.put([{ id: 'a', hash: 'h', vec: at(0.36) }, { id: 'b', hash: 'h', vec: at(0.2) }], 'm');
    expect(vectors.nearest(Float32Array.from([1, 0]), 'm', 10, MIN_MEANING_SCORE).map((n) => n.id)).toEqual(['a']);
  });
});

describe('fuseRanks', () => {
  it('puts an item on both lists above items on one', () => {
    expect(fuseRanks([['a', 'b'], ['c', 'b']])[0]).toBe('b');
  });
});

describe.skipIf(!sqliteAvailable)('a bot memory store recalls by meaning', () => {
  it('retrieveRelevantByMeaning finds what keyword recall misses, in the same format', async () => {
    const { UserMemoryStore } = await import('./user-memory.js');
    const { getDefaultConfig } = await import('../utils/config.js');
    const dir = mkdtempSync(join(tmpdir(), 'mercury-botmem-'));
    dirs.push(dir);
    const mem = new UserMemoryStore(getDefaultConfig(), 'bot:news', join(dir, 'sb.db'));
    try {
      mem.remember([{ type: 'preference', summary: 'Prefers Docker over Kubernetes for side projects', evidenceKind: 'direct' } as never], 'conversation');
      const q = 'what was my deployment preference again';
      expect(mem.retrieveRelevant(q).context).toBe('');
      mem.setEmbedder(fakeEmbedder());
      await mem.indexVectors();
      const r = await mem.retrieveRelevantByMeaning(q);
      expect(r.context).toContain('Relevant user memory:');
      expect(r.context).toContain('Docker over Kubernetes');
    } finally { mem.close(); }
  });
});
