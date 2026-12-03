#!/usr/bin/env node
const { execSync } = require('child_process');
const { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync, readdirSync, statSync } = require('fs');
const { join, resolve } = require('path');
const { tmpdir } = require('os');

const ROOT = resolve(__dirname, '..');
const TMP = join(tmpdir(), `mercury-pv-${process.pid}`);

let failed = false;

function check(label, fn) {
  try {
    fn();
    console.log(`  \u2713 ${label}`);
  } catch (err) {
    console.log(`  \u2717 ${label}: ${err.message}`);
    failed = true;
  }
}

console.log('\u263F Mercury Agent \u2014 Pack & Verify\n');
console.log('1/5 Building...');
execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

console.log('\n2/5 Packing tarball...');
if (existsSync(TMP)) rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const tarball = execSync('npm pack', { cwd: ROOT, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }).trim().split('\n').pop();
const tarballPath = join(ROOT, tarball);
console.log(`  Tarball: ${tarball}`);

console.log('\n3/5 Installing from tarball...');
const installDir = join(TMP, 'install');
mkdirSync(installDir, { recursive: true });
writeFileSync(join(installDir, 'package.json'), '{}');
execSync(`npm install "${tarballPath}" --omit=dev --no-save`, { cwd: installDir, stdio: 'pipe' });

const modDir = join(installDir, 'node_modules', '@cosmicstack', 'mercury-agent');

console.log('\n4/5 Verifying package integrity...');

check('package.json exists', () => {
  if (!existsSync(join(modDir, 'package.json'))) throw new Error('missing package.json');
});

check('dist/index.js exists', () => {
  if (!existsSync(join(modDir, 'dist', 'index.js'))) throw new Error('missing dist/index.js');
});

check('shebang present', () => {
  const head = readFileSync(join(modDir, 'dist', 'index.js'), 'utf-8').split('\n')[0];
  if (!head.includes('node')) throw new Error('no #!/usr/bin/env node shebang');
});

check('dist/index.js is the Node version launcher, dist/mercury.js the bundle', () => {
  if (!existsSync(join(modDir, 'dist', 'mercury.js'))) throw new Error('missing dist/mercury.js');
  const launcher = readFileSync(join(modDir, 'dist', 'index.js'), 'utf-8');
  // The check must run before any dependency loads: no static imports
  // other than node builtins, and the gate before the bundle import.
  const staticImports = [...launcher.matchAll(/^import .* from ["']([^"']+)["'];?$/gm)].map((m) => m[1]);
  const foreign = staticImports.filter((s) => !s.startsWith('node:'));
  if (foreign.length) throw new Error(`launcher has static imports that load before the version check: ${foreign.join(', ')}`);
  const gate = launcher.indexOf('Mercury needs Node.js 22 or newer');
  const load = launcher.indexOf('./mercury.js');
  if (gate < 0 || load < 0 || gate > load) throw new Error('launcher must check the Node version before loading ./mercury.js');
});

check('no dangling script references', () => {
  const pkg = JSON.parse(readFileSync(join(modDir, 'package.json'), 'utf-8'));
  const scripts = pkg.scripts || {};
  const devOnlyScripts = ['build', 'build:ui', 'build:bin', 'build:bin:all', 'build:bin:force', 'build:bin:all:force', 'dev', 'lint', 'typecheck', 'test', 'test:watch', 'prepublishOnly', 'eval', 'lint:eslint', 'lint:ratchet', 'vendor:ink', 'vendor:ink:check', 'skills:bundle', 'skills:bundle:check'];
  for (const [key, val] of Object.entries(scripts)) {
    if (devOnlyScripts.includes(key)) continue;
    if (val.includes('bash ')) {
      throw new Error(`script "${key}" references unpublished path: ${val}`);
    }
    // A `scripts/<file>` reference is fine only when that file ships in the
    // tarball (e.g. the postinstall ink-patch fallback).
    for (const m of val.matchAll(/scripts\/[\w.-]+/g)) {
      if (!existsSync(join(modDir, m[0]))) {
        throw new Error(`script "${key}" references unpublished path ${m[0]}: ${val}`);
      }
    }
  }
});

