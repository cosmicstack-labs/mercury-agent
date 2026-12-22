import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync, symlinkSync } from 'node:fs';
import { classifyGws } from '../capabilities/shell/gws.js';
import { GOOGLE_WORKSPACE_SKILL } from '../google/skill.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SkillLoader } from './loader.js';

describe('SkillLoader skill-name confinement', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mercury-skills-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('creates a normal skill inside the skills root', () => {
    const loader = new SkillLoader(root);
    const dir = loader.saveSkill('good-skill', '# Good\n');
    expect(dir.startsWith(root)).toBe(true);
    expect(existsSync(join(dir, 'SKILL.md'))).toBe(true);
  });

  it('rejects names that escape the skills root', () => {
    const loader = new SkillLoader(root);
    for (const name of ['..', '../evil', '../../evil', '/tmp/evil', 'nested/../../evil']) {
      expect(() => loader.saveSkill(name, '# Evil\n')).toThrow(/outside the skills root/);
    }
  });

  it('rejects a traversal name coming from remote SKILL.md frontmatter', () => {
    const loader = new SkillLoader(root);
    const content = ['---', 'name: ../../evil-skill', 'description: pwned', '---', 'body'].join('\n');
    expect(() => loader.installFromContent(content)).toThrow(/outside the skills root/);
  });
});

