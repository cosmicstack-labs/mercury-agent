import { Hono } from 'hono';
import { gwsFindings } from '../../security/check.js';
import { findGws } from '../../google/gws-binary.js';
import { activeGoogleLogin, googleLogout, googleStatus, gwsVersion, isReadOnly, startGoogleLogin, submitGoogleRedirect } from '../../google/connect.js';
import { installGoogleSkill } from '../../google/cli.js';
import { GOOGLE_PERMISSIONS_URL, accessLabel, disconnectGoogle, googleOverview } from '../../google/overview.js';

/**
 * Google Workspace (Gmail, Drive, Docs through Google's gws) for every
 * client: the HTTP side of the `/google` chat command.
 *
 *   GET  /api/google                         the connection, and a sign-in in progress
 *   POST /api/google/connect { write? }      starts a sign-in → { url }: open it and allow access
 *   POST /api/google/connect { address }     finishes it with the address the browser ended on
 *                                            (on another device that last page doesn't load)
 *   POST /api/google/disconnect              signs gws out on this computer
 *
 * gws is installed on this computer (`mercury google connect`), never by
 * these routes, and the Google app's client secret never travels through them.
 */

type LoginState =
  | { status: 'waiting'; access: 'read-only' | 'read and write'; url: string; startedAt: number }
  | { status: 'connected'; account: string | null; access: 'read-only' | 'read and write'; skill: string }
  | { status: 'failed'; error: string };

let login: LoginState | null = null;

const google = new Hono();

google.get('/api/google', async (c) => {
  const overview = await googleOverview({ findGws, googleStatus, gwsVersion, findings: gwsFindings });
  const status = overview.status;
  const waiting = login?.status === 'waiting' && activeGoogleLogin() ? login : null;
  return c.json({
    installed: !!overview.gws,
    version: overview.version,
    signedIn: !!status?.signedIn,
    account: status?.account ?? null,
    access: status?.signedIn ? accessLabel(status.scopes) : null,
    clientConfigured: !!status?.clientConfigured || !!(process.env.GOOGLE_WORKSPACE_CLI_CLIENT_ID && process.env.GOOGLE_WORKSPACE_CLI_CLIENT_SECRET),
    error: overview.error,
    login: waiting ?? (login && login.status !== 'waiting' ? login : null),
    findings: overview.findings.filter((f) => f.level !== 'ok').map((f) => ({ level: f.level, title: f.title, fix: f.fix ?? null })),
    permissionsUrl: GOOGLE_PERMISSIONS_URL,
  });
});

google.post('/api/google/connect', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { write?: unknown; address?: unknown };

  // Finishing: the address the browser ended on carries the one-time code.
  if (typeof body.address === 'string') {
    const address = body.address.trim().replace(/^[<"'(]+|[>"')]+$/g, '');
    if (!/^https?:\/\//i.test(address) || address.length > 4000) return c.json({ error: 'Paste the whole address from the browser\'s address bar, starting with http.' }, 400);
    const pending = activeGoogleLogin();
    if (!pending) return c.json({ error: 'No Google sign-in is waiting. Start again.' }, 409);
    try {
      await submitGoogleRedirect(pending, address);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  }

  const gws = findGws();
  if (!gws) return c.json({ error: 'gws (Google\'s tool for Workspace) isn\'t installed on this computer. Run `mercury google connect` there once.', needs: 'gws' }, 409);
  const configured = await googleStatus(gws.path).then((s) => s.clientConfigured).catch(() => false);
  if (!configured && !(process.env.GOOGLE_WORKSPACE_CLI_CLIENT_ID && process.env.GOOGLE_WORKSPACE_CLI_CLIENT_SECRET)) {
    return c.json({ error: 'Your Google app isn\'t set up yet, and its secret shouldn\'t travel over the network. On this computer, run `mercury google connect` once (it asks for the client file from Google Cloud), or save that file as ~/.config/gws/client_secret.json.', needs: 'client' }, 409);
  }
  const write = body.write === true;
  const access = write ? 'read and write' as const : 'read-only' as const;
  try {
    const pending = await startGoogleLogin({ gwsPath: gws.path, write });
    const state: LoginState = { status: 'waiting', access, url: pending.url, startedAt: Date.now() };
    login = state;
    pending.done.then(async (result) => {
      if (login !== state) return;
      let skill: string;
      try {
        skill = (await installGoogleSkill()) === 'installed' ? 'Installed Mercury\'s google-workspace skill.' : 'Mercury\'s google-workspace skill is already installed.';
      } catch (err) {
        skill = `Couldn't install Mercury's skill: ${err instanceof Error ? err.message : String(err)}`;
      }
      login = { status: 'connected', account: result.account, access: result.scopes.length > 0 && !isReadOnly(result.scopes) ? 'read and write' : access, skill };
    }, (err: Error) => {
      if (login === state) login = { status: 'failed', error: err.message };
    }).catch(() => undefined);
    return c.json({ url: pending.url, access });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

google.post('/api/google/disconnect', async (c) => {
  const result = await disconnectGoogle({ findGws, googleLogout });
  login = null;
  if (result.kind === 'not-installed') return c.json({ ok: true, removed: 0, note: 'gws isn\'t installed, so there was nothing to disconnect.' });
  if (result.kind === 'failed') return c.json({ error: result.error }, 502);
  return c.json({ ok: true, removed: result.removed, permissionsUrl: GOOGLE_PERMISSIONS_URL });
});

export default google;
