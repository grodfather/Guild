// ===== Character Data =====

export type RaceId = 'human' | 'elf' | 'dwarf' | 'orc' | 'goblin' | 'dragon' | 'undead' | 'fae';
export type GenderId = 'male' | 'female' | 'neutral' | 'mystery';
export type ClassId = 'warrior' | 'mage' | 'ranger' | 'healer' | 'paladin' | 'rogue';
export type AgentStatus = 'running' | 'idle' | 'awaiting' | 'error' | 'paused' | 'trapped' | 'needs_input';
export type AgentLocation = 'party' | 'guild';

export interface RaceDef {
  id: RaceId;
  label: string;
  icon: string;
  traits: string[];
}

export interface GenderDef {
  id: GenderId;
  label: string;
  icon: string;
}

export interface ClassDef {
  id: ClassId;
  label: string;
  icon: string;
  description: string;
  color: string;
  cssClass: string;
}

// ===== Agent =====

export interface Agent {
  id: string;
  name: string;
  race: RaceId;
  gender: GenderId;
  cls: ClassId;
  status: AgentStatus;
  task: string;
  xp: number;
  parentId: string | null;
  children: string[];   // child agent IDs
  inventory: string[];  // file paths attached to this agent
  location: AgentLocation;  // 'party' = active, 'guild' = archived
  createdAt: number;
}

export interface AgentConfig {
  name: string;
  race: RaceId;
  gender: GenderId;
  cls: ClassId;
  task: string;
  parentId?: string | null;
}

// ===== Reviews =====

export type ReviewVerdict = 'ok' | 'fl' | 'rj';

export interface Review {
  id: string;
  agentId: string;
  agentName: string;
  timestamp: number;
  commit: string;     // description of the change
  verdict: ReviewVerdict;
  note: string;
  xp: number;
}

// ===== Guild State (persisted) =====

export interface GuildConfig {
  guildName: string;
  version: string;
  userName: string;
  userRank: string;
  xpApprove: number;
  xpFlag: number;
  xpReject: number;
  xpPerLevel: number;
  xpTurnComplete: number;
  maxLevel: number;
  scanlines: boolean;
}

export interface GuildState {
  config: GuildConfig;
  agents: Record<string, Agent>;
  partyInventory: string[];  // file paths shared across all agents
  reviews: Review[];
  stats: {
    commits: number;
    flagged: number;
    totalXp: number;
  };
}

// ===== Output =====

export type OutputLineType = 'prompt' | 'command' | 'output' | 'success' | 'warning' | 'error' | 'info' | 'system' | 'xp';

export interface OutputLine {
  type: OutputLineType;
  text: string;
  timestamp: number;
}

// ===== WebSocket Messages: Client → Server =====

export type ClientMessage =
  | { type: 'summon_agent'; config: AgentConfig }
  | { type: 'banish_agent'; agentId: string }
  | { type: 'pause_agent'; agentId: string }
  | { type: 'resume_agent'; agentId: string }
  | { type: 'restart_agent'; agentId: string }
  | { type: 'rename_agent'; agentId: string; name: string }
  | { type: 'assign_task'; agentId: string; task: string }
  | { type: 'send_message'; agentId: string; message: string }
  | { type: 'move_to_guild'; agentId: string }
  | { type: 'move_to_party'; agentId: string }
  | { type: 'broadcast_message'; message: string }
  | { type: 'broadcast_pause' }
  | { type: 'broadcast_resume' }
  | { type: 'add_inventory'; agentId: string; path: string }
  | { type: 'remove_inventory'; agentId: string; path: string }
  | { type: 'add_party_inventory'; path: string }
  | { type: 'remove_party_inventory'; path: string }
  | { type: 'update_config'; config: Partial<GuildConfig> }
  | { type: 'request_state' };

// ===== WebSocket Messages: Server → Client =====

export type ServerMessage =
  | { type: 'state_sync'; state: GuildState }
  | { type: 'agent_added'; agent: Agent }
  | { type: 'agent_updated'; agent: Agent }
  | { type: 'agent_removed'; agentId: string }
  | { type: 'agent_output'; agentId: string; line: OutputLine }
  | { type: 'review_added'; review: Review }
  | { type: 'xp_gained'; agentId: string; amount: number; totalXp: number; reason: string }
  | { type: 'stats_updated'; stats: GuildState['stats'] }
  | { type: 'config_updated'; config: GuildConfig }
  | { type: 'error'; message: string };
