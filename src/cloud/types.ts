export interface CloudConfig {
  enabled: boolean;
  apiUrl: string;
  wsUrl: string;
  jwt: string;
  refreshToken: string;
  agentId: string;
  tier: string;
  agentApiKey: string;
  accessKey: string;
}

export interface PairingResult {
  jwt: string;
  refreshToken: string;
  agentId: string;
  tier: string;
  apiKey?: string;
  accessKey?: string;
}

export interface TokenRefreshResult {
  jwt: string;
  refreshToken: string;
}

export type WSMessageType =
  | 'agent.restart'
  | 'agent.status'
  | 'agent.command'
  | 'agent.command.ack'
  | 'agent.event.ack'
  | 'skill.install'
  | 'skill.remove'
  | 'memory.extract'
  | 'memory.fetch'
  | 'memory.fetch.result'
  | 'memory.share-learning.toggle'
  | 'conversation.history'
  | 'conversation.sync.toggle'
  | 'agent.heartbeat'
  | 'agent.state'
  | 'skill.ack'
  // Owner tasks and approvals shown in Mercury Cloud; the result of answering a task there.
  | 'owner.task'
  | 'owner.approval'
  | 'owner.task.result'
  | 'memory.dump'
  | 'conversation.dump'
  | 'agent.error'
  | 'agent.message.relay'
  | 'agent.response'
  | 'agent.stream'
  | 'research.artifact'
  // Files kept on this computer, passed through Cloud in chunks (see cloud/files.ts).
  | 'file.read'
  | 'file.write'
  | 'file.data'
  | 'file.saved'
  | 'file.error'
  // Cloud's bridge to this agent's API (see cloud/bridge.ts).
  | 'api.request'
  | 'api.response'
  | 'api.subscribe'
  | 'api.unsubscribe'
  | 'api.event'
  | 'token.refreshed';

export interface WSMessage {
  type: WSMessageType;
  agentId?: string;
  payload?: Record<string, unknown>;
  timestamp?: string;
}
