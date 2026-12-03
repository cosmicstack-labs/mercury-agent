/**
 * Reads one shell segment the way the shell will, so the blocklist matches
 * what actually runs rather than how it was spelled (finding #2).
 *
 * `blocklistView(segment, split)` returns:
 * - `forms`: normalized spellings to match against the blocked patterns —
 *   quotes and escapes removed, the program reduced to its basename, `$HOME`
 *   read as `~`, paths collapsed (`//`, `/.`, trailing `/`), rm/kill/find in
 *   one canonical form — plus the same for every command inside a wrapper
 *   (`sudo`, `env`, `nice`, `xargs`, `bash -c`, `eval`, …), read recursively.
 * - `opaque`: why the command cannot be read before it runs (a variable as
 *   the program, `eval "$X"`, `sh -c "$X"`, a shell reading its input, a
 *   recursive delete whose target comes from a variable or substitution),
 *   or null. The caller must never auto-approve an opaque command.
 */
import { basename, posix } from 'node:path';

export interface BlocklistView {
  forms: string[];
  opaque: string | null;
}

/** splitShellSegments, injected to avoid a cycle with ../permissions.ts. */
export type Splitter = (command: string) => string[];

export interface BlocklistWord {
  /** The word after quote removal, with `$HOME` / `${HOME}` read as `~`. */
  text: string;
  /** Contains a variable or substitution the shell expands at run time. */
  expands: boolean;
}

const MAX_DEPTH = 6;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'ash']);
/** Wrappers that run their remaining words as a command after their own options. */
const WRAPPER_VALUE_FLAGS: Readonly<Record<string, ReadonlySet<string>>> = {
  sudo: new Set(['-u', '-g', '-C', '-p', '-U', '-h', '-r', '-t', '-D', '-R']),
  doas: new Set(['-u', '-C']),
  env: new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string']),
  nice: new Set(['-n', '--adjustment']),
  exec: new Set(['-a']),
  xargs: new Set(['-n', '-I', '-i', '-L', '-l', '-P', '-d', '-E', '-e', '-s', '-a',
    '--max-args', '--max-procs', '--delimiter', '--arg-file', '--replace']),
  stdbuf: new Set(['-i', '-o', '-e']),
  nohup: new Set(),
  time: new Set(),
  builtin: new Set(),
  caffeinate: new Set(['-t', '-w']),
  unbuffer: new Set(),
  setsid: new Set(),
  watch: new Set(['-n', '--interval', '-g', '-q']),
  ionice: new Set(['-c', '--class', '-n', '--classdata', '-p', '--pid', '-P', '-u']),
  unshare: new Set(['-S', '--setuid', '-G', '--setgid', '-R', '--root', '-w', '--wd']),
  setpriv: new Set(['--reuid', '--regid', '--ruid', '--euid', '--rgid', '--egid', '--groups', '--inh-caps', '--bounding-set', '--securebits', '--selinux-label', '--apparmor-profile']),
  arch: new Set(['-arch', '-e', '-d']),
};
/** Wrappers whose own positional words (priority, CPU mask, new root, lock file, log file) come before the command. */
const WRAPPER_POSITIONALS: Readonly<Record<string, number>> = { chrt: 1, taskset: 1, chroot: 1, flock: 1, script: 1 };
/** Words that begin a compound command; the command itself follows. */
const SHELL_KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{']);
const KILL_SIGNAL_VALUE = /^(9|KILL|SIGKILL)$/i;
const PRIVATE_HOME = '/__home__';

/**
 * Replaces each command substitution (`$(…)`, `` `…` ``) outside single
 * quotes with `$__SUBST`, so a word built from one reads as expanding.
 * (The commands inside are still checked: the splitter lifts them out as
 * segments of their own.)
 */
export function markSubstitutions(command: string): string {
  let out = '';
  let single = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === "'" && !single) { single = true; out += ch; continue; }
    if (single) { if (ch === "'") single = false; out += ch; continue; }
    if (ch === '\\' && i + 1 < command.length) { out += ch + command[i + 1]; i++; continue; }
    if (ch === '$' && command[i + 1] === '(') {
      let depth = 1;
      i += 2;
      while (i < command.length && depth > 0) {
        if (command[i] === '(') depth++;
        else if (command[i] === ')') depth--;
        if (depth > 0) i++;
      }
      out += '$__SUBST';
      continue;
    }
    if (ch === '`') {
      const end = command.indexOf('`', i + 1);
      i = end === -1 ? command.length : end;
      out += '$__SUBST';
      continue;
    }
    out += ch;
  }
  return out;
}

