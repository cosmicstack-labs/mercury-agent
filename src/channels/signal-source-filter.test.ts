// Regression tests for the Signal source filter (private + group modes).
//
// Bug background: signal-cli emits a syncMessage.sentMessage envelope for EVERY
// message the account owner sends from a linked device — including 1:1 DMs to
// third parties. The sync→dataMessage conversion in handleEnvelopeInner forced
// effectiveSource to the account itself and discarded sentMessage.destination,
// so in private mode every DM the owner sent passed the "is it me?" filter and
// got answered in Note to Self. The fix gates the sync path on the destination
// being the account itself (Note to Self) in private mode.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { SignalChannel } from './signal.js';
import type { MercuryConfig } from '../utils/config.js';
import type { ChannelMessage } from '../types/channel.js';

/** The channel's private parts these tests drive directly. */
type SignalInternals = {
  handleEnvelope(envelope: unknown): void;
  reloadConfigFromDisk: () => void;
  rpc: unknown;
};
const internals = (ch: SignalChannel): SignalInternals => ch as unknown as SignalInternals;

const OWNER = '+10000000000';
const ALICE = '+15555550123';
const GROUP_ID = 'group-abc';

function makeConfig(mode: string): MercuryConfig {
  return {
    channels: {
      signal: {
        enabled: true,
        phoneNumber: OWNER,
        mode,
        groupId: mode === 'group' ? GROUP_ID : undefined,
        groupName: mode === 'group' ? 'Mercury' : undefined,
        admins: [{ phoneNumber: OWNER, role: 'admin', pairedAt: new Date().toISOString() }],
        members: [{ phoneNumber: ALICE, role: 'member', pairedAt: new Date().toISOString() }],
        pending: [],
      },
    },
  } as unknown as MercuryConfig;
}

function makeChannel(config: MercuryConfig) {
  const ch = new SignalChannel(config);
  // Keep the in-memory fixture config instead of reading the real one from disk.
  internals(ch).reloadConfigFromDisk = () => {};
  const emitted: ChannelMessage[] = [];
  ch.onMessage((m) => emitted.push(m));
  return { ch, emitted };
}

let ts = 1718000000000;
function nextTs() {
  return ++ts;
}

// Envelope shapes mirror signal-cli JSON-RPC `receive` notifications.
function syncSentEnvelope(opts: { text: string; destination?: string; destinationNumber?: string; groupId?: string }) {
  const t = nextTs();
  return {
    source: OWNER, // sync envelopes always carry the account itself as source
    sourceUuid: 'owner-uuid',
    sourceName: 'You',
    timestamp: t,
    syncMessage: {
      sentMessage: {
        timestamp: t,
        message: opts.text,
        destination: opts.destination,
        destinationNumber: opts.destinationNumber,
        groupInfo: opts.groupId ? { groupId: opts.groupId, groupName: 'Some Group' } : undefined,
      },
    },
  };
}

function incomingEnvelope(opts: { from: string; text: string; groupId?: string }) {
  const t = nextTs();
  return {
    source: opts.from,
    sourceUuid: `${opts.from}-uuid`,
    sourceName: 'Sender',
    timestamp: t,
    dataMessage: {
      timestamp: t,
      message: opts.text,
      groupInfo: opts.groupId ? { groupId: opts.groupId, groupName: 'Some Group' } : undefined,
    },
  };
}

describe('Signal private mode — only Note to Self is processed', () => {
  it('drops a synced DM the owner sent to a third party', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'hey Alice, lunch?', destination: ALICE }));
    expect(emitted).toHaveLength(0);
  });

  it('drops a synced DM addressed by destinationNumber only', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'hey Alice', destinationNumber: ALICE }));
    expect(emitted).toHaveLength(0);
  });

  it('drops a synced message the owner sent to a group', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'hi group', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(0);
  });

  it('processes a synced Note to Self (destination = own number)', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'remind me to buy milk', destination: OWNER }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].channelId).toBe(`signal:${OWNER}`);
  });

  it('processes a synced Note to Self addressed via destinationNumber', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'note', destinationNumber: OWNER }));
    expect(emitted).toHaveLength(1);
  });

  it('processes a real incoming Note to Self dataMessage (source = self)', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'note from another device' }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].channelId).toBe(`signal:${OWNER}`);
  });

  it('drops an incoming DM from a third party', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: ALICE, text: 'hi mercury' }));
    expect(emitted).toHaveLength(0);
  });

  it('drops an incoming group message', () => {
    const { ch, emitted } = makeChannel(makeConfig('private'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: ALICE, text: 'hi all', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(0);
  });
});

