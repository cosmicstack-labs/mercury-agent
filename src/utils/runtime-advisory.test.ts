import { describe, expect, it } from 'vitest';
import { compareVersions, runtimeSecurityWarning } from './runtime-advisory.js';

describe('runtime security advisory (#227)', () => {
  it('flags a Node runtime below the patched release', () => {
    const warning = runtimeSecurityWarning({ node: '22.23.2' });
    expect(warning).toContain('22.23.2');
    expect(warning).toContain('22.23.4');
    expect(warning).toContain('CVE-2026-111497');
  });

  it('accepts a patched Node runtime', () => {
    expect(runtimeSecurityWarning({ node: '22.23.4' })).toBeNull();
    expect(runtimeSecurityWarning({ node: '22.24.0' })).toBeNull();
    expect(runtimeSecurityWarning({ node: '24.22.1' })).toBeNull();
    expect(runtimeSecurityWarning({ node: '26.12.1' })).toBeNull();
  });

  it('compares numerically, not lexically', () => {
    // 22.9.0 < 22.23.4 even though "9" > "23" as strings.
    expect(runtimeSecurityWarning({ node: '22.9.0' })).not.toBeNull();
    expect(compareVersions('22.9.0', '22.23.4')).toBeLessThan(0);
  });

  it('judges Bun when the process is a Bun build, and uses Bun thresholds', () => {
    // A standalone build runs on Bun: its bundled Node version says nothing about the decoder.
    const warning = runtimeSecurityWarning({ node: '22.23.4', bun: '1.4.3' });
    expect(warning).toContain('bun 1.4.3');
    expect(warning).toContain('1.4.4');
  });

  it('accepts a patched Bun', () => {
    expect(runtimeSecurityWarning({ node: '20.0.0', bun: '1.4.4' })).toBeNull();
  });

  it('stays quiet when the version is unknown', () => {
    expect(runtimeSecurityWarning({})).toBeNull();
    expect(runtimeSecurityWarning({ node: '' })).toBeNull();
  });
});
