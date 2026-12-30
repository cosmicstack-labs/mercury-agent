import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudTokenStore } from '../cloud/token-store.js';

const { createOpenAIMock } = vi.hoisted(() => ({ createOpenAIMock: vi.fn() }));
vi.mock('@ai-sdk/openai', () => ({ createOpenAI: createOpenAIMock }));

import { MercuryCloudProvider } from './mercury-cloud.js';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: false, status: 404 });
  vi.stubGlobal('fetch', fetchMock);
  createOpenAIMock.mockReturnValue({ chat: vi.fn(() => ({})) });
});
afterEach(() => vi.unstubAllGlobals());

describe('MercuryCloudProvider image support', () => {
  const config = (model: string, vision?: boolean) => ({ name: 'mercuryCloud', apiKey: 'sk-mc-test', baseUrl: 'https://api.example.com', model, enabled: true, ...(vision !== undefined ? { vision } : {}) });

  it('takes it from Cloud\'s model list, which the name alone can\'t tell', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [{ id: 'mercury-pro', vision: true }, { id: 'mercury-flash', vision: false }] }) });

    const provider = new MercuryCloudProvider(config('mercury-pro'));
    await vi.waitFor(() => expect(provider.seesImages).toBe(true));

    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/v1/models', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer sk-mc-test' }) }));
  });

  it('stays unknown (the name decides) when Cloud doesn\'t say, and the owner\'s setting wins', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [{ id: 'mercury-pro' }] }) });
    const provider = new MercuryCloudProvider(config('mercury-pro'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(provider.seesImages).toBeUndefined();

    expect(new MercuryCloudProvider(config('mercury-pro', false)).seesImages).toBe(false);
  });
});

describe('MercuryCloudProvider authentication', () => {
  it('uses the shared agent credentials and releases its token listener', () => {
    const removeListener = vi.fn();
    const store = {
      getJwt: vi.fn(() => 'jwt-1'),
      getAgentId: vi.fn(() => 'agent-1'),
      getAgentApiKey: vi.fn(() => 'mcapk_1'),
      addListener: vi.fn(() => removeListener),
    } as unknown as CloudTokenStore;
    const languageModel = vi.fn(() => ({ modelId: 'mercury-flash' }));
    createOpenAIMock.mockReturnValue({ chat: languageModel });

    const provider = new MercuryCloudProvider({
      name: 'mercuryCloud',
      apiKey: 'stale-jwt',
      baseUrl: 'https://api.example.com',
      model: 'mercury-flash',
      enabled: true,
    }, store);

    expect(createOpenAIMock).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: 'jwt-1',
      headers: {
        'X-Agent-Id': 'agent-1',
      },
    }));

    provider.destroy();
    expect(removeListener).toHaveBeenCalledOnce();
  });
});
