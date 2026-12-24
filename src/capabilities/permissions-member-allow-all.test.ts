import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'mercury-member-allow-all-'));
  process.env.MERCURY_HOME = dir;
  return dir;
});

const { PermissionManager } = await import('./permissions.js');

/** The owner picked Allow All (Signal/Telegram button or /permissions) in a session. */
function allowAllManager(project: string) {
  const permissions = new PermissionManager();
  const manifest = permissions.getManifest();
  manifest.capabilities.shell.enabled = true;
  manifest.capabilities.shell.blocked = ['sudo *'];
  manifest.capabilities.filesystem.enabled = true;
  manifest.capabilities.filesystem.scopes = [{ path: project, read: true, write: true }];
  permissions.setAllowAll(true);
  return permissions;
}

describe('Allow All is the owner session choice: a channel member never inherits it', () => {
  let project: string;
  let outside: string;

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'mercury-member-project-'));
    outside = mkdtempSync(join(tmpdir(), 'mercury-member-outside-'));
    writeFileSync(join(project, 'inside.txt'), 'ok');
    writeFileSync(join(outside, 'secret.txt'), 'secret');
  });

  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('a plugin-channel member command is not auto-approved and still asks', async () => {
    const asked: string[] = [];
    const permissions = allowAllManager(project);
    permissions.onAsk(async (prompt) => {
      asked.push(prompt);
      return 'no';
    });
    const result = await permissions.withTurn(async () => {
      permissions.setCurrentContext('whatsapp', 'whatsapp:+155****2222');
      permissions.setCurrentSenderRole('member');
      return permissions.checkShellCommand('npm install');
    });
    expect(result.allowed).toBe(false);
    expect(asked).toContain('Run command: npm install');
  });

  it('the owner on the same channel still runs freely under Allow All', async () => {
    const permissions = allowAllManager(project);
    permissions.onAsk(async () => 'no');
    const result = await permissions.withTurn(async () => {
      permissions.setCurrentContext('whatsapp', 'whatsapp:+155****1111');
      permissions.setCurrentSenderRole('admin');
      return permissions.checkShellCommand('npm install');
    });
    expect(result).toMatchObject({ allowed: true, needsApproval: false });
  });

  it('a local CLI turn keeps the old behaviour (no sender role)', async () => {
    const permissions = allowAllManager(project);
    permissions.onAsk(async () => 'no');
    await expect(permissions.checkShellCommand('npm install')).resolves.toMatchObject({ allowed: true });
  });

  it('a member does not get the whole-disk read scope Allow All adds', async () => {
    const asked: string[] = [];
    const permissions = allowAllManager(project);
    permissions.onAsk(async (prompt) => {
      asked.push(prompt);
      return 'no';
    });
    // The owner (CLI) reads anywhere while Allow All is on.
    await expect(permissions.checkFsAccess(join(outside, 'secret.txt'), 'read')).resolves.toMatchObject({ allowed: true });
    // A member turn still stays inside the scopes it was granted.
    const member = await permissions.withTurn(async () => {
      permissions.setCurrentContext('whatsapp', 'whatsapp:+155****2222');
      permissions.setCurrentSenderRole('member');
      const outsideRead = await permissions.checkFsAccess(join(outside, 'secret.txt'), 'read');
      const outsideWrite = await permissions.checkFsAccess(join(outside, 'secret.txt'), 'write');
      const insideRead = await permissions.checkFsAccess(join(project, 'inside.txt'), 'read');
      const insideWrite = await permissions.checkFsAccess(join(project, 'inside.txt'), 'write');
      return { outsideRead, outsideWrite, insideRead, insideWrite };
    });
    expect(member.outsideRead.allowed).toBe(false);
    expect(member.outsideWrite.allowed).toBe(false);
    expect(member.insideRead.allowed).toBe(true);
    // A write inside the granted scope still asks the owner, as before.
    expect(member.insideWrite.allowed).toBe(false);
    expect(asked.some((prompt) => prompt.startsWith('Write to file:'))).toBe(true);
  });

  it('a member turn on another remote channel is not auto-approved either', async () => {
    const asked: string[] = [];
    const permissions = allowAllManager(project);
    permissions.onAsk(async (prompt) => {
      asked.push(prompt);
      return 'no';
    });
    const result = await permissions.withTurn(async () => {
      permissions.setCurrentContext('telegram', 'telegram:group-1');
      permissions.setCurrentSenderRole('member');
      return permissions.checkShellCommand('npm install');
    });
    expect(result.allowed).toBe(false);
    expect(asked).toContain('Run command: npm install');
  });

  it('plugin tool approval is not granted to a member by Allow All', async () => {
    const permissions = allowAllManager(project);
    permissions.onAsk(async () => 'no');
    const member = await permissions.withTurn(async () => {
      permissions.setCurrentContext('whatsapp', 'whatsapp:+155****2222');
      permissions.setCurrentSenderRole('member');
      return permissions.approvePluginTool('calendar.create_event', 'Create event');
    });
    expect(member).toBe(false);
    const owner = await permissions.withTurn(async () => {
      permissions.setCurrentContext('whatsapp', 'whatsapp:+155****1111');
      permissions.setCurrentSenderRole('admin');
      return permissions.approvePluginTool('calendar.create_event', 'Create event');
    });
    expect(owner).toBe(true);
  });
});
