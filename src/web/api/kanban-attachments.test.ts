import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BoardManager } from '../../core/board-manager.js';
import app, { setKanbanBoardManager } from './kanban.js';

/** Board card attachments, served through the module's own Hono app. */
describe('card attachment download', () => {
  let home: string;
  let boards: BoardManager;
  const previous = process.env.MERCURY_HOME;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'mercury-kanban-'));
    process.env.MERCURY_HOME = home;
    boards = new BoardManager();
    setKanbanBoardManager(boards);
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.MERCURY_HOME; else process.env.MERCURY_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });

  it.each(['ملاحظات.md', '会议 – 笔记.md'])('serves %s under its own name', async (name) => {
    const path = join(home, name);
    writeFileSync(path, '# Notes');
    const board = boards.createBoard('Work', '');
    const card = boards.addCard(board.id, 'Write notes')!;
    const attachment = boards.addAttachment(board.id, card.id, { name, path, type: 'markdown', addedBy: 'agent' })!;

    const res = await app.request(`/api/boards/${board.id}/cards/${card.id}/attachments/${attachment.id}/download`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
    expect(await res.text()).toBe('# Notes');
  });
});
