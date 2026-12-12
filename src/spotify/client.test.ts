import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The client persists refreshed tokens through saveConfig; keep the test off the
// real ~/.mercury by replacing the config module's writes.
const saved: Array<Record<string, unknown>> = [];
vi.mock('../utils/config.js', () => ({
  saveConfig: (config: unknown) => { saved.push(config as Record<string, unknown>); },
  getMercuryHome: () => '/tmp/mercury-spotify-test',
}));

const { SpotifyClient } = await import('./client.js');
type SpotifyClientType = InstanceType<typeof SpotifyClient>;

const API = 'https://api.spotify.com/v1';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function client(overrides: { accessToken?: string; refreshToken?: string; expiresAt?: string } = {}): {
  client: SpotifyClientType;
  config: { spotify: Record<string, unknown> };
} {
  const config = {
    spotify: {
      enabled: true,
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'http://127.0.0.1:8888/callback',
      accessToken: overrides.accessToken ?? 'stale-access',
      refreshToken: overrides.refreshToken ?? 'refresh-1',
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 3_600_000).toISOString(),
      scopes: [],
      deviceId: '',
      accountName: '',
      accountId: '',
      product: '',
    },
  };
  return {
    client: new SpotifyClient(config as unknown as ConstructorParameters<typeof SpotifyClient>[0]),
    config,
  };
}

beforeEach(() => {
  saved.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SpotifyClient token recovery', () => {
  it('refreshes and replays the request once when the access token is rejected', async () => {
    const { client: spotify } = client();
    const calls: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), auth: String((init.headers as Record<string, string>).Authorization) });
      if (String(url).startsWith('https://accounts.spotify.com/api/token')) {
        return json({ access_token: 'fresh-access', token_type: 'Bearer', expires_in: 3600 });
      }
      // The stale token is rejected; the refreshed one is accepted.
      return calls.filter((c) => c.url.startsWith(API)).length === 1
        ? json({ error: { status: 401, message: 'The access token expired' } }, 401)
        : json({ display_name: 'Seashore' });
    }));

    await expect(spotify.getMe()).resolves.toEqual({ display_name: 'Seashore' });

    expect(calls.filter((c) => c.url.endsWith('/me'))).toHaveLength(2);
    expect(calls.filter((c) => c.url.endsWith('/me')).map((c) => c.auth)).toEqual([
      'Bearer stale-access',
      'Bearer fresh-access',
    ]);
  });

  it('asks for a reconnect and forgets the tokens when Spotify says the grant is gone', async () => {
    const { client: spotify, config } = client();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const auth = String((init.headers as Record<string, string>).Authorization);
      if (String(url).startsWith('https://accounts.spotify.com/api/token')) {
        return json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400);
      }
      return auth === 'Bearer stale-access'
        ? json({ error: { status: 401, message: 'The access token expired' } }, 401)
        : json({ display_name: 'Seashore' });
    }));

    await expect(spotify.getMe()).rejects.toThrow(/run \/spotify auth/i);

    expect(config.spotify.refreshToken).toBe('');
    expect(config.spotify.accessToken).toBe('');
    expect(spotify.isAuthenticated()).toBe(false);
    expect(saved).toHaveLength(1);
  });

  it('keeps the tokens when the token endpoint is merely failing', async () => {
    const { client: spotify, config } = client();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).startsWith('https://accounts.spotify.com/api/token')) {
        return new Response('upstream unavailable', { status: 503 });
      }
      return json({ error: { status: 401, message: 'The access token expired' } }, 401);
    }));

    await expect(spotify.getMe()).rejects.toThrow(/503/);

    expect(config.spotify.refreshToken).toBe('refresh-1');
    expect(spotify.isAuthenticated()).toBe(true);
  });

  it('drops the tokens when Spotify rejects the freshly refreshed token too', async () => {
    const { client: spotify, config } = client();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).startsWith('https://accounts.spotify.com/api/token')) {
        return json({ access_token: 'fresh-access', token_type: 'Bearer', expires_in: 3600 });
      }
      return json({ error: { status: 401, message: 'Invalid access token' } }, 401);
    }));

    await expect(spotify.getMe()).rejects.toThrow(/run \/spotify auth/i);
    expect(config.spotify.refreshToken).toBe('');
    expect(spotify.isAuthenticated()).toBe(false);
  });
});
