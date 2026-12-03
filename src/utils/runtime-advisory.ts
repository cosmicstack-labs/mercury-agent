/**
 * Runtime-version advisories (#227).
 *
 * The October 2026 Node.js security release fixed CVE-2026-111497 (CVSS 9.2): a flaw in the
 * Brotli decoder that Node.js *and* Bun bundle. Mercury decompresses what it fetches, so an older
 * runtime is a real exposure rather than a nag — `mercury doctor` should say so plainly.
 */

/**
 * The first fixed release on each supported Node.js line. Each line is judged
 * against its own fix: 24.10.0 is newer than 22.23.4 but still unpatched. A
 * line not listed here (20 and older, 23, 25) is end-of-life and gets no fix.
 */
const NODE_FIXED_BY_LINE: Record<number, string> = { 22: '22.23.4', 24: '24.22.1', 26: '26.12.1' };
const NEWEST_FIXED_LINE = 26;
const BUN_FIXED = '1.4.4';

/** Numeric, dot-separated comparison; non-numeric segments count as 0. */
export function compareVersions(a: string, b: string): number {
  const left = String(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const right = String(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

/**
 * One line naming the runtime and the version that fixes it, or `null` when the runtime is fine.
 *
 * Bun wins when it is reported: a standalone build runs on Bun, and its bundled Node version says
 * nothing about the decoder actually in use.
 */
export function runtimeSecurityWarning(versions?: { node?: string; bun?: string }): string | null {
  const reported = versions ?? {
    node: process.versions.node,
    bun: (process.versions as { bun?: string }).bun,
  };
  const kind: 'node' | 'bun' = reported.bun ? 'bun' : 'node';
  const current = (kind === 'bun' ? reported.bun : reported.node) ?? '';
  if (!current) return null;
  const fix = 'fixes CVE-2026-111497 (CVSS 9.2, Brotli decoder). Upgrade the runtime, then run `mercury restart`.';
  if (kind === 'bun') return compareVersions(current, BUN_FIXED) >= 0 ? null : `bun ${current} is older than ${BUN_FIXED}, which ${fix}`;
  const major = Number.parseInt(current, 10);
  if (!Number.isFinite(major) || major > NEWEST_FIXED_LINE) return null; // a later line shipped with the fix
  const minimum = NODE_FIXED_BY_LINE[major];
  if (!minimum) {
    const fixed = Object.values(NODE_FIXED_BY_LINE).join(', ');
    return `node ${current} is on a Node.js line that gets no fix for CVE-2026-111497 (CVSS 9.2, Brotli decoder). Install Node.js ${fixed} or newer, then run \`mercury restart\`.`;
  }
  return compareVersions(current, minimum) >= 0 ? null : `node ${current} is older than ${minimum}, which ${fix}`;
}
