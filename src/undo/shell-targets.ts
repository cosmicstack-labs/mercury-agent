/**
 * What a shell command will change, read before it runs (ADR-054), so the
 * task journal can keep a copy first.
 *
 * Reads the command the way the shell will (quotes, `~`, `$HOME`, `cd` between
 * segments, globs in the last part of a path). Commands that only read are
 * ignored. A command whose writes can't be known (a script, an installer, a
 * variable as the target) is reported as opaque, so Undo can say so.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { blocklistWords } from '../capabilities/shell/normalize.js';
import { journalActive, noteUndoable, recordBeforeChange, recordGitHead } from './journal.js';

export interface CommandTargets {
  /** Paths to record before the command runs. */
  paths: string[];
  /** Repositories where it commits (record HEAD first). */
  commits: string[];
  /** Parts whose effect can't be read, one line each. */
  opaque: string[];
}

/** Programs that only read, or only touch places Undo doesn't cover (caches, the network). */
const READ_ONLY = new Set([
  'ls', 'cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'du', 'df', 'ps', 'top', 'htop',
  'which', 'whereis', 'type', 'whoami', 'id', 'pwd', 'echo', 'printf', 'wc', 'sort', 'uniq', 'cut', 'tr', 'jq', 'yq', 'stat',
  'file', 'diff', 'cmp', 'date', 'cal', 'uname', 'sw_vers', 'hostname', 'uptime', 'env', 'printenv', 'history', 'tree',
  'md5', 'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'base64', 'xxd', 'hexdump', 'od', 'strings', 'otool', 'nm', 'lsof',
  'netstat', 'ifconfig', 'ip', 'arp', 'ping', 'traceroute', 'dig', 'nslookup', 'host', 'whois', 'nmap', 'networksetup',
  'system_profiler', 'mdfind', 'mdls', 'defaults', 'pmset', 'vm_stat', 'iostat', 'sysctl', 'locale', 'man', 'true', 'false',
  'sleep', 'test', '[', 'exit', 'ffprobe', 'mediainfo', 'exiftool', 'pdfinfo', 'pdftotext', 'identify', 'say', 'open',
  'pbcopy', 'pbpaste', 'osascript', 'column', 'fold', 'nl', 'rev', 'seq', 'yes', 'basename', 'dirname', 'realpath', 'readlink',
]);

/** Package-manager and test-runner verbs whose effect stays inside the project's own build output. */
const PROJECT_RUNNERS = /^(npm|pnpm|yarn|bun|npx|bunx|cargo|go|make|pytest|vitest|jest|tsc|eslint|prettier|ruff|mypy|deno|swift|xcodebuild|gradle|mvn|dotnet|mix|rake|bundle|composer|poetry|uv|pip|pip3|brew|apt|apt-get|docker|kubectl|gh|node|python|python3|ruby|perl|php)$/;
const READ_ONLY_GIT = /^(status|log|diff|show|branch|remote|config|rev-parse|ls-files|blame|describe|tag|fetch|grep|shortlog|reflog|cat-file|ls-tree|whatchanged|worktree)$/;
const WRAPPERS = /^(sudo|doas|env|nice|nohup|time|command|builtin|exec|timeout|caffeinate)$/;

function expandHome(p: string): string {
  return p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;
}

/** `a{1,2}b` → a1b, a2b (one level, as the shell does for a plain list). */
function braces(word: string): string[] {
  const m = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word);
  return m ? m[2].split(',').flatMap((part) => braces(`${m[1]}${part}${m[3]}`)) : [word];
}

/** A word as paths: braces expanded, `~` expanded, relative to `cwd`; a glob in the last part matched against the folder. */
function pathsOf(word: string, cwd: string): string[] {
  const words = braces(word);
  return words.length > 1 ? words.flatMap((w) => pathOf(w, cwd)) : pathOf(word, cwd);
}