check('patched ink is bundled into dist (ADR-017, no postinstall)', () => {
  const bundle = readFileSync(join(modDir, 'dist', 'mercury.js'), 'utf-8');
  if (/(?:from|import\()\s*["']ink["']/.test(bundle)) throw new Error('dist/mercury.js imports "ink" at runtime — the vendored build is not bundled');
  // Same markers as scripts/post-build.cjs (ink 8 patch set, ADR-019).
  for (const marker of ['__mercuryFrameGate', '__mercuryCursorAnchor', 'maxLiveRows', 'setCommitTick']) {
    if (!bundle.includes(marker)) throw new Error(`vendored ink marker missing from dist/mercury.js: ${marker}`);
  }
  if (!/vendored:\s*(?:true|!0)\b/.test(bundle)) throw new Error('vendored ink marker missing from dist/mercury.js: vendored: true');
  const pkg = JSON.parse(readFileSync(join(modDir, 'package.json'), 'utf-8'));
  if (pkg.scripts && pkg.scripts.postinstall) throw new Error(`postinstall must not be needed any more (got: ${pkg.scripts.postinstall})`);
});

check('better-sqlite3 is optional', () => {
  const pkg = JSON.parse(readFileSync(join(modDir, 'package.json'), 'utf-8'));
  if (pkg.dependencies && pkg.dependencies['better-sqlite3']) {
    throw new Error('better-sqlite3 is in dependencies, not optionalDependencies');
  }
  if (!pkg.optionalDependencies || !pkg.optionalDependencies['better-sqlite3']) {
    throw new Error('better-sqlite3 missing from optionalDependencies');
  }
});

check('bundle is self-contained: no runtime dependencies, starts with nothing else installed', () => {
  const pkg = JSON.parse(readFileSync(join(modDir, 'package.json'), 'utf-8'));
  const deps = Object.keys(pkg.dependencies || {});
  if (deps.length) throw new Error(`dependencies must stay empty (everything is bundled into dist/mercury.js): ${deps.join(', ')}`);
  const out = execSync(`node "${join(modDir, 'dist', 'index.js')}" --version`, { encoding: 'utf-8', env: { ...process.env, MERCURY_HOME: join(TMP, 'home') } }).trim();
  if (out !== pkg.version) throw new Error(`mercury --version printed "${out}", expected ${pkg.version}`);
  execSync(`node "${join(modDir, 'dist', 'index.js')}" --help`, { stdio: 'pipe', env: { ...process.env, MERCURY_HOME: join(TMP, 'home') } });
});

check('no source maps for the bundle are published', () => {
  for (const f of ['index.js.map', 'mercury.js.map']) {
    if (existsSync(join(modDir, 'dist', f))) throw new Error(`dist/${f} is in the tarball`);
  }
});

check('install stays small (under 40 MB)', () => {
  const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((n, e) => {
    const p = join(dir, e.name);
    return n + (e.isDirectory() ? size(p) : e.isFile() ? statSync(p).size : 0);
  }, 0);
  const mb = size(join(installDir, 'node_modules')) / 1048576;
  if (mb > 40) throw new Error(`node_modules is ${mb.toFixed(1)} MB after install`);
  console.log(`    installed size: ${mb.toFixed(1)} MB`);
});

check('engines requires >=22', () => {
  const pkg = JSON.parse(readFileSync(join(modDir, 'package.json'), 'utf-8'));
  // ink 8 (the vendored TUI renderer) requires Node 22.
  if (!pkg.engines || !pkg.engines.node || !pkg.engines.node.includes('22')) {
    throw new Error('engines.node should require >=22.0.0');
  }
});

console.log('\n5/5 Cleaning up...');
try { rmSync(TMP, { recursive: true, force: true }); } catch {}
try { rmSync(tarballPath, { force: true }); } catch {}

if (failed) {
  console.log('\n\u2717 Verification FAILED \u2014 do not publish!\n');
  process.exit(1);
} else {
  console.log('\n\u2713 All checks passed \u2014 safe to publish.\n');
}