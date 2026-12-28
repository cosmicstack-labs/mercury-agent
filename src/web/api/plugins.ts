/**
 * Plugin API for the dashboard and for `mercury plugins …` / attached
 * terminals (which forward here so only the runtime owner runs plugins).
 *
 * Reading (list, info, health) is open to any authenticated session.
 * Anything that installs or changes plugins runs new code on this machine,
 * so it is accepted from this machine only (like /api/restart), never from
 * a LAN or Cloud-relayed session.
 */
import { Hono, type Context } from 'hono';
import { isThisComputer, principalKey, principalOf } from '../middleware.js';
import { requireOwner } from '../owner-gate.js';
import { getPluginManager } from '../../plugins/manager.js';
import { parseSource } from '../../plugins/installer.js';
import { PLUGIN_ID_RE } from '../../plugins/types.js';
import { localService } from '../../plugins/service.js';
import { qrSvg } from '../../plugins/qr-svg.js';
import { listRenderers, readRendererAsset, rendererHeaders } from '../../plugins/renderers.js';
import { allowedOrigins } from '../cors.js';
import { loadConfig } from '../../utils/config.js';

const plugins = new Hono();

function svc() {
  return localService(getPluginManager());
}

/**
 * Plugins run code on this computer: changing them from another device waits
 * for the owner's approval (on this computer it just happens).
 */
function localOnly(c: Context): Response | null {
  if (isThisComputer(c)) return null;
  const path = new URL(c.req.url).pathname;
  return requireOwner(c, { id: `plugins:${c.req.method}:${path}`, title: approvalTitle(c.req.method, path) });
}

/** What the owner is asked to allow, in words: "Turn off the plugin weather". */
function approvalTitle(method: string, path: string): string {
  const [, id, action] = path.replace(/^\/api\/plugins\/?/, '').match(/^([^/]+)?(?:\/(.+))?$/) ?? [];
  const plugin = id ? `the plugin ${decodeURIComponent(id)}` : 'plugins';
  if (method === 'DELETE' && id && !action) return `Remove ${plugin}`;
  const verbs: Record<string, string> = { enable: 'Turn on', disable: 'Turn off', update: 'Update', rollback: 'Roll back', pair: 'Link', unlink: 'Unlink', test: 'Send a test message from', channel: 'See the link status of' };
  if (id && action && verbs[action]) return `${verbs[action]} ${plugin}`;
  if (id === 'update' && !action) return 'Update all plugins';
  if (id === 'reconcile' && !action) return 'Check the installed plugins';
  return `Change plugins (${method} ${path.replace('/api/plugins', '') || '/'})`;
}

function fail(c: Context, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const status = /not installed|No plugin called|no setting/i.test(message) ? 404 : 400;
  return c.json({ error: message }, status);
}

/**
 * Fenced-block renderers a plugin contributes (Plugin API 1.3).
 *
 * The listing is for the authenticated dashboard; the asset itself is public and
 * cookieless, because it is loaded by `<iframe sandbox="allow-scripts">` — an opaque
 * origin, which never carries the session cookie. It ships behind a CSP that allows
 * nothing but its own inline script and styles, so a renderer cannot call out.
 */
plugins.get('/api/ui/renderers', (c) => {
  const renderers = listRenderers();
  return c.json({ renderers });
});

/**
 * Who may frame a renderer: this dashboard (`'self'`), the desktop shells, and whatever the
 * owner configured for CORS. Read per request, like the CORS middleware does, so a config
 * change does not need a restart to take effect on the next frame.
 */
function frameAncestors(): string[] {
  try {
    const extra = loadConfig().web?.corsOrigins;
    return [...allowedOrigins(Array.isArray(extra) ? extra.filter((o): o is string => typeof o === 'string') : [])];
  } catch {
    return [...allowedOrigins([])];
  }
}

plugins.get('/api/ui/renderers/:id/:language', (c) => {
  const asset = readRendererAsset(c.req.param('id'), c.req.param('language'));
  if (!asset) return c.json({ error: 'No such renderer' }, 404);
  return new Response(asset.html, { headers: rendererHeaders(frameAncestors()) });
});

plugins.get('/api/plugins', async (c) => {
  try {
    return c.json(await svc().list(c.req.query('refresh') === '1'));
  } catch (err) {
    return fail(c, err);
  }
});

plugins.get('/api/plugins/health', (c) => c.json(getPluginManager().health()));

plugins.get('/api/plugins/:id', async (c) => {
  try {
    return c.json({ plugin: await svc().info(c.req.param('id')) });
  } catch (err) {
    return fail(c, err);
  }
});

/** A plain catalog id ("weather"), never a folder, file, URL or GitHub repo. */
function isCatalogId(source: string): boolean {
  if (!PLUGIN_ID_RE.test(source)) return false;
  try {
    const parsed = parseSource(source);
    return 'kind' in parsed && parsed.kind === 'id';
  } catch {
    return false;
  }
}