function pathOf(word: string, cwd: string): string[] {
  const abs = resolve(cwd, expandHome(word));
  const name = basename(abs);
  if (!/[*?[]/.test(name) || /[*?[]/.test(dirname(abs))) return [abs];
  const re = new RegExp(`^${name.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  try {
    return readdirSync(dirname(abs)).filter((n) => re.test(n) && !n.startsWith('.')).map((n) => join(dirname(abs), n));
  } catch {
    return [];
  }
}

function isDir(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

/** The topmost folder `mkdir -p` would create. */
function firstMissing(p: string): string {
  let cur = p;
  while (!existsSync(dirname(cur)) && dirname(cur) !== cur) cur = dirname(cur);
  return cur;
}

/** Redirect targets in a segment: `> f`, `>> f`, `2> f`, `&> f` (not `>&2` or /dev/*). */
function redirectTargets(segment: string): string[] {
  const out: string[] = [];
  for (const m of segment.matchAll(/(?:^|[^<>&\d])(?:\d|&)?>>?\s*(?!&)("[^"]*"|'[^']*'|[^\s|;&<>()]+)/g)) {
    const t = m[1].replace(/^["']|["']$/g, '');
    if (!t.startsWith('/dev/')) out.push(t);
  }
  return out;
}

/** Read one command line. Never throws. */
export function commandTargets(command: string, cwd: string, split: (c: string) => string[]): CommandTargets {
  const out: CommandTargets = { paths: [], commits: [], opaque: [] };
  let here = cwd;
  let segments: string[];
  // The splitter reads `{` and `}` as command grouping; keep a `{a,b}` list in one word.
  const lists: string[] = [];
  const shielded = command.replace(/\{([^{}\s]*,[^{}\s]*)\}/g, (_, inner: string) => `\uE000${lists.push(inner) - 1}\uE001`);
  try {
    segments = split(shielded).map((seg) => seg.replace(/\uE000(\d+)\uE001/g, (_, i: string) => `{${lists[Number(i)]}}`));
  } catch { return { ...out, opaque: [command.slice(0, 120)] }; }
  for (const segment of segments) {
    try {
      readSegment(segment);
    } catch {
      out.opaque.push(segment.slice(0, 120));
    }
  }
  out.paths = [...new Set(out.paths)];
  return out;

  function readSegment(segment: string): void {
    for (const t of redirectTargets(segment)) {
      if (/[$`]/.test(t)) out.opaque.push(segment.slice(0, 120));
      else out.paths.push(...pathsOf(t, here));
    }
    const words = blocklistWords(segment);
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0].text) || WRAPPERS.test(words[0].text))) {
      const w = words.shift()!.text;
      // timeout 5 cmd / nice -n 5 cmd: drop the wrapper's own value.
      if ((w === 'timeout' || w === 'nice') && words.length) { while (words.length && /^-|^\d/.test(words[0].text)) words.shift(); }
    }
    if (!words.length) return;
    const verb = basename(words[0].text);
    const args = words.slice(1);
    const plain = args.filter((a) => !a.text.startsWith('-'));
    const targetWords = (list: typeof args): string[] => {
      if (list.some((a) => a.expands)) { out.opaque.push(segment.slice(0, 120)); return []; }
      return list.flatMap((a) => pathsOf(a.text, here));
    };

    if (verb === 'cd') {
      const to = plain[0]?.text;
      if (to && !plain[0].expands) here = isAbsolute(expandHome(to)) ? expandHome(to) : resolve(here, to);
      return;
    }
    if (READ_ONLY.has(verb)) return;
    if (verb === 'find') {
      if (args.some((a) => ['-delete', '-exec', '-execdir', '-ok'].includes(a.text))) out.opaque.push(segment.slice(0, 120));
      return;
    }
    if (verb === 'git') {
      const sub = plain[0]?.text ?? '';
      if (sub === 'commit') { out.commits.push(here); return; }
      if (sub === 'add' || READ_ONLY_GIT.test(sub)) return;
      out.opaque.push(segment.slice(0, 120));
      return;
    }
    switch (verb) {
      case 'mv':
      case 'cp':
      case 'ln': {
        const t = args.findIndex((a) => a.text === '-t' || a.text === '--target-directory');
        let dest: typeof args[number] | undefined;
        let sources: typeof args;
        if (t >= 0) { dest = args[t + 1]; sources = plain.filter((a) => a !== dest); } else { dest = plain[plain.length - 1]; sources = plain.slice(0, -1); }
        if (!dest || !sources.length) return;
        if (dest.expands || sources.some((s) => s.expands)) { out.opaque.push(segment.slice(0, 120)); return; }
        const destPath = resolve(here, expandHome(dest.text));
        const srcPaths = sources.flatMap((s) => pathsOf(s.text, here));
        if (verb === 'mv') out.paths.push(...srcPaths);
        if (isDir(destPath)) out.paths.push(...srcPaths.map((s) => join(destPath, basename(s))));
        else out.paths.push(destPath);
        return;
      }
      case 'rm': case 'rmdir': case 'unlink': case 'trash': case 'shred': case 'touch': case 'truncate': case 'chmod': case 'chown': case 'chgrp': case 'xattr': {
        // chmod/chown take a mode or owner first.
        const list = /^(chmod|chown|chgrp)$/.test(verb) ? plain.slice(1) : plain;
        out.paths.push(...targetWords(list));
        return;
      }
      case 'mkdir': {
        const p = args.some((a) => /^-[a-zA-Z]*p/.test(a.text) || a.text === '--parents');
        for (const target of targetWords(plain)) out.paths.push(p ? firstMissing(target) : target);
        return;
      }
      case 'tee': {
        out.paths.push(...targetWords(plain));
        return;
      }
      case 'sed':
      case 'perl': {
        if (!args.some((a) => /^-[a-zA-Z]*i/.test(a.text) || a.text.startsWith('--in-place'))) return;
        const hasScriptFlag = args.some((a) => a.text === '-e' || a.text === '-f');
        // The first plain word is the script unless -e/-f gave it; with `sed -i ''` (macOS) skip the empty suffix.
        const files = plain.filter((a) => a.text !== '').slice(hasScriptFlag ? 0 : 1);
        const targets = targetWords(files);
        out.paths.push(...targets);
        // `-i.bak` also leaves a backup next to each file.
        const suffix = args.map((a) => /^-i(\S+)$/.exec(a.text)?.[1] ?? (a.text.startsWith('--in-place=') ? a.text.slice('--in-place='.length) : '')).find(Boolean);
        if (suffix) out.paths.push(...targets.map((t) => t + suffix));
        return;
      }
      case 'curl':
      case 'wget': {
        const o = args.findIndex((a) => a.text === '-o' || a.text === '--output' || (verb === 'wget' && a.text === '-O'));
        if (o >= 0 && args[o + 1]) out.paths.push(...targetWords([args[o + 1]]));
        else if (args.some((a) => a.text === '-O' || a.text === '--remote-name' || a.text === '-OJ')) out.opaque.push(segment.slice(0, 120));
        else if (verb === 'wget') out.opaque.push(segment.slice(0, 120));
        return;
      }
      case 'ffmpeg': {
        // The last plain word is the output file.
        const last = plain[plain.length - 1];
        if (last) out.paths.push(...targetWords([last]));
        return;
      }
      case 'rsync': {
        // The last plain word is the destination: `src` lands in dest/src, `src/` (its contents) in dest itself.
        const dest = plain[plain.length - 1];
        const sources = plain.slice(0, -1).filter((a) => !/^[^/]*:/.test(a.text));
        if (!dest || !sources.length || /^[^/]*:/.test(dest.text)) { out.opaque.push(segment.slice(0, 120)); return; }
        if (dest.expands || sources.some((a) => a.expands)) { out.opaque.push(segment.slice(0, 120)); return; }
        const destPath = resolve(here, expandHome(dest.text));
        const intoFolder = isDir(destPath) || dest.text.endsWith('/') || sources.length > 1;
        for (const src of sources) {
          out.paths.push(src.text.endsWith('/') || !intoFolder ? destPath : join(destPath, basename(src.text)));
          if (args.some((a) => a.text === '--remove-source-files')) out.paths.push(...pathsOf(src.text, here));
        }
        return;
      }
      case 'zip': case 'tar': case 'unzip': case '7z': case 'gzip': case 'gunzip':
        out.opaque.push(segment.slice(0, 120));
        return;
    }
    // Tests, builds and installs: their effect stays in the project's own output folders.
    if (PROJECT_RUNNERS.test(verb)) {
      const sub = plain[0]?.text ?? '';
      if (/^(test|t|run|build|lint|check|fmt|format|typecheck|start|dev|serve|exec|--version|-v|version|list|ls|outdated|audit|info|view|search|doctor)$/.test(sub) || verb === 'pytest' || verb === 'vitest' || verb === 'jest' || verb === 'tsc' || verb === 'eslint') return;
      // Adding or removing a dependency changes the manifest and lock files.
      if (/^(npm|pnpm|yarn|bun)$/.test(verb) && /^(install|i|add|remove|rm|uninstall|un|update|up|upgrade)$/.test(sub)) {
        for (const f of ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock']) {
          if (existsSync(join(here, f))) out.paths.push(join(here, f));
        }
        if (plain.length > 1 || sub !== 'install') out.opaque.push(`${segment.slice(0, 100)} (installed packages stay)`);
        return;
      }
    }
    out.opaque.push(segment.slice(0, 120));
  }
}

/** Before run_command: keep copies of what the command will change, and note what can't be known. */
export function recordCommand(command: string, cwd: string, split: (c: string) => string[]): void {
  if (!journalActive()) return;
  const t = commandTargets(command, cwd, split);
  for (const p of t.paths) recordBeforeChange(p);
  for (const repo of t.commits) recordGitHead(repo);
  for (const o of t.opaque) noteUndoable(`ran \`${o}\``);
}
