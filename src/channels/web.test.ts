import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebChannel } from './web.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('WebChannel durable streaming', () => {
  it('preserves repeated delta chunks verbatim', async () => {
    const channel = new WebChannel('Mercury');
    const chunks: string[] = [];
    channel.addSSEClient({
      enqueue(value: Uint8Array) {
        chunks.push(new TextDecoder().decode(value));
      },
      close() {},
    } as unknown as ReadableStreamDefaultController, 'request-1');

    const result = await channel.stream((async function* () {
      yield 'ha';
      yield 'ha';
      yield '!!';
      yield '!!';
    })(), 'request-1');

    expect(result).toBe('haha!!!!');
    expect(chunks.join('')).toContain('data: {"text":"ha","targetId":"request-1"}');
    expect(chunks.filter((chunk) => chunk.includes('"text":"ha"'))).toHaveLength(2);
    expect(chunks.filter((chunk) => chunk.includes('"text":"!!"'))).toHaveLength(2);
  });

  it('retains a cloud terminal handler when the socket cannot accept delivery', async () => {
    const channel = new WebChannel('Mercury');
    const handler = vi.fn(() => false);
    channel.emitCloudMessage('work', 'request-2', 'session-2', 'conversation-2', undefined, handler);

    await expect(channel.send('final answer', 'request-2')).rejects.toThrow('could not accept');
    expect(channel.hasCloudEventHandler('request-2')).toBe(true);
  });

  it('keeps a cloud request attached after a non-terminal provider status', () => {
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    channel.emitCloudMessage('work', 'request-fallback', 'session-2', 'conversation-2', undefined, (event) => {
      events.push(event);
      return true;
    });

    channel.sendHeartbeat('A model attempt failed. Trying another option...', 'request-fallback');

    expect(events).toContainEqual(expect.objectContaining({ type: 'heartbeat' }));
    expect(channel.hasCloudEventHandler('request-fallback')).toBe(true);
  });

  it('keeps provider diagnostics out of terminal errors', () => {
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    channel.emitCloudMessage('work', 'request-error', 'session-2', 'conversation-2', undefined, (event) => {
      events.push(event);
      return true;
    });

    channel.sendError('OpenRouter error 401: invalid API key sk-secret', 'request-error');

    expect(events[0]?.data?.message).toContain('Mercury could not connect');
    expect(JSON.stringify(events)).not.toMatch(/openrouter|sk-secret/i);
  });

  it('requires an explicit continuation decision even when permissions are bypassed', async () => {
    vi.useFakeTimers();
    const channel = new WebChannel('Mercury');
    channel.setBypassPermissions(true);
    const chunks: string[] = [];
    channel.addSSEClient({
      enqueue(value: Uint8Array) {
        chunks.push(new TextDecoder().decode(value));
      },
      close() {},
    } as unknown as ReadableStreamDefaultController, 'request-3');

    const decision = channel.askToContinue('Continue?', 'request-3');
    const event = chunks.join('').match(/"id":"([^"]+)"/);
    expect(event?.[1]).toBeTruthy();
    expect(channel.resolveApproval(event![1], 'no')).toBe(true);
    await expect(decision).resolves.toBe(false);
  });

  it('binds Cloud approvals to one request and rejects invalid values and replay', async () => {
    vi.useFakeTimers();
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    channel.emitCloudMessage('work', 'request-bound', 'session-1', 'conversation-1', undefined, (event) => {
      events.push(event);
      return true;
    });

    const decision = channel.askPermission('Write file?', 'request-bound');
    const id = events.find((event) => event.type === 'permission_request')?.data?.id as string;

    expect(channel.resolveApproval(id, 'yes', 'different-request')).toBe(false);
    expect(channel.resolveApproval(id, 'unexpected', 'request-bound')).toBe(false);
    expect(channel.resolveApproval(id, 'yes', 'request-bound')).toBe(true);
    expect(channel.resolveApproval(id, 'no', 'request-bound')).toBe(false);
    await expect(decision).resolves.toBe('yes');
  });

  it('cancels an unanswered choice instead of selecting the first option', async () => {
    vi.useFakeTimers();
    const channel = new WebChannel('Mercury');
    const decision = channel.presentChoicePrompt('Choose', [
      { value: 'dangerous', label: 'Proceed' },
      { value: 'safe', label: 'Cancel' },
    ]);

    await vi.advanceTimersByTimeAsync(120_000);

    await expect(decision).resolves.toBe('');
  });

  it('supports an explicit one-shot cancellation for a bound Cloud choice', async () => {
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    channel.emitCloudMessage('work', 'request-choice', 'session-1', 'conversation-1', undefined, (event) => {
      events.push(event);
      return true;
    });
    const decision = channel.presentChoicePrompt('Choose', [{ value: 'continue', label: 'Continue' }], 'request-choice');
    const id = events.find((event) => event.type === 'choice_prompt')?.data?.id as string;

    expect(channel.cancelInteraction(id, 'wrong-request')).toBe(false);
    expect(channel.cancelInteraction(id, 'request-choice')).toBe(true);
    expect(channel.cancelInteraction(id, 'request-choice')).toBe(false);
    await expect(decision).resolves.toBe('');
  });

  it('tells only the screen listening on the old session to follow a re-bind', () => {
    const channel = new WebChannel('Mercury');
    const seen: Record<string, string[]> = { old: [], other: [] };
    for (const [key, sessionId] of [['old', 'sess-old'], ['other', 'sess-other']] as const) {
      channel.addSSEClient({
        enqueue(value: Uint8Array) { seen[key].push(new TextDecoder().decode(value)); },
        close() {},
      } as unknown as ReadableStreamDefaultController, sessionId);
    }
    channel.sendSessionSwitched('sess-old', { id: 'sess-new', shortId: 'sess-new', alias: 'obsidian-cedar', title: 'New session' });
    expect(seen.old.join('')).toContain('event: session_switched');
    expect(seen.old.join('')).toContain('"alias":"obsidian-cedar"');
    expect(seen.other).toEqual([]);
  });

  it('scopes allow-all mode to its Cloud session', async () => {
    const channel = new WebChannel('Mercury');
    channel.setSessionPermissionMode('session-allowed', 'allow-all');
    channel.emitCloudMessage('work', 'request-allowed', 'session-allowed', 'conversation-1', undefined, () => true);

    await expect(channel.askPermission('Write file?', 'request-allowed')).resolves.toBe('yes');
  });

  it('still asks in an allow-all session when the prompt must always ask', async () => {
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    channel.setSessionPermissionMode('session-allowed', 'allow-all');
    channel.emitCloudMessage('work', 'request-allowed', 'session-allowed', 'conversation-1', undefined, (event) => {
      events.push(event);
      return true;
    });

    const decision = channel.askPermission('MCP tool call', 'request-allowed', { alwaysAsk: true });
    const id = events.find((event) => event.type === 'permission_request')?.data?.id as string;
    expect(id).toBeTruthy();
    expect(channel.resolveApproval(id, 'no', 'request-allowed')).toBe(true);
    await expect(decision).resolves.toBe('no');
  });

  it('still asks under the global bypass when the prompt must always ask', async () => {
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    channel.setBypassPermissions(true);
    channel.emitCloudMessage('work', 'request-bypass', 'session-bypass', 'conversation-1', undefined, (event) => {
      events.push(event);
      return true;
    });

    await expect(channel.askPermission('Write file?', 'request-bypass')).resolves.toBe('yes');
    const decision = channel.askPermission('MCP tool call', 'request-bypass', { alwaysAsk: true });
    const id = events.find((event) => event.type === 'permission_request')?.data?.id as string;
    expect(channel.resolveApproval(id, 'yes', 'request-bypass')).toBe(true);
    await expect(decision).resolves.toBe('yes');
  });
});

