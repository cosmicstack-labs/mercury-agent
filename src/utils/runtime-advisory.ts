/**
 * Runtime-version advisories (#227).
 *
 * The October 2026 Node.js security release fixed CVE-2026-111497 (CVSS 9.2): a flaw in the
 * Brotli decoder that Node.js *and* Bun bundle. Mercury decompresses what it fetches, so an older
 * runtime is a real exposure rather than a nag — `mercury doctor` should say so plainly.
 */

const SECURE_RUNTIME_MIN: Record<'node' | 'bun', string> = {
  node: '22.23.4',
  bun: '1.4.4',
};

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
  const minimum = SECURE_RUNTIME_MIN[kind];
  if (!current || compareVersions(current, minimum) >= 0) return null;
  return `${kind} ${current} is older than ${minimum}, which fixes CVE-2026-111497 (CVSS 9.2, Brotli decoder). Upgrade the runtime, then run \`mercury restart\`.`;
}
