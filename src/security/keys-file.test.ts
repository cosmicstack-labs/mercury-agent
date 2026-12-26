import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionManager } from '../capabilities/permissions.js';
import { commandTouchesMercuryKeysFile, isMercuryKeysFile } from './protected-paths.js';

let home: string;
const previous = process.env.MERCURY_HOME;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mercury-keys-'));
  process.env.MERCURY_HOME = home;
  writeFileSync(join(home, '.env'), 'OPENAI_API_KEY=sk-test\n');
  writeFileSync(join(home, 'mercury.yaml'), 'name: test\n');
});

afterEach(() => {
  if (previous === undefined) delete process.env.MERCURY_HOME; else process.env.MERCURY_HOME = previous;
  rmSync(home, { recursive: true, force: true });
});

function manager(): PermissionManager {
  const permissions = new PermissionManager();
  const manifest = permissions.getManifest();
  manifest.capabilities.filesystem.enabled = true;
  manifest.capabilities.shell.enabled = true;
  manifest.capabilities.shell.blocked = [];
  return permissions;
}

describe('the file that holds the API keys (~/.mercury/.env)', () => {
  it('is recognised, and look-alikes are not', () => {
    expect(isMercuryKeysFile(join(home, '.env'))).toBe(true);
    expect(isMercuryKeysFile(join(home, 'mercury.yaml'))).toBe(false);
    expect(isMercuryKeysFile(join(home, '.env.example'))).toBe(false);
    expect(commandTouchesMercuryKeysFile('cat ~/.mercury/.env')).toBe(true);
    expect(commandTouchesMercuryKeysFile(`grep KEY ${home}/.env`)).toBe(true);
    expect(commandTouchesMercuryKeysFile('cd ~/.mercury && cat .env')).toBe(true);
    expect(commandTouchesMercuryKeysFile('cat ~/.mercury/.envrc')).toBe(false);
    expect(commandTouchesMercuryKeysFile('cat ./project/.env')).toBe(false);
  });

  it('asks the owner before a file tool reads it, even under Allow All', async () => {
    const permissions = manager();
    const ask = vi.fn().mockResolvedValue('yes');
    permissions.onAsk(ask);
    permissions.setAutoApproveAll(true);

    await expect(permissions.checkFsAccess(join(home, '.env'), 'read')).resolves.toMatchObject({ allowed: true });
    expect(ask).toHaveBeenCalledOnce();
    expect(String(ask.mock.calls[0][0])).toMatch(/API keys/);
  });

  it('refuses the read when the owner says no, or when nobody can be asked', async () => {
    const no = manager();
    no.onAsk(vi.fn().mockResolvedValue('no'));
    await expect(no.checkFsAccess(join(home, '.env'), 'read')).resolves.toMatchObject({ allowed: false });

    const nobody = manager();
    await expect(nobody.checkFsAccess(join(home, '.env'), 'read')).resolves.toMatchObject({ allowed: false });
  });

  it('blocks shell commands that name it, and points to the file tools', async () => {
    const permissions = manager();
    permissions.setAutoApproveAll(true);
    const result = await permissions.checkShellCommand('cat ~/.mercury/.env');
    expect(result).toMatchObject({ allowed: false, needsApproval: false });
    expect(result.reason).toMatch(/read_file/);
  });

  it('leaves mercury.yaml readable without asking', async () => {
    const permissions = manager();
    const ask = vi.fn().mockResolvedValue('no');
    permissions.onAsk(ask);
    permissions.setAutoApproveAll(true);
    const result = await permissions.checkFsAccess(join(home, 'mercury.yaml'), 'read');
    expect(ask).not.toHaveBeenCalledWith(expect.stringMatching(/API keys/), expect.anything());
    expect(result.reason ?? '').not.toMatch(/API keys/);
  });
});
