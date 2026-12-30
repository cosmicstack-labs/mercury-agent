import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from './types.js';
import { buildSessionSyncBatches, CloudSessionSynchronizer } from './cloud-sync.js';
import { SessionRepository } from './repository.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function makeSession(index: number, messageCount: number): Session {
  const id = `${index.toString(16).padStart(8, '0')}-1111-4111-8111-${index.toString(16).padStart(12, '0')}`;
  return {
    id,
    shortId: id.slice(0, 8),
    alias: `session-${index}`,
    title: `Session ${index}`,
    titleSource: 'generated',
    createdAt: index,
    updatedAt: index,
    status: 'active',
    revision: 1,
    bindings: [],
    messages: Array.from({ length: messageCount }, (_, sequence) => ({
      id: `${sequence.toString(16).padStart(8, '0')}-2222-4222-8222-${sequence.toString(16).padStart(12, '0')}`,
      sessionId: id,
      role: 'user' as const,
      kind: 'message' as const,
      content: String(sequence),
      timestamp: sequence,
      sequence: sequence + 1,
    })),
  };
}

describe('buildSessionSyncBatches', () => {
  it('serializes canonical timestamps and respects cloud batch limits', () => {
    const first = makeSession(1, 5_001);
    (first.messages[0] as any).reasoning = [{ type: 'reasoning', text: 'legacy shape' }];
    const batches = buildSessionSyncBatches('agent-1', [first, ...Array.from({ length: 101 }, (_, index) => makeSession(index + 2, 0))]);
    expect(batches.every((batch) => batch.sessions.length <= 100 && batch.messages.length <= 5_000)).toBe(true);
    expect(batches.flatMap((batch) => batch.messages)).toHaveLength(5_001);
    expect(new Set(batches.flatMap((batch) => batch.sessions.map((session) => session.id))).size).toBe(102);
    expect(batches[0].sessions[0].agentId).toBe('agent-1');
    expect(batches[0].sessions[0].createdAt).toMatch(/^1970-/);
    expect(batches[0].sessions[0]).not.toHaveProperty('shortId');
    expect(batches.flatMap((batch) => batch.messages)[0]).not.toHaveProperty('agentId');
    expect(batches.flatMap((batch) => batch.messages)[0].reasoning).toBe('[{"type":"reasoning","text":"legacy shape"}]');
    expect(buildSessionSyncBatches('agent-1', [])).toEqual([]);
  });

  it('sends when a session was saved and where it is used, without channel conversation ids', () => {
    const session = makeSession(1, 0);
    session.savedAt = Date.parse('2026-07-20T09:00:00.000Z');
    session.bindings = [
      { channelType: 'telegram', externalConversationId: 'telegram:42', createdAt: 0, updatedAt: 1000 },
      { channelType: 'web', externalConversationId: `cloud:${session.id}`, createdAt: 0, updatedAt: 0 },
    ];

    const sent = buildSessionSyncBatches('agent-1', [session, makeSession(2, 0)])[0].sessions.find((item) => item.id === session.id)!;

    expect(sent.savedAt).toBe('2026-07-20T09:00:00.000Z');
    expect(sent.bindings).toEqual([
      { channelType: 'telegram', createdAt: '1970-01-01T00:00:00.000Z', updatedAt: '1970-01-01T00:00:01.000Z' },
      { channelType: 'web', cloud: true, createdAt: '1970-01-01T00:00:00.000Z', updatedAt: '1970-01-01T00:00:00.000Z' },
    ]);
    expect(JSON.stringify(sent)).not.toContain('telegram:42');
    expect(buildSessionSyncBatches('agent-1', [makeSession(3, 0)])[0].sessions[0]).not.toHaveProperty('savedAt');
  });

  it('syncs in the background after debounce and retries transient failures', async () => {
    vi.useFakeTimers();
    const repository = new SessionRepository({ rootDir: mkdtempSync(join(tmpdir(), 'mercury-sync-')), autoMigrate: false });
    const session = repository.create();
    repository.appendMessage(session.id, { role: 'user', content: 'hello', externalMessageId: 'local-only-id' });
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ok: true, text: async () => '' });
    vi.stubGlobal('fetch', fetchMock);
    const synchronizer = new CloudSessionSynchronizer(repository, () => ({
      apiUrl: 'https://api.example.com',
      agentId: 'aaaaaaaa-1111-4111-8111-111111111111',
      token: 'token',
    }), 50);

    expect(synchronizer.isEnabled()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).not.toHaveBeenCalled();
    synchronizer.start();
    expect(synchronizer.isEnabled()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    repository.appendMessage(session.id, { role: 'assistant', content: 'hi' });
    await vi.advanceTimersByTimeAsync(49);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const body = JSON.parse(fetchMock.mock.calls[2][1].body as string);
    expect(Object.keys(body).sort()).toEqual(['messages', 'sessions']);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]).not.toHaveProperty('externalMessageId');
    synchronizer.stop();
    expect(synchronizer.isEnabled()).toBe(false);
    repository.appendMessage(session.id, { role: 'assistant', content: 'stays local' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('aborts an in-flight sync when stopped', async () => {
    vi.useFakeTimers();
    const repository = new SessionRepository({ rootDir: mkdtempSync(join(tmpdir(), 'mercury-sync-stop-')), autoMigrate: false });
    const session = repository.create();
    repository.appendMessage(session.id, { role: 'user', content: 'hello' });
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url, init: RequestInit = {}) => {
      requestSignal = init.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason), { once: true });
      });
    }));
    const synchronizer = new CloudSessionSynchronizer(repository, () => ({
      apiUrl: 'https://api.example.com',
      agentId: 'aaaaaaaa-1111-4111-8111-111111111111',
      token: 'token',
    }));

    synchronizer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(requestSignal?.aborted).toBe(false);
    synchronizer.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(requestSignal?.aborted).toBe(true);
    expect(synchronizer.isEnabled()).toBe(false);
  });
});