describe('Signal group mode — only the configured group is processed', () => {
  it('drops a synced DM the owner sent to a third party', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'hey Alice', destination: ALICE }));
    expect(emitted).toHaveLength(0);
  });

  it('drops a synced message the owner sent to a DIFFERENT group', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'wrong group', groupId: 'group-xyz' }));
    expect(emitted).toHaveLength(0);
  });

  it('processes a synced message the owner sent to the configured group', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(syncSentEnvelope({ text: 'hello mercury group', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].channelId).toBe(`signal:${GROUP_ID}`);
  });

  it('processes an incoming group message from a paired member', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: ALICE, text: 'hey mercury', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].channelId).toBe(`signal:${GROUP_ID}`);
  });

  it('marks a member turn with the member role at the top level', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: ALICE, text: 'hey mercury', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].senderRole).toBe('member');
  });

  it('marks an admin turn with the admin role at the top level', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'hey mercury', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].senderRole).toBe('admin');
  });

  it('drops an incoming 1:1 DM even from the admin', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'private hello' }));
    expect(emitted).toHaveLength(0);
  });

  it('drops a message from a different group', () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).handleEnvelope(incomingEnvelope({ from: ALICE, text: 'wrong place', groupId: 'group-xyz' }));
    expect(emitted).toHaveLength(0);
  });

  it('resolves group-scoped pending approval when admin replies yes or always', async () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).rpc = { sendMessage: async () => true };

    const p1 = ch.askPermission('Write file?', `signal:${GROUP_ID}`);
    await new Promise((r) => setTimeout(r, 0));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'yes', groupId: GROUP_ID }));
    expect(await p1).toBe('yes');
    expect(emitted).toHaveLength(0);

    const p2 = ch.askPermission('Write file?', `signal:${GROUP_ID}`);
    await new Promise((r) => setTimeout(r, 0));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'always', groupId: GROUP_ID }));
    expect(await p2).toBe('always');
    expect(emitted).toHaveLength(0);
  });

  it('resolves group-scoped /permissions prompt when admin replies ask-me or allow-all', async () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).rpc = { sendMessage: async () => true };

    const p1 = ch.askPermissionMode(`signal:${GROUP_ID}`);
    await new Promise((r) => setTimeout(r, 0));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'ask-me', groupId: GROUP_ID }));
    expect(await p1).toBe('ask-me');
    expect(emitted).toHaveLength(0);

    const p2 = ch.askPermissionMode(`signal:${GROUP_ID}`);
    await new Promise((r) => setTimeout(r, 0));
    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'allow-all', groupId: GROUP_ID }));
    expect(await p2).toBe('allow-all');
    expect(emitted).toHaveLength(0);
  });

  it('does not allow a non-admin member to resolve a group-scoped permission prompt', async () => {
    const { ch, emitted } = makeChannel(makeConfig('group'));
    internals(ch).rpc = { sendMessage: async () => true };

    const p = ch.askPermission('Write file?', `signal:${GROUP_ID}`);
    await new Promise((r) => setTimeout(r, 0));
    internals(ch).handleEnvelope(incomingEnvelope({ from: ALICE, text: 'yes', groupId: GROUP_ID }));
    expect(emitted).toHaveLength(1);

    internals(ch).handleEnvelope(incomingEnvelope({ from: OWNER, text: 'no', groupId: GROUP_ID }));
    expect(await p).toBe('no');
  });

  it('resolves signal-cli image and document attachments and rejects traversal ids', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-sig-att-'));
    const attDir = path.join(tmpRoot, 'attachments');
    fs.mkdirSync(attDir, { recursive: true });
    const imgExact = path.join(attDir, 'photo123.jpg');
    const imgNoExt = path.join(attDir, 'bareid.png');
    const docFile = path.join(attDir, 'notes1.txt');
    const outsideSecret = path.join(tmpRoot, 'secret.txt');
    fs.writeFileSync(imgExact, Buffer.from([0xff, 0xd8, 0xff]));
    fs.writeFileSync(imgNoExt, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(docFile, 'hello');
    fs.writeFileSync(outsideSecret, 'top-secret');

    const prevDir = process.env.SIGNAL_CLI_CONFIG_DIR;
    process.env.SIGNAL_CLI_CONFIG_DIR = tmpRoot;
    try {
      const { ch, emitted } = makeChannel(makeConfig('group'));
      const t = nextTs();
      internals(ch).handleEnvelope({
        source: OWNER,
        sourceUuid: 'owner-uuid',
        sourceName: 'Owner',
        timestamp: t,
        dataMessage: {
          timestamp: t,
          message: 'What is in this photo?',
          groupInfo: { groupId: GROUP_ID, groupName: 'Mercury' },
          attachments: [
            { id: 'photo123.jpg', contentType: 'image/jpeg' },
            { id: 'bareid', contentType: 'image/png', filename: 'screen.png' },
            { id: 'notes1.txt', contentType: 'text/plain', filename: 'notes.txt' },
            { id: '../secret.txt', contentType: 'text/plain' },
          ],
        },
      });
      expect(emitted).toHaveLength(1);
      const atts = emitted[0].metadata?.attachments as Array<{ kind: string; path: string; mime?: string; name?: string }>;
      expect(atts).toHaveLength(3);
      expect(atts[0]).toMatchObject({ kind: 'image', path: imgExact, mime: 'image/jpeg' });
      expect(atts[1]).toMatchObject({ kind: 'image', path: imgNoExt, mime: 'image/png', name: 'screen.png' });
      expect(atts[2]).toMatchObject({ kind: 'document', path: docFile, mime: 'text/plain', name: 'notes.txt' });
    } finally {
      if (prevDir === undefined) delete process.env.SIGNAL_CLI_CONFIG_DIR;
      else process.env.SIGNAL_CLI_CONFIG_DIR = prevDir;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