plugins.post('/api/plugins/install', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { source?: unknown; enable?: unknown; force?: unknown };
  if (typeof body.source !== 'string' || !body.source.trim() || body.source.length > 500) {
    return c.json({ error: 'source must be a plugin id, path, https URL or github:owner/repo' }, 400);
  }
  const source = body.source.trim();
  // Mercury Cloud installs from the catalog only, by id (checksum-pinned), and still asks the owner.
  const fromCloud = principalOf(c)?.kind === 'cloud';
  if (fromCloud && !isCatalogId(source)) {
    return c.json({ error: 'Mercury Cloud installs plugins from the catalog only, by id. Install others on this computer.', notAllowed: true }, 403);
  }
  // The owner approves this plugin, not "a plugin": the approval names it and works for it alone.
  const wait = requireOwner(c, { id: `plugins:install:${source}`, title: `Install the plugin ${source}`, detail: isCatalogId(source) ? 'From the Mercury plugin catalog.' : `From ${source}` });
  if (wait) return wait;
  try {
    return c.json(await svc().install(source, { enable: body.enable !== false, force: !fromCloud && body.force === true }));
  } catch (err) {
    return fail(c, err);
  }
});

plugins.post('/api/plugins/update', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  try {
    return c.json({ changed: await svc().update() });
  } catch (err) {
    return fail(c, err);
  }
});

plugins.post('/api/plugins/reconcile', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  await getPluginManager().reconcile();
  return c.json({ ok: true });
});

for (const action of ['enable', 'disable', 'update', 'rollback'] as const) {
  plugins.post(`/api/plugins/:id/${action}`, async (c) => {
    const denied = localOnly(c);
    if (denied) return denied;
    const id = c.req.param('id');
    try {
      const s = svc();
      if (action === 'enable') await s.enable(id);
      else if (action === 'disable') await s.disable(id);
      else if (action === 'rollback') return c.json(await s.rollback(id));
      else return c.json({ changed: await s.update(id) });
      return c.json({ ok: true, plugin: await s.info(id) });
    } catch (err) {
      return fail(c, err);
    }
  });
}

// Settings (a voice choice, a key, a preference) change without an approval step: a paired device
// is trusted like the owner. Installing, turning on or off, updating and removing still ask.
plugins.post('/api/plugins/:id/settings', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { key?: unknown; value?: unknown };
  if (typeof body.key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(body.key)) return c.json({ error: 'key is required' }, 400);
  try {
    // Keys never pass through Mercury Cloud: they're set on this computer.
    if (principalOf(c)?.kind === 'cloud') {
      const field = (await svc().info(c.req.param('id')))?.settings?.find((s) => s.key === body.key);
      if (field?.type === 'secret') return c.json({ error: 'Set keys for plugins on this computer; Mercury Cloud doesn\'t take them.', notAllowed: true }, 403);
    }
    await svc().setSetting(c.req.param('id'), body.key, body.value, { restartInBackground: true });
    return c.json({ ok: true });
  } catch (err) {
    return fail(c, err);
  }
});

// Plugin API 1.1 channels. The status includes a live QR code, and linking
// gives an account to Mercury, so all of these are loopback-only, or wait for
// the owner's approval elsewhere.
//
// A pairing the owner approved from another device (Mercury Cloud, a phone)
// lets that device watch the channel's status, QR included, for a few minutes:
// the code changes every ~20 s, and asking the owner at each look would make
// pairing from there impossible.
const PAIRING_WATCH_MS = 3 * 60_000;
const pairingWatchers = new Map<string, number>();
const watchKey = (c: Context, id: string) => `${principalKey(principalOf(c)) ?? 'unknown'}:${id}`;

function maySeeChannel(c: Context, id: string): boolean {
  const until = pairingWatchers.get(watchKey(c, id));
  return !!until && until > Date.now();
}

plugins.get('/api/plugins/:id/channel', (c) => {
  if (!maySeeChannel(c, c.req.param('id'))) {
    const denied = localOnly(c);
    if (denied) return denied;
  }
  const status = getPluginManager().channelStatus(c.req.param('id'));
  // qr for the terminal (`mercury plugins pair`), qrImage for the dashboard.
  const qrImage = status?.qr ? `data:image/svg+xml;base64,${Buffer.from(qrSvg(status.qr)).toString('base64')}` : undefined;
  return c.json({ status: status ? { ...status, qrImage } : null });
});

plugins.post('/api/plugins/:id/pair', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  const body = (await c.req.json().catch(() => ({}))) as { method?: unknown; phone?: unknown };
  const method = body.method === 'code' ? 'code' : 'qr';
  const phone = typeof body.phone === 'string' && /^\+?[\d\s-]{6,20}$/.test(body.phone) ? body.phone : undefined;
  if (!isThisComputer(c)) pairingWatchers.set(watchKey(c, c.req.param('id')), Date.now() + PAIRING_WATCH_MS);
  try {
    return c.json({ status: await svc().pair(c.req.param('id'), { method, phone }) });
  } catch (err) {
    return fail(c, err);
  }
});

plugins.post('/api/plugins/:id/test', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  try {
    return c.json({ message: await svc().testChannel(c.req.param('id')) });
  } catch (err) {
    return fail(c, err);
  }
});

plugins.post('/api/plugins/:id/unlink', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  try {
    await svc().unlink(c.req.param('id'));
    return c.json({ ok: true });
  } catch (err) {
    return fail(c, err);
  }
});

plugins.delete('/api/plugins/:id', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  try {
    await svc().uninstall(c.req.param('id'), c.req.query('purge') === '1');
    return c.json({ ok: true });
  } catch (err) {
    return fail(c, err);
  }
});

export default plugins;
