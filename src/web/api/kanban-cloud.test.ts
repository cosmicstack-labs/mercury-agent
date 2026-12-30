import { describe, expect, it, vi } from 'vitest';
import kanban, { setKanbanBoardManager } from './kanban.js';
import { cloudCallerEnv } from '../middleware.js';

/** Mercury Cloud edits a card's task and priority; the rest of a card is the agent's. */
function fakeBoards() {
  const updateCard = vi.fn((_board: string, cardId: string, patch: Record<string, unknown>) => ({ id: cardId, task: 'Old', status: 'pending', priority: 'normal', order: 0, filesLocked: [], ...patch }));
  setKanbanBoardManager({ onBoardChange: () => undefined, updateCard } as never);
  return updateCard;
}

const patch = (body: unknown, env?: object) => kanban.request('http://127.0.0.1/api/boards/b1/cards/c1', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, env);

describe('editing a card from Mercury Cloud', () => {
  it('passes only the task and priority', async () => {
    const updateCard = fakeBoards();
    const res = await patch({ task: '  Write the summary  ', priority: 'high', status: 'completed', attachments: [{ id: 'a', path: '/etc/hosts' }], result: 'done' }, cloudCallerEnv());
    expect(res.status).toBe(200);
    expect(updateCard).toHaveBeenCalledWith('b1', 'c1', { task: 'Write the summary', priority: 'high' });
  });

  it('refuses an edit with nothing it may change', async () => {
    const updateCard = fakeBoards();
    expect((await patch({ status: 'completed' }, cloudCallerEnv())).status).toBe(400);
    expect(updateCard).not.toHaveBeenCalled();
  });

  it('leaves the agent\'s own dashboard as it was', async () => {
    const updateCard = fakeBoards();
    await patch({ status: 'completed', progress: 'Moved by hand' });
    expect(updateCard).toHaveBeenCalledWith('b1', 'c1', { status: 'completed', progress: 'Moved by hand' });
  });
});
