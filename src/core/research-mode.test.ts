import { describe, expect, it } from 'vitest';
import { ResearchMode } from './research-mode.js';

describe('ResearchMode arming', () => {
  it('arms for the chat it was switched on in', () => {
    const mode = new ResearchMode();
    mode.setOn(undefined, { sessionId: 'telegram:42' });
    expect(mode.armedForSession('telegram:42')).toBe(true);
    expect(mode.armedForSession('telegram:7')).toBe(false);
  });

  it('arms the next message of a Mercury Cloud chat, whose messages each have their own channel id', () => {
    const mode = new ResearchMode();
    // `/research on` sent from Cloud: its own request id as the channel, the chat's session known.
    mode.setOn(undefined, { sessionId: 'request-1', canonicalSessionId: 'session-A' });

    expect(mode.armedForSession('request-2', 'session-A')).toBe(true);
    expect(mode.armedForSession('request-3', 'session-B')).toBe(false);
    // Cloud turns it off (or reads its state) by the chat's session.
    expect(mode.armedForSession('session-A')).toBe(true);
    mode.setOff();
    expect(mode.armedForSession('request-2', 'session-A')).toBe(false);
  });
});