/** Words of one segment: quotes and escapes resolved, redirections dropped. */
export function blocklistWords(segment: string): BlocklistWord[] {
  const words: BlocklistWord[] = [];
  let text = '';
  let expands = false;
  let started = false;
  let dropNext = false;
  let i = 0;

  const push = (): void => {
    if (started) {
      const isRedirect = /^\d*[<>]/.test(text);
      if (!dropNext && !isRedirect) words.push({ text, expands });
      // A bare operator (`<`, `2>`, `>>`) owns the next word: its file.
      dropNext = !dropNext && /^\d*[<>]+&?$/.test(text);
    }
    text = '';
    expands = false;
    started = false;
  };
  const readDollar = (): void => {
    const home = /^\$(?:HOME\b|\{HOME\})/.exec(segment.slice(i));
    if (home) { text += '~'; i += home[0].length; return; }
    expands = true;
    text += '$';
    i++;
  };
  const readDoubleQuoted = (): void => {
    i++;
    while (i < segment.length && segment[i] !== '"') {
      const c = segment[i];
      if (c === '\\' && '"\\$`'.includes(segment[i + 1] ?? '')) { text += segment[i + 1]; i += 2; continue; }
      if (c === '$') { readDollar(); continue; }
      if (c === '`') expands = true;
      text += c;
      i++;
    }
    i++;
  };

  while (i < segment.length) {
    const ch = segment[i];
    if (ch === ' ' || ch === '\t') { push(); i++; continue; }
    started = true;
    if (ch === '\\' && i + 1 < segment.length) { text += segment[i + 1]; i += 2; continue; }
    if (ch === "'") {
      const end = segment.indexOf("'", i + 1);
      const stop = end === -1 ? segment.length : end;
      text += segment.slice(i + 1, stop);
      i = stop + 1;
      continue;
    }
    if (ch === '"') { readDoubleQuoted(); continue; }
    if (ch === '$') { readDollar(); continue; }
    if (ch === '<' || ch === '>') {
      // A redirect ends the word before it, even with no space: `sudo>/dev/null ls` runs `sudo ls`.
      if (!/^\d+$/.test(text)) push(); // `2>` keeps its file-descriptor number
      started = true;
      while (i < segment.length && '<>&'.includes(segment[i])) text += segment[i++];
      if (text.endsWith('&')) while (/[\d-]/.test(segment[i] ?? '')) text += segment[i++];
      push();
      continue;
    }
    if (ch === '`') expands = true;
    text += ch;
    i++;
  }
  push();
  return words;
}

/**
 * Absolute and home paths as the filesystem resolves them: `//x/./` → `/x`,
 * `/usr/..` → `/`, `~/.` → `~`, `~/..` → `/` (above home is absolute
 * territory), `~user` → `/~user` (another home is an absolute path). Other
 * words are left alone.
 */
export function normalizePath(path: string): string {
  if (path.startsWith('/')) return posix.normalize(path).replace(/(.)\/$/, '$1');
  if (path === '~' || path.startsWith('~/')) {
    const resolved = posix.normalize(PRIVATE_HOME + path.slice(1)).replace(/(.)\/$/, '$1');
    if (resolved === PRIVATE_HOME) return '~';
    if (resolved.startsWith(`${PRIVATE_HOME}/`)) return `~${resolved.slice(PRIVATE_HOME.length)}`;
    return resolved;
  }
  if (/^~[A-Za-z_]/.test(path)) return `/${path}`;
  return path;
}

/** Drops leading options (and the values of options that take one) and env-style assignments. */
function commandAfterOptions(args: BlocklistWord[], valueFlags: ReadonlySet<string>): BlocklistWord[] {
  let i = 0;
  while (i < args.length) {
    const t = args[i].text;
    if (t === '--') { i++; break; }
    if (ASSIGNMENT.test(t)) { i++; continue; }
    if (!t.startsWith('-') || t === '-') break;
    i += valueFlags.has(t) ? 2 : 1;
  }
  return args.slice(i);
}

