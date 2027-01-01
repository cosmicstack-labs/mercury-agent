import { describe, expect, it, vi } from 'vitest';
import { DiscordChannel } from './discord.js';
import { SignalChannel } from './signal.js';
import { SlackChannel } from './slack.js';
import { TelegramChannel } from './telegram.js';
import { mdToTelegram } from '../utils/markdown.js';

/** A reply longer than one platform message must arrive whole, in several messages. */

const config = {
  channels: {
    telegram: { admins: [], members: [], pendingRequests: [] },
    discord: { streaming: false },
    signal: { mode: 'dm' },
    slack: {},
  },
} as any;

/** Numbered lines, so a lost or repeated part shows. */
const reply = (lines: number) =>
  Array.from({ length: lines }, (_, i) => `line ${i} of the reply`).join('\n');

async function* once(text: string) {
  yield text;
}

const words = (messages: string[]) => messages.join('\n').split(/\s+/).join(' ');

function telegram() {
  const channel = new TelegramChannel(config);
  const sent: string[] = [];
  (channel as any).bot = { api: { sendMessage: vi.fn(async (_id: number, text: string) => { sent.push(text); return { message_id: 1 }; }) } };
  (channel as any).resolveTargetChatIds = () => [4242];
  return { channel, sent };
}

function discord() {
  const channel = new DiscordChannel(config);
  const sent: string[] = [];
  (channel as any).client = {};
  (channel as any).resolveTargetChannel = async () => ({ id: '1', send: async (m: { content: string }) => { sent.push(m.content); } });
  return { channel, sent };
}

function signal() {
  const channel = new SignalChannel(config);
  const sent: string[] = [];
  (channel as any).rpc = {};
  (channel as any).resolveTarget = () => '+10000000000';
  (channel as any).sendRaw = async (text: string) => { sent.push(text); return true; };
  (channel as any).delay = async () => {};
  return { channel, sent };
}

function slack() {
  const channel = new SlackChannel(config);
  const sent: string[] = [];
  (channel as any).app = { client: { chat: { postMessage: async (m: { text: string }) => { sent.push(m.text); return { ts: '1' }; } } } };
  (channel as any).resolveTargetChannel = () => 'C1';
  return { channel, sent };
}

describe.each([
  ['Telegram', telegram, 4096, 500],
  ['Discord', discord, 2000, 250],
  ['Signal', signal, 4000, 500],
  ['Slack', slack, 40000, 2500],
] as const)('%s long replies', (_name, make, limit, lines) => {
  it.each(['send', 'stream'] as const)('%s delivers every part within the message limit', async (method) => {
    const { channel, sent } = make();
    const text = reply(lines);
    expect(text.length).toBeGreaterThan(limit);

    if (method === 'send') await channel.send(text, 'target');
    else await channel.stream(once(text), 'target');

    expect(sent.length).toBeGreaterThan(1);
    for (const message of sent) expect(message.length).toBeLessThanOrEqual(limit);
    expect(words(sent)).toBe(words([text]));
  });

  it('sends a short reply as one unchanged message', async () => {
    const { channel, sent } = make();
    await channel.stream(once('a short reply'), 'target');
    expect(sent).toEqual(['a short reply']);
  });
});

describe('Discord with streaming edits', () => {
  it('replaces the preview with every part of a long reply', async () => {
    const channel = new DiscordChannel({ channels: { discord: { streaming: true } } } as any);
    const sent: string[] = [];
    const preview = { edit: vi.fn(async () => {}), delete: vi.fn(async () => {}) };
    (channel as any).client = {};
    (channel as any).startTypingLoop = () => {};
    (channel as any).resolveTargetChannel = async () => ({
      send: async (m: { content: string }) => { sent.push(m.content); return preview; },
    });
    const text = reply(250);

    await channel.stream(once(text), 'target');

    expect(preview.delete).toHaveBeenCalled();
    const [, ...parts] = sent; // the first message is the preview that was deleted
    expect(words(parts)).toBe(words([text]));
  });
});

describe('a message that is not split', () => {
  it('is still cut to one Telegram message', () => {
    const out = mdToTelegram(reply(500));
    expect(out.length).toBeLessThanOrEqual(4096);
    expect(out.endsWith('...')).toBe(true);
  });
});
