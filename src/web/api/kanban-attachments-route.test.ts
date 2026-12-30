import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import app, { setKanbanBoardManager } from './kanban.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mercury-web-kanban-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('kanban attachment download', () => {
  it.each(['report.md', '会議.md', 'отчёт "Q4".md'])('serves %s under its own name', async (name) => {
    const path = join(root, 'file.md');
    writeFileSync(path, 'content');
    setKanbanBoardManager({
      onBoardChange: () => {},
      getCard: () => ({ attachments: [{ id: 'a1', name, path, type: 'markdown' }] }),
    } as never);

    const res = await app.request('/api/boards/b1/cards/c1/attachments/a1/download');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    expect(await res.text()).toBe('content');
  });
});
