import { describe, it, expect } from 'vitest';
import { BotManager } from './bot-manager.js';

/** A Map-backed scheduler with the same replace-by-id contract as the real one. */
type Task = { id: string; cron?: string; prompt?: string; botId?: string; lastRun?: unknown; [k: string]: unknown };
type Bot = { id: string; enabled: boolean; schedules?: Array<{ name: string; cron: string; prompt: string }> };

function makeScheduler() {
  const tasks = new Map<string, Task>();
  let persisted = 0;
  return {
    tasks,
    get persisted() { return persisted; },
    addPersistedTask(m: Task) { tasks.set(m.id, { ...tasks.get(m.id), ...m }); },
    addDelayedTask(m: Task) { tasks.set(m.id, m); },
    removeTask(id: string) { tasks.delete(id); },
    persistSchedules() { persisted++; },
    getManifests() { return [...tasks.values()]; },
  };
}

/** reconcileRoutines only reads the scheduler and the store, so run it on a minimal host. */
function reconcile(scheduler: ReturnType<typeof makeScheduler>, bots: Bot[]): number {
  const host = { scheduler, store: { list: () => bots } } as unknown as BotManager;
  return BotManager.prototype.reconcileRoutines.call(host);
}

const daily = { name: 'daily', cron: '0 9 * * *', prompt: 'post the morning summary' };

describe('BotManager.reconcileRoutines (no restart needed)', () => {
  it('registers a routine that was written to bot.yaml outside the API', () => {
    const s = makeScheduler();
    expect(reconcile(s, [{ id: 'news', enabled: true, schedules: [daily] }])).toBe(1);
    expect(s.tasks.get('bot:news:daily')).toMatchObject({ cron: '0 9 * * *', prompt: daily.prompt, botId: 'news' });
    expect(s.persisted).toBe(1);
  });

  it('does nothing when the scheduler already matches', () => {
    const s = makeScheduler();
    const bots = [{ id: 'news', enabled: true, schedules: [daily] }];
    reconcile(s, bots);
    expect(reconcile(s, bots)).toBe(0);
    expect(s.persisted).toBe(1);
  });

  it('updates a changed cron or prompt and keeps the run state', () => {
    const s = makeScheduler();
    reconcile(s, [{ id: 'news', enabled: true, schedules: [daily] }]);
    s.tasks.get('bot:news:daily')!.lastRun = { status: 'completed' };
    reconcile(s, [{ id: 'news', enabled: true, schedules: [{ ...daily, cron: '30 8 * * *' }] }]);
    expect(s.tasks.get('bot:news:daily')).toMatchObject({ cron: '30 8 * * *', lastRun: { status: 'completed' } });
  });

  it('removes routines the bot no longer declares, and all of a disabled bot', () => {
    const s = makeScheduler();
    reconcile(s, [{ id: 'news', enabled: true, schedules: [daily, { ...daily, name: 'weekly', cron: '0 9 * * 1' }] }]);
    reconcile(s, [{ id: 'news', enabled: true, schedules: [daily] }]);
    expect([...s.tasks.keys()]).toEqual(['bot:news:daily']);
    reconcile(s, [{ id: 'news', enabled: false, schedules: [daily] }]);
    expect(s.tasks.size).toBe(0);
  });

  it("leaves the bot's self-made routines, other bots and invalid crons alone", () => {
    const s = makeScheduler();
    s.addPersistedTask({ id: 'bot:news:routine-digest', cron: '0 * * * *', botId: 'news' });
    s.addDelayedTask({ id: 'bot:news:self-1234abcd', botId: 'news' });
    s.addPersistedTask({ id: 'bot:other:daily', cron: '0 9 * * *', botId: 'other' });
    reconcile(s, [{ id: 'news', enabled: true, schedules: [{ ...daily, cron: 'every morning' }] }]);
    expect([...s.tasks.keys()].sort()).toEqual(['bot:news:routine-digest', 'bot:news:self-1234abcd', 'bot:other:daily']);
  });
});