function rmView(args: BlocklistWord[]): BlocklistView {
  let recursive = false;
  let force = false;
  let optionsEnded = false;
  const targets: BlocklistWord[] = [];
  for (const arg of args) {
    const t = arg.text;
    if (!optionsEnded && t === '--') { optionsEnded = true; continue; }
    if (!optionsEnded && t.startsWith('--')) {
      recursive ||= t === '--recursive';
      force ||= t === '--force';
      continue;
    }
    if (!optionsEnded && /^-[a-zA-Z]+$/.test(t)) {
      recursive ||= /[rR]/.test(t);
      force ||= t.includes('f');
      continue;
    }
    targets.push(arg);
  }
  if (!recursive) return { forms: [], opaque: null };
  if (targets.length === 0) return { forms: [], opaque: 'it deletes recursively, and Mercury cannot see what' };
  if (targets.some((t) => t.expands)) return { forms: [], opaque: 'it deletes recursively, and the target comes from a variable' };
  const flags = force ? '-rf' : '-r';
  return { forms: targets.map((t) => `rm ${flags} ${normalizePath(t.text)}`), opaque: null };
}

function killForms(args: BlocklistWord[]): string[] {
  let sigkill = false;
  const pids: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i].text;
    if ((t === '-s' || t === '-n') && i + 1 < args.length) {
      sigkill ||= KILL_SIGNAL_VALUE.test(args[i + 1].text);
      i++;
    } else if (t.startsWith('-') && KILL_SIGNAL_VALUE.test(t.slice(1))) {
      sigkill = true;
    } else if (/^[+-]?\d+$/.test(t)) {
      pids.push(String(Number.parseInt(t, 10))); // `01`, `+1` → `1`
    } else if (!t.startsWith('-')) {
      pids.push(t);
    }
  }
  return sigkill ? pids.map((pid) => `kill -9 ${pid}`) : [];
}

const FIND_LEADING_OPTION = /^-(H|L|P|O\d*)$/;
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);

function findView(args: BlocklistWord[], split: Splitter, depth: number): BlocklistView {
  let i = 0;
  while (i < args.length && (FIND_LEADING_OPTION.test(args[i].text) || args[i].text === '-D')) i += args[i].text === '-D' ? 2 : 1;
  const rest = args.slice(i);
  const firstExpression = rest.findIndex((a) => /^[-(!]/.test(a.text));
  const roots = (firstExpression === -1 ? rest : rest.slice(0, firstExpression)).map((r) => normalizePath(r.text));
  const views: BlocklistView[] = [];
  if (rest.some((a) => a.text === '-delete')) views.push({ forms: roots.map((r) => `find ${r} -delete`), opaque: null });
  // `-exec cmd {} ;` runs cmd: read it like any other command.
  rest.forEach((word, index) => {
    if (!FIND_EXEC.has(word.text)) return;
    const end = rest.findIndex((w, j) => j > index && (w.text === ';' || w.text === '+'));
    const inner = rest.slice(index + 1, end === -1 ? rest.length : end).filter((w) => w.text !== '{}');
    const view = viewWords(inner, split, depth + 1);
    // The command's arguments are the found files: stand the roots in for `{}`.
    views.push(view, { forms: view.forms.flatMap((f) => roots.map((r) => `${f} ${r}`)), opaque: null });
    if (inner[0] && basename(inner[0].text) === 'rm') views.push(rmView([...inner.slice(1), ...roots.map((r) => ({ text: r, expands: false }))]));
  });
  return combine(views);
}

/** A shell's `-c` script; null when it reads commands from its input; 'file' when it runs a script file. */
function shellScript(args: BlocklistWord[]): BlocklistWord | null | 'file' {
  for (let i = 0; i < args.length; i++) {
    const t = args[i].text;
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(t)) return args[i + 1] ?? null;
    if (t === '-s') return null;
    if (!t.startsWith('-') && !t.startsWith('+')) return 'file';
  }
  return null;
}

function combine(views: BlocklistView[]): BlocklistView {
  return {
    forms: views.flatMap((v) => v.forms),
    opaque: views.find((v) => v.opaque !== null)?.opaque ?? null,
  };
}

