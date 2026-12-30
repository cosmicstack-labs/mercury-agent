import { updateConfig, type MercuryConfig } from '../utils/config.js';
import { redeemAgentApiKey } from './pairing.js';
import { isAuthRejection } from './token-store.js';
import { logger } from '../utils/logger.js';

export type AgentKeySignIn = 'not-needed' | 'signed-in' | 'rejected' | 'unreachable';

export interface AgentKeySignInOptions {
  /** Waits between attempts when Cloud can't be reached. One attempt per entry, plus the first. */
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

/**
 * First sign-in for an agent that was never paired in a browser: a hosted
 * agent is started with only its Cloud agent id and long-lived agent API key
 * (MERCURY_CLOUD_AGENT_ID, MERCURY_CLOUD_AGENT_API_KEY). The rest of startup
 * only connects to Cloud when a session token is already saved, so this
 * redeems the key for one before the token store is created.
 *
 * Does nothing for a paired agent (it has a token) or when Cloud is off.
 * Mutates `config` and saves the tokens, so a restart reuses them.
 */
export async function signInWithAgentKey(config: MercuryConfig, opts: AgentKeySignInOptions = {}): Promise<AgentKeySignIn> {
  const { cloud } = config;
  if (!cloud.enabled || cloud.jwt || !cloud.agentId || !cloud.agentApiKey) return 'not-needed';

  const delays = opts.retryDelaysMs ?? [2_000, 5_000, 15_000];
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; ; attempt++) {
    try {
      const result = await redeemAgentApiKey(cloud.apiUrl, cloud.agentApiKey);
      if (result.agentId !== cloud.agentId) {
        logger.error({ expected: cloud.agentId, got: result.agentId }, 'Mercury Cloud agent key belongs to a different agent; not signing in');
        return 'rejected';
      }
      const apply = (target: MercuryConfig) => {
        target.cloud.jwt = result.jwt;
        target.cloud.refreshToken = result.refreshToken;
        target.providers.mercuryCloud.apiKey = target.cloud.accessKey || result.jwt;
      };
      apply(config);
      updateConfig((saved) => {
        // The saved file may predate the environment values this run started with.
        saved.cloud.enabled = true;
        saved.cloud.agentId = cloud.agentId;
        saved.cloud.agentApiKey = cloud.agentApiKey;
        saved.cloud.apiUrl = cloud.apiUrl;
        saved.cloud.wsUrl = cloud.wsUrl;
        apply(saved);
      });
      logger.info({ agentId: cloud.agentId }, 'Signed in to Mercury Cloud with the agent key');
      return 'signed-in';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isAuthRejection(error)) {
        logger.error({ err: message }, 'Mercury Cloud refused the agent key; this agent stays offline in Cloud until the key is replaced');
        return 'rejected';
      }
      if (attempt >= delays.length) {
        logger.error({ err: message }, 'Could not reach Mercury Cloud to sign in with the agent key');
        return 'unreachable';
      }
      logger.warn({ err: message, retryInMs: delays[attempt] }, 'Mercury Cloud sign-in failed; retrying');
      await sleep(delays[attempt]);
    }
  }
}
