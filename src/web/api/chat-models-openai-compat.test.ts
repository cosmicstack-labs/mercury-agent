import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const home = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-compat-models-route-'));
  fs.writeFileSync(path.join(dir, 'mercury.yaml'), [
    'identity:',
    '  owner: Test',
    'providers:',
    '  default: openaiCompat',
    '  openaiCompat:',
    '    name: openaiCompat',
    '    baseUrl: https://compat.example.test/v1',
    '    model: house-model-a',
    '    apiKey: test-key',
    '    enabled: true',
    '',
  ].join('\n'));
  process.env.MERCURY_HOME = dir;
  return dir;
});

import chat from './chat.js';

afterAll(() => rmSync(home, { recursive: true, force: true }));

type Entry = { name: string; model: string };
const listed = async (refresh: string): Promise<string[]> => {
  const res = await chat.request(`http://127.0.0.1/api/chat/models?refresh=${refresh}`);
  expect(res.status).toBe(200);
  const body = await res.json() as { models?: Entry[]; providers?: Entry[] };
  return (body.models ?? body.providers ?? []).filter((e) => e.name === 'openaiCompat').map((e) => e.model);
};

describe('GET /api/chat/models for an OpenAI-compatible server (#338)', () => {
  it('lists every model the server reports, not only the configured one', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => String(url).endsWith('/models')
      ? new Response(JSON.stringify({ data: [{ id: 'house-model-a' }, { id: 'house-model-b' }, { id: 'house-model-c' }] }), { status: 200 })
      : new Response('{}', { status: 404 }));
    try {
      const models = await listed('1');
      expect(models).toEqual(expect.arrayContaining(['house-model-a', 'house-model-b', 'house-model-c']));
      expect(new Set(models).size).toBe(models.length);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('keeps the configured model when the server has no model list', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not found', { status: 404 }));
    try {
      expect(await listed('1')).toContain('house-model-a');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
