import pino from 'pino';
import { redactDeep } from './redact.js';

const verbose = process.argv.includes('--verbose') || process.argv.includes('-v');
const level = process.env.LOG_LEVEL || (verbose ? 'info' : 'silent');

/**
 * Error serializer: provider errors carry response bodies that embed API-key
 * fragments — those must never reach persistent logs unredacted.
 */
const redactedError = (err: unknown): unknown => redactDeep(err);

export const logger = pino({
  level,
  name: 'mercury',
  serializers: {
    err: redactedError,
    error: redactedError,
  },
},
// The hidden Windows logon task (service.ts) has no console to write to:
// it names daemon.log here, so the log lands where `mercury logs` reads it.
process.env.MERCURY_LOG_FILE ? pino.destination({ dest: process.env.MERCURY_LOG_FILE, append: true, mkdir: true }) : pino.destination(2),
);