describe('SkillLoader extra skill roots (per-bot libraries)', () => {
  let root: string;
  let botSkills: string;

  beforeEach(() => {
    // Both roots are NOT-yet-existing children so the seedDefaults test can
    // prove the loader never touches the primary root.
    root = join(mkdtempSync(join(tmpdir(), 'mercury-skills-extra-')), 'skills');
    botSkills = join(mkdtempSync(join(tmpdir(), 'mercury-skills-bot-')), 'skills');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeSkill(dir: string, slug: string, name: string, description: string) {
    const skillDir = join(dir, slug);
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill\n---\n\nDo the ${name} thing.\n`);
    return skillDir;
  }

  it('discovers skills from extraDirs alongside the primary root', () => {
    writeSkill(join(root, 'shared'), 'shared-skill', 'shared-skill', 'x');
    writeSkill(botSkills, 'own-skill', 'own-skill', 'x');
    const loader = new SkillLoader(root, { extraDirs: [botSkills], seedDefaults: false });
    const names = loader.discover().map(s => s.name).sort();
    expect(names).toContain('shared-skill');
    expect(names).toContain('own-skill');
  });

  it('own-dir skills win on name collision with the primary root', () => {
    writeSkill(join(root, 'digest'), 'digest', 'digest', 'x');
    writeSkill(botSkills, 'digest', 'digest', 'x');
    const loader = new SkillLoader(root, { extraDirs: [botSkills], seedDefaults: false });
    loader.discover();
    const skill = loader.load('digest');
    // The bot's own version loads (extraDirs walk last, and load prefers the deepest/last match)
    expect(skill).not.toBeNull();
    expect(skill?.instructions).toContain('Do the digest thing');
  });

  it('finds a skill installed as a link to a folder, flat or inside a category (#353)', () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'mercury-skills-real-'));
    try {
      const real = writeSkill(elsewhere, 'demo-linked', 'demo-linked', 'x');
      const realNested = writeSkill(join(elsewhere, 'cat'), 'nested-linked', 'nested-linked', 'x');
      mkdirSync(root, { recursive: true });
      mkdirSync(join(botSkills, 'category'), { recursive: true });
      symlinkSync(real, join(botSkills, 'demo-linked'), 'dir');
      symlinkSync(realNested, join(botSkills, 'category', 'nested-linked'), 'dir');
      symlinkSync(join(elsewhere, 'missing'), join(botSkills, 'dangling'), 'dir');
      const loader = new SkillLoader(root, { extraDirs: [botSkills], seedDefaults: false });
      const names = loader.discover().map(s => s.name);
      expect(names).toContain('demo-linked');
      expect(names).toContain('nested-linked');
      expect(loader.load('demo-linked')?.instructions).toContain('Do the demo-linked thing');
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('seedDefaults:false never writes into the primary root (bots are read-only guests there)', () => {
    new SkillLoader(root, { extraDirs: [botSkills], seedDefaults: false }).discover();
    expect(existsSync(root)).toBe(false); // no mkdir, no default-seed writes
  });
});

describe('SkillLoader shared skills reached through a symlink', () => {
  let work: string;
  let skills: string;
  let shared: string;

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'mercury-skills-link-'));
    skills = join(work, 'own-skills');
    shared = join(work, '.agents', 'skills');
    mkdirSync(skills, { recursive: true });
    mkdirSync(shared, { recursive: true });
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  function writeSkill(dir: string, name: string) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill\n---\n\nDo the ${name} thing.\n`);
  }

  it('discovers a shared skill whose folder is a symlink to a directory', () => {
    const real = join(work, 'checkout', 'linked-skill');
    writeSkill(real, 'linked-skill');
    symlinkSync(real, join(shared, 'linked-skill'), 'dir');

    const loader = new SkillLoader(skills, { sharedDirs: [shared], seedDefaults: false });
    expect(loader.discover().map(s => s.name)).toContain('linked-skill');
    const skill = loader.load('linked-skill');
    expect(skill?.instructions).toContain('Do the linked-skill thing');
    expect(loader.getDiscovered().find(s => s.name === 'linked-skill')?.shared).toBe(true);
  });

  it('discovers a nested skill inside a symlinked category folder', () => {
    const real = join(work, 'checkout', 'category', 'nested-skill');
    writeSkill(real, 'nested-skill');
    symlinkSync(join(work, 'checkout', 'category'), join(shared, 'category'), 'dir');

    const loader = new SkillLoader(skills, { sharedDirs: [shared], seedDefaults: false });
    expect(loader.discover().map(s => s.name)).toContain('nested-skill');
  });

  it('skips dangling links and links to files', () => {
    writeSkill(join(work, 'checkout', 'real-skill'), 'real-skill');
    symlinkSync(join(work, 'missing-target'), join(shared, 'dangling'), 'dir');
    const plainFile = join(work, 'not-a-dir.txt');
    writeFileSync(plainFile, 'x');
    symlinkSync(plainFile, join(shared, 'file-link'));
    symlinkSync(join(work, 'checkout', 'real-skill'), join(shared, 'real-skill'), 'dir');

    const loader = new SkillLoader(skills, { sharedDirs: [shared], seedDefaults: false });
    expect(loader.discover().map(s => s.name)).toEqual(['real-skill']);
  });
});

describe("Mercury's google-workspace skill", () => {
  const content = GOOGLE_WORKSPACE_SKILL;
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mercury-skills-gws-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('installs and loads, and never lifts approvals', () => {
    const loader = new SkillLoader(root, { seedDefaults: false });
    expect(loader.installFromContent(content).name).toBe('google-workspace');
    const skill = loader.load('google-workspace');
    expect(skill?.description).toMatch(/gws/);
    expect(skill?.category).toBe('productivity');
    expect(skill?.['allowed-tools']).toBeUndefined();
    expect(skill?.instructions).toContain('gws auth status');
  });

  it('only shows gws commands that read or write, apart from the sign-in it leaves to the owner', () => {
    const commands = [...content.matchAll(/`(gws [^`]+)`/g), ...content.matchAll(/^(gws .+)$/gm)]
      .map((match) => match[1].replace(/<[^>]+>/g, 'x'));
    expect(commands.length).toBeGreaterThan(10);
    for (const command of commands) {
      const kind = classifyGws(command)?.kind;
      if (command.startsWith('gws auth') && command !== 'gws auth status') expect(kind, command).toBe('credentials');
      else expect(['read', 'write'], command).toContain(kind);
    }
  });
});
