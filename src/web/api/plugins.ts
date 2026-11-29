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
import { isThisComputer } from '../middleware.js';
import { requireOwner } from '../owner-gate.js';
import { getPluginManager } from '../../plugins/manager.js';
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
  return requireOwner(c, { id: `plugins:${c.req.method}:${path}`, title: `Change plugins (${c.req.method} ${path.replace('/api/plugins', '') || '/'})` });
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

plugins.post('/api/plugins/install', async (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
  const body = (await c.req.json().catch(() => ({}))) as { source?: unknown; enable?: unknown; force?: unknown };
  if (typeof body.source !== 'string' || !body.source.trim() || body.source.length > 500) {
    return c.json({ error: 'source must be a plugin id, path, https URL or github:owner/repo' }, 400);
  }
  try {
    return c.json(await svc().install(body.source.trim(), { enable: body.enable !== false, force: body.force === true }));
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
    await svc().setSetting(c.req.param('id'), body.key, body.value, { restartInBackground: true });
    return c.json({ ok: true });
  } catch (err) {
    return fail(c, err);
  }
});

// Plugin API 1.1 channels. The status includes a live QR code, and linking
// gives an account to Mercury, so all of these are loopback-only.
plugins.get('/api/plugins/:id/channel', (c) => {
  const denied = localOnly(c);
  if (denied) return denied;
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
