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
export type BridgeArea = 'status' | 'budget' | 'research' | 'artifacts' | 'media' | 'bots' | 'settings' | 'schedules' | 'tasks' | 'boards' | 'plugins' | 'voice' | 'channels' | 'spotify' | 'google' | 'brain' | 'chat';

export interface BridgeRoute {
  method: BridgeMethod;
  /**
   * The path as in the route file, e.g. /api/bots/:id/inbox. `:uuid` matches
   * only a UUID, so a sibling route (/api/artifacts/folder) can't pass as an id;
   * `:bot` only a bot id that isn't one of /api/bots/'s own routes (folder…);
   * `:file` one path segment, percent-encoded as needed (a deliverable's name).
   */
  path: string;
  area: BridgeArea;
  /** A server-sent event stream: Cloud subscribes to it (api.subscribe) instead of requesting it. */
  stream?: boolean;
}

export const BRIDGE_ROUTES: readonly BridgeRoute[] = [
  // 19.0: what the agent is doing (provider, model, mode, tokens).
  { method: 'GET', path: '/api/status', area: 'status' },
  // 19.8 (phase 1): the daily budget, saver mode and bot limits, and tokens day by day.
  { method: 'GET', path: '/api/budget', area: 'budget' },
  { method: 'PUT', path: '/api/budget', area: 'budget' },
  { method: 'GET', path: '/api/usage/history', area: 'budget' },
  // 19.8 (phase 1): the permission mode (a workspace change still asks the
  // owner), the tool permissions to read, and which provider and model do
  // which job. A provider check from Cloud tests only the saved settings
  // (src/web/api/providers.ts); keys and addresses are set on the computer.
  { method: 'GET', path: '/api/chat/settings', area: 'settings' },
  { method: 'PUT', path: '/api/chat/settings', area: 'settings' },
  { method: 'GET', path: '/api/permissions', area: 'settings' },
  { method: 'GET', path: '/api/providers/settings', area: 'settings' },
  { method: 'PUT', path: '/api/providers/roles', area: 'settings' },
  { method: 'POST', path: '/api/providers/:provider/check', area: 'settings' },
  // 19.8 (phase 3): a provider on or off, its model, and OpenRouter's routing
  // (order, quantizations, fallbacks). Keys and addresses are refused from
  // Cloud (src/web/api/providers.ts).
  { method: 'POST', path: '/api/providers/:provider', area: 'settings' },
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
  // 19.1: bots, their live events, inbox and questions; running, stopping and
  // messaging them; their runs, deliverables and persona. Creating bots,
  // permissions, tiers, imports and opening folders stay on the computer.
  { method: 'GET', path: '/api/bots', area: 'bots' },
  { method: 'GET', path: '/api/bots/events', area: 'bots', stream: true },
  { method: 'GET', path: '/api/bots/activity', area: 'bots' },
  { method: 'GET', path: '/api/bots/inbox', area: 'bots' },
  { method: 'POST', path: '/api/bots/inbox/read', area: 'bots' },
  { method: 'GET', path: '/api/bots/approvals', area: 'bots' },
  { method: 'POST', path: '/api/bots/approvals/:id', area: 'bots' },
  { method: 'GET', path: '/api/bots-cost', area: 'bots' },
  { method: 'POST', path: '/api/bots-stop-all', area: 'bots' },
  { method: 'POST', path: '/api/bots-start-all', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/journal', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/runs', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/runs/:id', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/outputs', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/outputs/:file/preview', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/outputs/:file/download', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/persona', area: 'bots' },
  { method: 'GET', path: '/api/bots/:bot/avatar', area: 'bots' },
  { method: 'POST', path: '/api/bots/:bot/message', area: 'bots' },
  { method: 'POST', path: '/api/bots/:bot/run', area: 'bots' },
  { method: 'POST', path: '/api/bots/:bot/stop', area: 'bots' },
  { method: 'POST', path: '/api/bots/:bot/start', area: 'bots' },
  { method: 'POST', path: '/api/bots/:bot/enable', area: 'bots' },
  { method: 'POST', path: '/api/bots/:bot/disable', area: 'bots' },
  // 19.2: schedules — list, make, edit (time, prompt, pause), delete, run now.
  // A bot's routines show here too; their ids aren't plain segments, so they
  // stay the bot's to change.
  { method: 'GET', path: '/api/schedules', area: 'schedules' },
  { method: 'POST', path: '/api/schedules', area: 'schedules' },
  { method: 'PUT', path: '/api/schedules/:id', area: 'schedules' },
  { method: 'DELETE', path: '/api/schedules/:id', area: 'schedules' },
  { method: 'POST', path: '/api/schedules/:id/run', area: 'schedules' },
  // 19.2: what is running now — background commands (output, cancel, clear
  // finished) and sub-agents (halt all).
  { method: 'GET', path: '/api/bg', area: 'tasks' },
  { method: 'GET', path: '/api/bg/:id', area: 'tasks' },
  { method: 'POST', path: '/api/bg/:id/cancel', area: 'tasks' },
  { method: 'POST', path: '/api/bg/clear', area: 'tasks' },
  { method: 'GET', path: '/api/agents', area: 'tasks' },
  { method: 'POST', path: '/api/agents/halt', area: 'tasks' },
  // 19.2: kanban boards — boards, cards (Cloud edits a card's task and
  // priority only), running and halting, the live board, and answers to a
  // card's questions. Generating a board, attachments and a board's
  // context (folders, instructions) stay on the computer.
  { method: 'GET', path: '/api/boards', area: 'boards' },
  { method: 'POST', path: '/api/boards', area: 'boards' },
  { method: 'GET', path: '/api/boards/:id', area: 'boards' },
  { method: 'PATCH', path: '/api/boards/:id', area: 'boards' },
  { method: 'DELETE', path: '/api/boards/:id', area: 'boards' },
  { method: 'GET', path: '/api/boards/:id/events', area: 'boards', stream: true },
  { method: 'POST', path: '/api/boards/:id/activate', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/deactivate', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/cards', area: 'boards' },
  { method: 'PATCH', path: '/api/boards/:id/cards/:card', area: 'boards' },
  { method: 'DELETE', path: '/api/boards/:id/cards/:card', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/cards/reorder', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/cards/clear-done', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/cards/:card/run', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/cards/:card/halt', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/run-all', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/halt-all', area: 'boards' },
  { method: 'GET', path: '/api/boards/:id/feedback', area: 'boards' },
  { method: 'POST', path: '/api/boards/:id/feedback/:feedback/respond', area: 'boards' },
  // 19.3: plugins (list, health, details; turn on or off and update, each
  // approved by the owner; settings, keys excepted; install from the catalog
  // by id, approved by the owner), MCP servers to read, and skills on or off.
  // Channels (pairing, QR codes), removal and rollback stay on the computer.
  { method: 'GET', path: '/api/plugins', area: 'plugins' },
  { method: 'GET', path: '/api/plugins/health', area: 'plugins' },
  { method: 'GET', path: '/api/plugins/:id', area: 'plugins' },
  { method: 'POST', path: '/api/plugins/install', area: 'plugins' },
  { method: 'POST', path: '/api/plugins/:id/enable', area: 'plugins' },
  { method: 'POST', path: '/api/plugins/:id/disable', area: 'plugins' },
  { method: 'POST', path: '/api/plugins/:id/update', area: 'plugins' },
  { method: 'POST', path: '/api/plugins/:id/settings', area: 'plugins' },
  { method: 'GET', path: '/api/mcp', area: 'plugins' },
  { method: 'GET', path: '/api/skills', area: 'plugins' },
  { method: 'POST', path: '/api/skills/:id/activate', area: 'plugins' },
  { method: 'POST', path: '/api/skills/:id/deactivate', area: 'plugins' },
  // 19.4: dictation (a recording uploaded through the file relay, transcribed
  // and deleted) and read-aloud (MP3 back), with the speech set-up's state.
  // Voice keys, the host's microphone and devices, and live calls stay here.
  { method: 'GET', path: '/api/transcribe', area: 'voice' },
  { method: 'POST', path: '/api/transcribe/cloud', area: 'voice' },
  { method: 'GET', path: '/api/speak', area: 'voice' },
  { method: 'POST', path: '/api/speak', area: 'voice' },
  { method: 'GET', path: '/api/voice/providers', area: 'voice' },
  // 19.7: messaging channels (Telegram, Discord, Slack, Signal: on or off,
  // and who may talk to Mercury; letting someone in or making them an admin
  // waits for the owner), linking Signal with signal-cli already installed,
  // and pairing a plugin's channel (WhatsApp) by its QR or code, approved by
  // the owner. Tokens, ids and numbers are set on the computer.
  { method: 'GET', path: '/api/channels', area: 'channels' },
  { method: 'PUT', path: '/api/channels/:type', area: 'channels' },
  { method: 'POST', path: '/api/channels/:type/access', area: 'channels' },
  { method: 'POST', path: '/api/channels/signal/link', area: 'channels' },
  { method: 'GET', path: '/api/channels/signal/link', area: 'channels' },
  { method: 'GET', path: '/api/plugins/:id/channel', area: 'channels' },
  { method: 'POST', path: '/api/plugins/:id/pair', area: 'channels' },
  { method: 'POST', path: '/api/plugins/:id/test', area: 'channels' },
  // 19.7: Spotify: what's playing and the player's controls.
  { method: 'GET', path: '/api/spotify/status', area: 'spotify' },
  { method: 'GET', path: '/api/spotify/now-playing', area: 'spotify' },
  { method: 'POST', path: '/api/spotify/play', area: 'spotify' },
  { method: 'POST', path: '/api/spotify/pause', area: 'spotify' },
  { method: 'POST', path: '/api/spotify/next', area: 'spotify' },
  { method: 'POST', path: '/api/spotify/previous', area: 'spotify' },
  { method: 'POST', path: '/api/spotify/volume', area: 'spotify' },
  // 19.7: Google Workspace: the connection, signing in (gws already
  // installed; the client secret stays here) and signing out.
  { method: 'GET', path: '/api/google', area: 'google' },
  { method: 'POST', path: '/api/google/connect', area: 'google' },
  { method: 'POST', path: '/api/google/disconnect', area: 'google' },
  // 19.8 (phase 3): the Brain: what Mercury believes about the owner (held,
  // recently learned, contested; confirm, forget, correct, settle a
  // contest), the people it knows (their memories; merge two), and the
  // graph of people and memories. Memories themselves, person checks and
  // the quarantine stay on the computer.
  { method: 'GET', path: '/api/brain/status', area: 'brain' },
  { method: 'GET', path: '/api/brain/beliefs', area: 'brain' },
  { method: 'GET', path: '/api/brain/beliefs/learned', area: 'brain' },
  { method: 'GET', path: '/api/brain/beliefs/contested', area: 'brain' },
  { method: 'POST', path: '/api/brain/beliefs/settle', area: 'brain' },
  { method: 'GET', path: '/api/brain/beliefs/:uuid', area: 'brain' },
  { method: 'POST', path: '/api/brain/beliefs/:uuid/confirm', area: 'brain' },
  { method: 'POST', path: '/api/brain/beliefs/:uuid/forget', area: 'brain' },
  { method: 'POST', path: '/api/brain/beliefs/:uuid/correct', area: 'brain' },
  { method: 'GET', path: '/api/brain/persons', area: 'brain' },
  { method: 'GET', path: '/api/brain/persons/:person', area: 'brain' },
  { method: 'GET', path: '/api/brain/persons/:person/memories', area: 'brain' },
  { method: 'POST', path: '/api/brain/persons/:person/merge', area: 'brain' },
  { method: 'GET', path: '/api/brain/graph/v2', area: 'brain' },
  // The app at Mercury Cloud's /app (the desktop app's own screens, in a
  // browser): which agent this is and its API version, then chat itself.
  // Sending, stopping and answering a permission prompt are what Cloud's chat
  // already does over agent.command; these are the same actions as API calls.
  // Not listed: uploads (attachments) and the favicon fetcher.
  { method: 'GET', path: '/api/health', area: 'chat' },
  { method: 'GET', path: '/api/chat/events', area: 'chat', stream: true },
  { method: 'GET', path: '/api/chat/commands', area: 'chat' },
  { method: 'GET', path: '/api/chat/running', area: 'chat' },
  { method: 'GET', path: '/api/chat/models', area: 'chat' },
  { method: 'GET', path: '/api/chat/threads', area: 'chat' },
  { method: 'POST', path: '/api/chat/threads', area: 'chat' },
  { method: 'GET', path: '/api/chat/threads/:uuid', area: 'chat' },
  { method: 'GET', path: '/api/chat/threads/:uuid/live', area: 'chat' },
  { method: 'PUT', path: '/api/chat/threads/:uuid/title', area: 'chat' },
  { method: 'POST', path: '/api/chat/threads/:uuid/delete', area: 'chat' },
  { method: 'POST', path: '/api/chat/threads/:uuid/save', area: 'chat' },
  { method: 'POST', path: '/api/chat/threads/:uuid/undo', area: 'chat' },
  { method: 'POST', path: '/api/chat/threads/:uuid/queue/first', area: 'chat' },
  { method: 'POST', path: '/api/chat/send', area: 'chat' },
  { method: 'POST', path: '/api/chat/stop', area: 'chat' },
  { method: 'POST', path: '/api/chat/permission/:id', area: 'chat' },
  { method: 'POST', path: '/api/chat/effort', area: 'chat' },
  { method: 'POST', path: '/api/chat/models/switch', area: 'chat' },
  { method: 'POST', path: '/api/chat/models/prefs', area: 'chat' },
  { method: 'PUT', path: '/api/chat/concurrency', area: 'chat' },
  { method: 'GET', path: '/api/suggestions', area: 'chat' },
  { method: 'POST', path: '/api/suggestions/:id/used', area: 'chat' },
];

/** A `:param` matches one path segment of ordinary characters, never a slash or "..". */
const SEGMENT = '[A-Za-z0-9_~-][A-Za-z0-9._~-]*';
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
/** /api/bots/<name> routes that aren't a bot (src/web/api/bots.ts). */
const BOTS_OWN = ['folder', 'outputs', 'tiers', 'import', 'inbox', 'approvals', 'events', 'activity', 'persona-builder', 'plan'];
const BOT = `(?!(?:${BOTS_OWN.join('|')})$)[a-z0-9][a-z0-9-]{0,47}`;
const FILE = '[^/]{1,300}';
/** A person id in the Brain, never /api/brain/persons/'s own routes. */
const PERSON = `(?!checks$)${'[A-Za-z0-9_~-][A-Za-z0-9._~-]*'}`;

const COMPILED = BRIDGE_ROUTES.map((route) => ({
  route,
  pattern: new RegExp(`^${route.path.split('/').map((part) => (part === ':uuid' ? UUID : part === ':bot' ? BOT : part === ':file' ? FILE : part === ':person' ? PERSON : part.startsWith(':') ? SEGMENT : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}$`),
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
