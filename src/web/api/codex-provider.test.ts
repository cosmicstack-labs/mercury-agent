import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

const { home, catalog } = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-codex-route-'));
  process.env.MERCURY_HOME = dir;
  return { home: dir, catalog: vi.fn() };
});

vi.mock('../../providers/codex-app-server.js', () => ({ fetchCodexModels: catalog }));

import { ProviderRegistry } from '../../providers/registry.js';
import { loadConfig } from '../../utils/config.js';
import chat, { setCurrentProviderCallback } from './chat.js';
import providers from './providers.js';

function configure(enabled: boolean) {
  writeFileSync(join(home, 'mercury.yaml'), [
    'identity:',
    '  owner: Test',
    'providers:',
    '  default: codex',
    '  codex:',
    '    model: chosen',
    '    enabled: ' + enabled,
  ].join('\n'));
}

async function post(path: string, body: object = {}) {
  return providers.request('http://127.0.0.1/api/providers/codex' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

async function list() {
  const response = await chat.request('http://127.0.0.1/api/chat/models?refresh=1');
  const data = await response.json() as { providers: { name: string; model: string; available: boolean }[]; notices: string[] };
  return { rows: data.providers.filter(row => row.name === 'codex'), notices: data.notices };
}

beforeEach(() => {
  catalog.mockReset();
  setCurrentProviderCallback(() => ({ name: 'codex', model: 'chosen' }));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

it('requires local opt-in before a dashboard or Settings request can start Codex', async () => {
  writeFileSync(join(home, 'mercury.yaml'), 'identity:\n  owner: Test\n');
  expect(loadConfig().providers.codex.enabled).toBe(false);
  configure(false);
  expect((await list()).rows).toEqual([]);
  expect(await (await post('/check', { enabled: true })).json()).toMatchObject({ ok: false });
  expect((await post('', { enabled: true })).status).toBe(400);
  expect(loadConfig().providers.codex.enabled).toBe(false);
  expect(catalog).not.toHaveBeenCalled();
});

it('uses the same account catalog in Settings and chat without saving credentials', async () => {
  configure(true);
  catalog.mockResolvedValue({ recommendedModel: 'chosen', models: ['other'] });
  expect(await (await post('/check')).json()).toMatchObject({ ok: true, models: ['chosen', 'other'] });
  expect(await (await post('/test')).json()).toMatchObject({
    success: true, recommendedModel: 'chosen', models: ['chosen', 'other'],
  });
  const result = await list();
  expect(result.rows.map(r => r.model)).toEqual(['chosen', 'other']);
  expect(result.rows[0]).toMatchObject({ group: 'Codex', available: true, isCurrent: true });
  const registry = await ProviderRegistry.create(loadConfig());
  expect(registry.getDefault().getModelInstance()).toMatchObject({ provider: 'codex', modelId: 'chosen' });
  expect((await post('', { apiKey: 'unwanted' })).status).toBe(400);
  expect((await post('', { baseUrl: 'https://example.test' })).status).toBe(400);
  expect((await post('', { model: 'other', enabled: true })).status).toBe(200);
  expect(loadConfig().providers.codex).toMatchObject({ apiKey: '', baseUrl: '', model: 'other' });
});

it('keeps the saved model disabled when missing or signed out', async () => {
  configure(true);
  catalog.mockResolvedValueOnce({ recommendedModel: 'other', models: [] }).mockRejectedValueOnce(new Error('Run codex login'));
  expect((await list()).rows[0]).toMatchObject({ model: 'chosen', available: false });
  const result = await list();
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0].available).toBe(false);
  expect(result.notices).toContain('Run codex login');
});
