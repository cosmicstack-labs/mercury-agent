import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ProviderModelCatalog } from '../utils/provider-models.js';

// The CLI owns the ChatGPT login and refresh lifecycle. No auth file, bearer
// token, command line or executable path comes from Mercury's provider settings.
const disabledFeatures = [
  'hooks', 'plugins', 'apps', 'shell_tool', 'unified_exec', 'browser_use',
  'computer_use', 'image_generation', 'memories', 'multi_agent', 'code_mode', 'shell_snapshot',
];
const overrides = [
  'model_provider="openai"', 'notify=[]', 'agents.enabled=false', 'web_search="disabled"',
  'project_doc_max_bytes=0', 'include_environment_context=false', 'skills.include_instructions=false',
  'skills.bundled.enabled=false', 'tools.update_plan.enabled=false',
  ...disabledFeatures.map(name => 'features.' + name + '=false'),
];

interface Frame {
  id?: number | string;
  method?: string;
  error?: unknown;
  result?: unknown;
  params?: {
    threadId?: string; turnId?: string; delta?: string; turn?: { id: string; status: string };
    tokenUsage?: { last?: { inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningOutputTokens: number } };
    callId?: string; tool?: string; arguments?: unknown;
  };
}

export interface CodexClient {
  cwd: string;
  call<T>(method: string, params: object): Promise<T>;
  turn(params: object): AsyncGenerator<Frame>;
}

const unavailable = () => new Error('Could not start Codex App Server. Check that a recent Codex CLI is on Mercury’s PATH.');
const protocolError = () => new Error('Codex App Server could not complete the request. Check the CLI version and sign-in.');

/** A private stdio connection for one catalog lookup or one AI SDK step. */
export async function withCodex<T>(signal: AbortSignal, run: (client: CodexClient) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const cwd = mkdtempSync(join(tmpdir(), 'mercury-codex-'));
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'HOME', 'USER', 'CODEX_HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'USERPROFILE', 'SystemRoot', 'LOCALAPPDATA', 'APPDATA']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn('codex', ['app-server', '--listen', 'stdio://', ...overrides.flatMap(v => ['-c', v])], {
    cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const output = lines[Symbol.asyncIterator]();
  let failed = false;
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    lines.close();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  };
  const stopped = new Promise<void>(resolve => child.once('close', () => resolve()));
  child.once('error', () => { failed = true; lines.close(); });
  child.stdin.on('error', () => { failed = true; lines.close(); });
  signal.addEventListener('abort', close, { once: true });
  let serial = 0;
  const send = (method: string, params: object, id?: number) => {
    signal.throwIfAborted();
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  };
  async function receive(): Promise<Frame> {
    const line = await output.next();
    signal.throwIfAborted();
    if (failed) throw unavailable();
    if (line.done) throw protocolError();
    try {
      const frame = JSON.parse(line.value) as Frame;
      if (!frame || typeof frame !== 'object' || frame.error) throw protocolError();
      return frame;
    } catch {
      // Neither protocol payloads nor the subprocess's stderr belong in chat.
      throw protocolError();
    }
  }
  const client: CodexClient = {
    cwd,
    async call<R>(method: string, params: object) {
      const id = ++serial;
      send(method, params, id);
      for (;;) {
        const frame = await receive();
        if (frame.id === undefined) continue; // notification
        if (frame.method || frame.id !== id || !frame.result) throw protocolError();
        return frame.result as R;
      }
    },
    async *turn(params) {
      const id = ++serial;
      send('turn/start', params, id);
      for (;;) {
        const frame = await receive();
        if (!frame.method && frame.id === id) continue;
        // Never grant approval, run a command or answer a token request.
        if (frame.id !== undefined && frame.method !== 'item/tool/call') throw protocolError();
        yield frame;
      }
    },
  };

  try {
    await client.call('initialize', {
      clientInfo: { name: 'mercury_agent', title: 'Mercury Agent', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    });
    send('initialized', {});
    const auth = await client.call<{ account?: { type: string }; requiresOpenaiAuth: boolean }>('account/read', { refreshToken: false });
    if (auth.account?.type !== 'chatgpt' || !auth.requiresOpenaiAuth) {
      throw new Error('Run "codex login" on the computer running Mercury and choose Sign in with ChatGPT.');
    }
    return await run(client);
  } finally {
    signal.removeEventListener('abort', close);
    close();
    const force = setTimeout(() => child.kill('SIGKILL'), 1500);
    await stopped;
    clearTimeout(force);
    rmSync(cwd, { recursive: true, force: true });
  }
}

