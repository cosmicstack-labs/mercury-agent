import { logger } from '../utils/logger.js';

/**
 * A catch handler for channel calls whose failure must not stop the turn
 * (a typing indicator, deleting a status message, a courtesy reply) but
 * should still leave a trace: `.catch(() => {})` hid real problems.
 * Use 'warn' when the owner misses something if the call fails, such as a
 * question that was never delivered.
 */
export function logFailure(channel: string, what: string, level: 'debug' | 'warn' = 'debug'): (err: unknown) => void {
  return (err) => {
    logger[level]({ channel, err: err instanceof Error ? err.message : String(err) }, `${channel}: ${what} failed`);
  };
}
