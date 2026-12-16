import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SecondBrainDB, isBetterSqlite3Available } from './second-brain-db.js';
import { BeliefStore } from './beliefs.js';
import { BeliefVectorStore } from './belief-vectors.js';
import { beliefCounts, recallReport } from './memory-doctor.js';
import type { MercuryConfig } from '../utils/config.js';

const config = (chat: string, providers: Record<string, unknown>) =>
  ({ providers: { default: chat, ...providers }, memory: { secondBrain: { enabled: true } } }) as unknown as MercuryConfig;

const anthropic = { name: 'anthropic', apiKey: 'k', baseUrl: 'https://api.anthropic.com' };

describe('memory doctor recall report', () => {
  it('uses the chat provider when it has embeddings', () => {
    const report = recallReport(config('openai', { openai: { name: 'openai', apiKey: 'k', baseUrl: 'https://api.openai.com/v1' } }));
    expect(report).toMatchObject({ mode: 'keywords and meaning', embedder: 'openai:text-embedding-3-small', detail: 'your chat provider' });
  });

  it('falls back to a local Ollama the owner turned on', () => {
    const report = recallReport(config('anthropic', {
      anthropic,
      ollamaLocal: { name: 'ollamaLocal', baseUrl: 'http://127.0.0.1:11434/v1', enabled: true },
    }));
    expect(report).toMatchObject({ mode: 'keywords and meaning', embedder: 'ollamaLocal:nomic-embed-text', detail: 'your local Ollama; Anthropic has no embeddings' });
  });

  it('is keywords only, and says why, with no embedder', () => {
    const report = recallReport(config('anthropic', { anthropic }));
    expect(report).toMatchObject({
      mode: 'keywords only',
      embedder: null,
      detail: 'Anthropic has no embeddings; set memory.embeddings.provider or turn on a local Ollama',
    });
  });
});

describe.skipIf(!isBetterSqlite3Available())('memory doctor belief counts', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('counts beliefs in use and those with a current vector for the model', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-memory-doctor-'));
    dirs.push(dir);
    const path = join(dir, 'second-brain.db');
    const db = new SecondBrainDB(path);
    db.init();
    const beliefs = new BeliefStore(db.connection, 'user:owner');
    beliefs.init();
    const vectors = new BeliefVectorStore(db.connection);
    vectors.init();
    const add = (statement: string) => beliefs.apply({ op: 'owner_stated', kind: 'preference', statement, excerpt: statement, sessionId: 's1' })!.belief.id;
    const docker = add('Prefers Docker over Kubernetes');
    const coffee = add('Drinks coffee black');
    const morning = add('Works best in the morning');
    const gone = add('Uses Windows at home');
    const pending = vectors.pending('user:owner', 'fake:m', 10);
    const embed = (ids: string[], model: string) =>
      vectors.put(pending.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, hash: p.hash, vec: Float32Array.from([1, 0]) })), model);
    embed([docker, coffee, gone], 'fake:m');
    embed([morning], 'other:m');
    beliefs.forget(gone);
    db.close();

    expect(beliefCounts(path, 'fake:m')).toEqual({ state: 'ok', inUse: 3, withVector: 2 });
    expect(beliefCounts(path, null)).toEqual({ state: 'ok', inUse: 3, withVector: null });
    expect(beliefCounts(join(dir, 'missing.db'), 'fake:m')).toEqual({ state: 'missing' });
  });
});
