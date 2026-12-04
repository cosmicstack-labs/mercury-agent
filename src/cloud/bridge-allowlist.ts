/**
 * The agent routes Mercury Cloud may call through its bridge
 * (src/cloud/bridge.ts). Anything not listed is refused, whatever Cloud
 * sends; areas open here as Cloud gains each screen (docs: Cloud's
 * product-parity-plan.md, Task 19).
 *
 * Never listed, by design: the shell and terminal, workspace files and git,
 * remote-access security and devices, shutdown/restart/updates, raw config,
 * installing code, MCP configuration, and entering secrets (API keys,
 * channel tokens). Routes Cloud does call still apply their own checks: a
 * "this computer only" route refuses Cloud, and an owner-gated route asks
 * the owner (428) as it does for any remote caller.
 */

export type BridgeMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A group of routes Cloud turns on together, reported in agent.state (bridge.areas). */
export type BridgeArea = 'status' | 'budget' | 'research' | 'artifacts' | 'media';

export interface BridgeRoute {
  method: BridgeMethod;
  /**
   * The path as in the route file, e.g. /api/bots/:id/inbox. `:uuid` matches
   * only a UUID, so a sibling route (/api/artifacts/folder) can't pass as an id.
   */
  path: string;
  area: BridgeArea;
  /** A server-sent event stream: Cloud subscribes to it (api.subscribe) instead of requesting it. */
  stream?: boolean;
}

export const BRIDGE_ROUTES: readonly BridgeRoute[] = [
  // 19.0: what the agent is doing (provider, model, mode, tokens).
  { method: 'GET', path: '/api/status', area: 'status' },
  // 19.8 (phase 1): the daily budget and saver mode.
  { method: 'GET', path: '/api/budget', area: 'budget' },
  { method: 'PUT', path: '/api/budget', area: 'budget' },
  // 19.6: a chat's research (by its canonical session, or a Cloud turn's request id),
  // "write the report now", research off, and the owner's answer to a research plan.
  { method: 'GET', path: '/api/chat/threads/:uuid/research', area: 'research' },
  { method: 'POST', path: '/api/chat/threads/:uuid/research/finish', area: 'research' },
  { method: 'POST', path: '/api/chat/threads/:uuid/research/off', area: 'research' },
  { method: 'POST', path: '/api/chat/research/plan/:id', area: 'research' },
  // 19.6 / 19.5: the agent's artifacts (list, details, the file itself, and
  // Markdown as PDF or Word with ?as=pdf|docx). Exporting to a folder stays local.
  { method: 'GET', path: '/api/artifacts', area: 'artifacts' },
  { method: 'GET', path: '/api/artifacts/:uuid', area: 'artifacts' },
  { method: 'GET', path: '/api/artifacts/:uuid/file', area: 'artifacts' },
  // 19.5: media models (the default per kind, the speech choice) and the
  // videos and songs a chat is still making.
  { method: 'GET', path: '/api/media/models', area: 'media' },
  { method: 'PUT', path: '/api/media/default', area: 'media' },
  { method: 'PUT', path: '/api/media/speech', area: 'media' },
  { method: 'GET', path: '/api/media/jobs', area: 'media' },
];

/** A `:param` matches one path segment of ordinary characters, never a slash or "..". */
const SEGMENT = '[A-Za-z0-9_~-][A-Za-z0-9._~-]*';
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

const COMPILED = BRIDGE_ROUTES.map((route) => ({
  route,
  pattern: new RegExp(`^${route.path.split('/').map((part) => (part === ':uuid' ? UUID : part.startsWith(':') ? SEGMENT : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}$`),
}));

/** The listed route this call is, or null (refused). `path` is the pathname alone, no query. */
export function matchBridgeRoute(method: string, path: string): BridgeRoute | null {
  if (!path.startsWith('/api/') || path.includes('..') || path.includes('//')) return null;
  const upper = method.toUpperCase();
  return COMPILED.find((entry) => entry.route.method === upper && entry.pattern.test(path))?.route ?? null;
}

/** The areas this agent opens to Cloud, for agent.state. */
export function bridgeAreas(): BridgeArea[] {
  return [...new Set(BRIDGE_ROUTES.map((route) => route.area))];
}
