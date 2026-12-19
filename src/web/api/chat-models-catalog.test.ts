import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const home = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-model-catalog-route-'));
  fs.writeFileSync(path.join(dir, 'mercury.yaml'), [
    'identity:',
    '  owner: Test',
    'providers:',
    '  default: openaiCompat',
    '  openaiCompat:',
    '    name: openaiCompat',
    '    baseUrl: https://llm.example.test/v1',
    '    model: house-model',
    '    enabled: true',
    '',
  ].join('\n'));
  process.env.MERCURY_HOME = dir;
  return dir;
});

import chat from './chat.js';

afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('GET /api/chat/models for an OpenAI-compatible server', () => {
  // #338: the picker only ever showed the configured model, because listProviderModels() handled
  // three provider names and returned `[]` for everything else — even though the shared catalog
  // (what Settings and the terminal use) already knew how to ask this kind of server.
  it('lists every model the server reports, not just the configured one', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://llm.example.test/v1/models') {
        return new Response(JSON.stringify({
          data: [{ id: 'house-model' }, { id: 'tiny-model' }, { id: 'huge-model' }],
        }), { status: 200 });
      }
      // Reasoning-capability probes and anything else: answer empty rather than fail the route.
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });
    try {
      const res = await chat.request('http://127.0.0.1/api/chat/models');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { providers: { model: string }[] };
      const listed = body.providers.map((m) => m.model).sort();
      expect(listed).toContain('tiny-model');
      expect(listed).toContain('huge-model');
      expect(listed).toContain('house-model');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