interface Page {
  data: { model: string; hidden: boolean; isDefault: boolean }[];
  nextCursor?: string | null;
}

// Collapse simultaneous dashboard requests. Recheck the CLI on the next
// lookup since the signed-in account can change outside Mercury.
let pendingCatalog: Promise<ProviderModelCatalog> | undefined;

export function fetchCodexModels(): Promise<ProviderModelCatalog> {
  if (pendingCatalog) return pendingCatalog;
  pendingCatalog = withCodex(AbortSignal.timeout(15_000), async client => {
    const models = new Set<string>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    let preferred: string | undefined;
    do {
      const page: Page = await client.call('model/list', { modelProvider: 'openai', includeHidden: false, limit: 100, cursor });
      if (!Array.isArray(page.data)) throw protocolError();
      for (const entry of page.data) {
        if (entry?.hidden || typeof entry?.model !== 'string' || !entry.model.trim()) continue;
        models.add(entry.model);
        if (entry.isDefault) preferred = entry.model;
      }
      cursor = page.nextCursor ?? null;
      if (cursor && seen.has(cursor)) throw protocolError();
      if (cursor) seen.add(cursor);
    } while (cursor);
    const recommendedModel = preferred ?? models.values().next().value;
    if (!recommendedModel) throw new Error('Codex returned no selectable models for this account.');
    models.delete(recommendedModel);
    return { recommendedModel, models: [...models] };
  }).finally(() => { pendingCatalog = undefined; });
  return pendingCatalog;
}

interface Settings {
  features?: Record<string, boolean>;
  agents?: { enabled?: boolean };
  mcp_servers?: Record<string, unknown>;
  model_providers?: Record<string, unknown>;
  notify?: unknown[];
  web_search?: string;
}

interface Thread {
  thread: { id: string; ephemeral: boolean; environments: unknown[] | null };
  model: string; modelProvider: string;
  approvalPolicy: string;
  sandbox: { type: string; networkAccess: boolean };
}

/** Refuse to send a prompt if this CLI cannot keep execution in Mercury. */
export async function startCodexThread(client: CodexClient, model: string, instructions: string, dynamicTools: object[]) {
  const unsafe = () => new Error('Codex could not isolate this turn. Check the CLI version and tool settings.');
  const { config } = await client.call<{ config: Settings }>('config/read', { includeLayers: false });
  if (config.model_providers?.openai || config.notify?.length || config.agents?.enabled !== false ||
      config.web_search !== 'disabled' || disabledFeatures.some(key => config.features?.[key] !== false)) throw unsafe();
  // Config tables merge. An empty mcp_servers table would keep inherited servers.
  const servers = Object.keys(config.mcp_servers ?? {}).map(key => [key, { enabled: false, required: false }]);
  const result = await client.call<Thread>('thread/start', {
    model, modelProvider: 'openai', allowProviderModelFallback: false, ephemeral: true,
    cwd: client.cwd, environments: [], runtimeWorkspaceRoots: [], selectedCapabilityRoots: [],
    approvalPolicy: 'never', sandbox: 'read-only', config: { mcp_servers: Object.fromEntries(servers) },
    baseInstructions: instructions, developerInstructions: 'Use only the tools supplied by Mercury.', dynamicTools,
  });
  const { thread, sandbox } = result;
  if (!thread?.id || !thread.ephemeral || thread.environments?.length !== 0 ||
      result.approvalPolicy !== 'never' || sandbox?.type !== 'readOnly' || sandbox.networkAccess !== false ||
      result.modelProvider !== 'openai' || result.model !== model) throw unsafe();
  const status = await client.call<{ data: { runtimeStatus: string }[]; nextCursor?: string | null }>(
    'mcpServerStatus/list', { threadId: thread.id, detail: 'toolsAndAuthOnly', limit: 100 },
  );
  if (status.nextCursor || status.data.some(server => server.runtimeStatus !== 'disabled')) throw unsafe();
  return thread.id;
}