describe('WebChannel plan checklist', () => {
  it('sends the plan only to that conversation and keeps it for reopening', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { PlanStore } = await import('../core/plan.js');
    const channel = new WebChannel('Mercury');
    channel.plans = new PlanStore(join(mkdtempSync(join(tmpdir(), 'mercury-webplan-')), 'plans.json'));
    const seen: Record<string, string[]> = { a: [], b: [] };
    for (const id of ['a', 'b']) {
      channel.addSSEClient({ enqueue: (v: Uint8Array) => seen[id].push(new TextDecoder().decode(v)), close() {} } as unknown as ReadableStreamDefaultController, id);
    }
    channel.sendPlan([{ label: 'Research', status: 'active' }, { label: 'Write', status: 'pending' }], 'a');
    expect(seen.a.join('')).toContain('event: plan');
    expect(seen.a.join('')).toContain('"label":"Research"');
    expect(seen.b.join('')).not.toContain('event: plan');
    expect(channel.plans.get('a')?.steps).toHaveLength(2);
    channel.sendPlan([{ label: 'x', status: 'nonsense' }], 'a');
    expect(channel.plans.get('a')?.steps[0].label).toBe('Research');
  });
});

describe('WebChannel Cloud media and attachments', () => {
  it('keeps a Cloud request attached after its turn until its background media is ready', async () => {
    const channel = new WebChannel('Mercury');
    const events: Array<{ type: string }> = [];
    channel.emitCloudMessage('make a video', 'request-media', 'session-m', 'conversation-m', undefined, (event) => {
      events.push(event);
      return true;
    });

    channel.sendMediaPending({ id: 'job-1', kind: 'video', prompt: 'Kyoto in autumn', createdAt: Date.now() }, 'request-media');
    await channel.send('Started your video.', 'request-media');
    expect(channel.hasCloudEventHandler('request-media')).toBe(true);

    channel.sendMediaReady('Your video is ready.', [{ name: 'kyoto.mp4', kind: 'video' }], 'request-media', 'job-1');

    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['media_pending', 'text_done', 'media_ready']));
    expect(channel.hasCloudEventHandler('request-media')).toBe(false);
  });

  it('releases a Cloud request at the end of its turn when no media is pending', async () => {
    const channel = new WebChannel('Mercury');
    channel.emitCloudMessage('hello', 'request-plain', 'session-p', 'conversation-p', undefined, () => true);

    await channel.send('Hi!', 'request-plain');

    expect(channel.hasCloudEventHandler('request-plain')).toBe(false);
  });

  it('hands files attached in Cloud chat to the agent with the message', () => {
    const channel = new WebChannel('Mercury');
    const seen: unknown[] = [];
    channel.onMessage((msg) => { seen.push(msg); });

    channel.emitCloudMessage('what is in this photo?', 'request-att', 'session-a', 'conversation-a', undefined, () => true, [
      { kind: 'image', path: '/tmp/photo.png', mime: 'image/png', name: 'photo.png' },
    ]);

    expect(seen[0]).toMatchObject({ content: 'what is in this photo?', metadata: { attachments: [{ kind: 'image', path: '/tmp/photo.png', name: 'photo.png' }] } });
  });
});
