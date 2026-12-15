import { existsSync } from 'node:fs';
import { join } from 'node:path';
import chalk from 'chalk';
import { getMemoryDir, type MercuryConfig } from '../utils/config.js';
import { openSqlite, type SqliteDatabase } from '../utils/sqlite-driver.js';
import { PROVIDER_META } from '../providers/provider-meta.js';
import { BeliefStore, type BeliefStatus } from './beliefs.js';
import { BeliefVectorStore, resolveEmbedder } from './belief-vectors.js';

export const RECALL_DOCS_URL = 'https://mercuryagent.sh/docs/reference/second-brain#recall-by-meaning';

const IN_USE: BeliefStatus[] = ['candidate', 'held', 'confirmed', 'contested'];

export interface RecallReport {
  mode: 'keywords and meaning' | 'keywords only';
  embedder: string | null;
  detail: string;
  secondBrainOff: boolean;
}

export type BeliefCounts =
  | { state: 'ok'; inUse: number; withVector: number | null }
  | { state: 'missing' }
  | { state: 'no-sqlite' }
  | { state: 'error'; error: string };

function providerLabel(name: string | undefined): string {
  if (!name) return 'Your chat provider';
  return (PROVIDER_META as Record<string, { label: string } | undefined>)[name]?.label ?? name;
}

export function recallReport(config: MercuryConfig): RecallReport {
  const chat = config.providers.default;
  const settings = config.memory.embeddings;
  const explicit = settings?.provider?.trim();
  const secondBrainOff = config.memory.secondBrain?.enabled === false;
  const embedder = resolveEmbedder(config, chat);
  if (embedder) {
    const detail = explicit
      ? 'set in memory.embeddings'
      : embedder.id.startsWith(`${chat}:`)
        ? 'your chat provider'
        : `your local Ollama; ${providerLabel(chat)} has no embeddings`;
    return { mode: 'keywords and meaning', embedder: embedder.id, detail, secondBrainOff };
  }
  const detail = settings?.enabled === false
    ? 'turned off (memory.embeddings.enabled: false)'
    : explicit
      ? `memory.embeddings.provider "${explicit}" has no embeddings; set memory.embeddings.model or choose another provider`
      : `${providerLabel(chat)} has no embeddings; set memory.embeddings.provider or turn on a local Ollama`;
  return { mode: 'keywords only', embedder: null, detail, secondBrainOff };
}

export function beliefCounts(dbPath: string, model: string | null, ownerKey = 'user:owner'): BeliefCounts {
  if (!existsSync(dbPath)) return { state: 'missing' };
  let db: SqliteDatabase | null = null;
  try {
    db = openSqlite(dbPath);
    if (!db) return { state: 'no-sqlite' };
    const tables = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>().map((row) => row.name));
    if (!tables.has('beliefs')) return { state: 'ok', inUse: 0, withVector: model ? 0 : null };
    const counts = new BeliefStore(db, ownerKey).counts();
    const inUse = IN_USE.reduce((n, status) => n + counts[status], 0);
    if (!model) return { state: 'ok', inUse, withVector: null };
    const withVector = tables.has('belief_vectors') ? inUse - new BeliefVectorStore(db).pending(ownerKey, model, Infinity).length : 0;
    return { state: 'ok', inUse, withVector };
  } catch (err) {
    return { state: 'error', error: err instanceof Error ? err.message.split('\n')[0] : String(err) };
  } finally {
    try { db?.close(); } catch {}
  }
}

function beliefsLine(beliefs: BeliefCounts, model: string | null): string {
  if (beliefs.state === 'missing') return chalk.dim('none yet (the Second Brain has not been created)');
  if (beliefs.state === 'no-sqlite') return chalk.yellow('unreadable: no SQLite engine — run `mercury doctor --storage`');
  if (beliefs.state === 'error') return chalk.yellow(`could not read: ${beliefs.error}`);
  const inUse = `${chalk.white(String(beliefs.inUse))} in use`;
  if (beliefs.withVector === null || !model) return inUse;
  return `${inUse}, ${chalk.white(String(beliefs.withVector))} with a vector for ${model}`;
}

export function formatMemoryReport(recall: RecallReport, beliefs: BeliefCounts): string[] {
  const lines = ['', chalk.bold.cyan('  Mercury Memory Doctor'), chalk.dim('  How Mercury recalls what it knows about you'), ''];
  lines.push(`  Recall mode:   ${recall.embedder ? chalk.green(recall.mode) : chalk.yellow(recall.mode)}`);
  lines.push(recall.embedder
    ? `  Embedder:      ${chalk.white(recall.embedder)}${chalk.dim(` (${recall.detail})`)}`
    : `  Embedder:      ${chalk.yellow('none')}${chalk.dim(` — ${recall.detail}`)}`);
  lines.push(`  Beliefs:       ${beliefsLine(beliefs, recall.embedder)}`);
  if (recall.secondBrainOff) lines.push(chalk.yellow('  The Second Brain is turned off (memory.secondBrain.enabled: false), so nothing is recalled.'));
  lines.push('', chalk.dim(`  More: ${RECALL_DOCS_URL}`), '');
  return lines;
}

export function runMemoryDoctor(config: MercuryConfig): void {
  const recall = recallReport(config);
  const beliefs = beliefCounts(join(getMemoryDir(), 'second-brain', 'second-brain.db'), recall.embedder);
  for (const line of formatMemoryReport(recall, beliefs)) console.log(line);
}
