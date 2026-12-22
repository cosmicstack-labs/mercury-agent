import { Hono } from 'hono';
import { describeTask, listTasks, type TaskManifest } from '../../undo/journal.js';
import { describePlan, describeUndo, planUndo, undoTask } from '../../undo/undo.js';

/**
 * Undo (ADR-054): rewind what a task changed, from Desktop and the phone apps.
 *
 *   GET  /api/undo/tasks[?channelId=…]  → { tasks: [{ id, title, summary, channelType, channelId, startedAt, undoneAt, undoResult }] } newest first
 *   GET  /api/undo/tasks/:id            → what undoing it would do: { text, restore, remove, skipped, git, notes }
 *   POST /api/undo/tasks/:id            → what it did: { text, restored, removed, skipped, git, notes }
 */
const undo = new Hono();

function row(t: TaskManifest) {
  return {
    id: t.id,
    title: t.title,
    summary: describeTask(t),
    channelType: t.channelType,
    channelId: t.channelId,
    startedAt: new Date(t.startedAt).toISOString(),
    undoneAt: t.undoneAt ? new Date(t.undoneAt).toISOString() : null,
    undoResult: t.undoResult ?? null,
  };
}

undo.get('/api/undo/tasks', (c) => {
  const channelId = c.req.query('channelId') || undefined;
  const tasks = listTasks(channelId ? { channelId } : undefined).slice(0, 30).map(row);
  return c.json({ tasks });
});

undo.get('/api/undo/tasks/:id', (c) => {
  const plan = planUndo(c.req.param('id'));
  if ('error' in plan) return c.json({ error: plan.error }, plan.error.startsWith('No such') ? 404 : 409);
  const { task, ...rest } = plan;
  return c.json({ task: row(task), text: describePlan(plan), ...rest });
});

undo.post('/api/undo/tasks/:id', (c) => {
  const report = undoTask(c.req.param('id'));
  if ('error' in report) return c.json({ error: report.error }, report.error.startsWith('No such') ? 404 : 409);
  const { task, ...rest } = report;
  return c.json({ task: row(task), text: describeUndo(report), ...rest });
});

export default undo;
