import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  updateConfig: vi.fn(),
  redeemAgentApiKey: vi.fn(),
}));

vi.mock('../utils/config.js', () => ({ updateConfig: mocks.updateConfig, loadConfig: vi.fn(), saveConfig: vi.fn() }));
vi.mock('./pairing.js', () => ({ redeemAgentApiKey: mocks.redeemAgentApiKey, refreshToken: vi.fn() }));

import { signInWithAgentKey } from './hosted-auth.js';
import type { MercuryConfig } from '../utils/config.js';

function config(over: Partial<MercuryConfig['cloud']> = {}): MercuryConfig {
  return {
    cloud: { enabled: true, apiUrl: 'https://api.example.com', wsUrl: 'wss://api.example.com/ws', jwt: '', refreshToken: '', agentId: 'agent-1', tier: 'free', agentApiKey: 'mcapk_1', accessKey: '', ...over },
    providers: { mercuryCloud: { name: 'mercuryCloud', enabled: true, apiKey: '', baseUrl: 'https://api.example.com', model: 'mercury-mini' } },
  } as MercuryConfig;
}

const noWait = { sleep: async () => {} };

describe('signInWithAgentKey', () => {
  let saved: MercuryConfig;

  beforeEach(() => {
    vi.clearAllMocks();
    saved = config({ enabled: false, agentId: '', agentApiKey: '' });
    mocks.updateConfig.mockImplementation((mutate: (c: MercuryConfig) => void) => { mutate(saved); return saved; });
  });

  it('redeems the key, fills the running config and saves it', async () => {
    mocks.redeemAgentApiKey.mockResolvedValue({ jwt: 'jwt-1', refreshToken: 'refresh-1', agentId: 'agent-1' });
    const live = config();

    expect(await signInWithAgentKey(live, noWait)).toBe('signed-in');

    expect(mocks.redeemAgentApiKey).toHaveBeenCalledWith('https://api.example.com', 'mcapk_1');
    expect(live.cloud.jwt).toBe('jwt-1');
    expect(live.providers.mercuryCloud.apiKey).toBe('jwt-1');
    expect(saved.cloud).toMatchObject({ enabled: true, agentId: 'agent-1', agentApiKey: 'mcapk_1', jwt: 'jwt-1', refreshToken: 'refresh-1' });
  });

  it('keeps a personal access key as the model key', async () => {
    mocks.redeemAgentApiKey.mockResolvedValue({ jwt: 'jwt-1', refreshToken: 'refresh-1', agentId: 'agent-1' });
    const live = config({ accessKey: 'mck_personal' });
    await signInWithAgentKey(live, noWait);
    expect(live.providers.mercuryCloud.apiKey).toBe('mck_personal');
  });

  it.each([
    ['already has a token', { jwt: 'existing' }],
    ['Cloud is off', { enabled: false }],
    ['has no agent key', { agentApiKey: '' }],
    ['has no agent id', { agentId: '' }],
  ])('does nothing when the agent %s', async (_name, over) => {
    expect(await signInWithAgentKey(config(over), noWait)).toBe('not-needed');
    expect(mocks.redeemAgentApiKey).not.toHaveBeenCalled();
  });

  it('does not retry or save when Cloud refuses the key', async () => {
    mocks.redeemAgentApiKey.mockRejectedValue(new Error('Agent key redeem failed: 401'));
    const live = config();
    expect(await signInWithAgentKey(live, noWait)).toBe('rejected');
    expect(mocks.redeemAgentApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.updateConfig).not.toHaveBeenCalled();
    expect(live.cloud.jwt).toBe('');
  });

  it('refuses a key that belongs to another agent', async () => {
    mocks.redeemAgentApiKey.mockResolvedValue({ jwt: 'jwt-x', refreshToken: 'r', agentId: 'agent-2' });
    const live = config();
    expect(await signInWithAgentKey(live, noWait)).toBe('rejected');
    expect(live.cloud.jwt).toBe('');
    expect(mocks.updateConfig).not.toHaveBeenCalled();
  });

  it('retries when Cloud is unreachable, then signs in', async () => {
    mocks.redeemAgentApiKey
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({ jwt: 'jwt-1', refreshToken: 'refresh-1', agentId: 'agent-1' });
    expect(await signInWithAgentKey(config(), { ...noWait, retryDelaysMs: [1, 1] })).toBe('signed-in');
    expect(mocks.redeemAgentApiKey).toHaveBeenCalledTimes(2);
  });

  it('gives up after the last retry', async () => {
    mocks.redeemAgentApiKey.mockRejectedValue(new Error('fetch failed'));
    expect(await signInWithAgentKey(config(), { ...noWait, retryDelaysMs: [1, 1] })).toBe('unreachable');
    expect(mocks.redeemAgentApiKey).toHaveBeenCalledTimes(3);
  });
});