function scriptView(script: BlocklistWord | null, what: string, split: Splitter, depth: number): BlocklistView {
  if (!script) return { forms: [], opaque: `${what} runs commands from its input` };
  if (script.expands) return { forms: [], opaque: `${what} runs a command built from a variable` };
  // The splitter lifts `"$(…)"` out as its own segment, leaving `bash -c ""`:
  // the script is whatever that substitution prints.
  if (script.text.trim() === '') return { forms: [], opaque: `${what} runs a command built from a substitution` };
  return combine(split(script.text).map((segment) => blocklistView(segment, split, depth + 1)));
}

/** `flock file cmd`, `script -q log cmd`, `chrt 10 cmd`, …, including their `-c 'script'` forms. */
function positionalWrapperView(program: string, args: BlocklistWord[], split: Splitter, depth: number): BlocklistView {
  const dashC = args.findIndex((a) => a.text === '-c' || a.text === '--command');
  if ((program === 'flock' || program === 'script') && dashC !== -1) return scriptView(args[dashC + 1] ?? null, program, split, depth);
  return viewWords(commandAfterOptions(args, new Set()).slice(WRAPPER_POSITIONALS[program]), split, depth + 1);
}

function innerView(program: string, args: BlocklistWord[], split: Splitter, depth: number): BlocklistView {
  if (program === 'rm') return rmView(args);
  if (program === 'kill') return { forms: killForms(args), opaque: null };
  if (program === 'find') return findView(args, split, depth);
  if (program in WRAPPER_POSITIONALS) return positionalWrapperView(program, args, split, depth);
  if (program === 'env') {
    const split_ = args.findIndex((a) => a.text === '-S' || a.text === '--split-string');
    if (split_ !== -1) return scriptView(args[split_ + 1] ?? null, 'env -S', split, depth);
  }
  if (program === 'parallel') {
    const separator = args.findIndex((a) => a.text.startsWith(':::'));
    const command = commandAfterOptions(separator === -1 ? args : args.slice(0, separator), new Set(['-j', '--jobs', '-S', '--sshlogin']));
    return command.length === 0 ? { forms: [], opaque: 'parallel runs commands from its input' } : viewWords(command, split, depth + 1);
  }
  if (program === 'command') {
    // `command -v x` only looks x up.
    if (args.some((a) => /^-[a-zA-Z]*[vV]/.test(a.text))) return { forms: [], opaque: null };
    return viewWords(commandAfterOptions(args, new Set()), split, depth + 1);
  }
  if (program === 'timeout') {
    return viewWords(commandAfterOptions(args, new Set(['-s', '--signal', '-k', '--kill-after'])).slice(1), split, depth + 1);
  }
  if (program === 'nice') {
    return viewWords(commandAfterOptions(args.filter((a) => !/^-\d+$/.test(a.text)), WRAPPER_VALUE_FLAGS.nice), split, depth + 1);
  }
  const valueFlags = WRAPPER_VALUE_FLAGS[program];
  if (valueFlags) return viewWords(commandAfterOptions(args, valueFlags), split, depth + 1);
  if (program === 'eval') {
    const script = args.length === 0 ? null : { text: args.map((a) => a.text).join(' '), expands: args.some((a) => a.expands) };
    return scriptView(script, 'eval', split, depth);
  }
  if (SHELLS.has(program)) {
    const script = shellScript(args);
    return script === 'file' ? { forms: [], opaque: null } : scriptView(script, program, split, depth);
  }
  return { forms: [], opaque: null };
}

function viewWords(words: BlocklistWord[], split: Splitter, depth: number): BlocklistView {
  if (depth > MAX_DEPTH) return { forms: [], opaque: 'its commands are nested too deeply to read' };
  // Leading `VAR=value` assignments only set the environment, and `if`,
  // `then`, `do`, `!`… only open a compound command: skip to the program.
  const start = words.findIndex((w) => !ASSIGNMENT.test(w.text) && !SHELL_KEYWORDS.has(w.text));
  if (start === -1) return { forms: [], opaque: null };
  const [head, ...args] = words.slice(start);
  if (head.expands) return { forms: [], opaque: 'the program to run comes from a variable' };
  const program = basename(head.text);
  const own = [program, ...args.map((a) => normalizePath(a.text))].join(' ');
  return combine([{ forms: [own], opaque: null }, innerView(program, args, split, depth)]);
}

export function blocklistView(segment: string, split: Splitter, depth = 0): BlocklistView {
  return viewWords(blocklistWords(segment), split, depth);
}
