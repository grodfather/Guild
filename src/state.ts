import fs from 'fs';
import path from 'path';
import { CONFIG } from './config';
import { GuildState, GuildConfig, Agent, Review } from './types';

const STATE_FILE = path.join(CONFIG.dataDir, 'guild-state.json');

const DEFAULT_CONFIG: GuildConfig = {
  guildName: 'CODERS GUILD',
  version: '0.2',
  userName: 'Grodfather',
  userRank: 'GUILD MASTER',
  xpApprove: 25,
  xpFlag: 10,
  xpReject: 5,
  xpPerLevel: 100,
  xpTurnComplete: 5,
  maxLevel: 50,
  scanlines: true,
};

let state: GuildState = {
  config: { ...DEFAULT_CONFIG },
  agents: {},
  partyInventory: [],
  reviews: [],
  stats: { commits: 0, flagged: 0, totalXp: 0 },
};

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function getState(): GuildState {
  return state;
}

export function getAgent(id: string): Agent | undefined {
  return state.agents[id];
}

export function setAgent(agent: Agent): void {
  state.agents[agent.id] = agent;
  scheduleSave();
}

export function removeAgent(id: string): void {
  delete state.agents[id];
  // Remove from parent's children list
  for (const a of Object.values(state.agents)) {
    a.children = a.children.filter(cid => cid !== id);
  }
  scheduleSave();
}

export function addReview(review: Review): void {
  state.reviews.unshift(review);
  if (state.reviews.length > 50) state.reviews.pop();
  scheduleSave();
}

export function updateStats(partial: Partial<GuildState['stats']>): void {
  Object.assign(state.stats, partial);
  scheduleSave();
}

export function updateConfig(partial: Partial<GuildConfig>): void {
  Object.assign(state.config, partial);
  scheduleSave();
}

export function addPartyInventory(path: string): void {
  if (!state.partyInventory.includes(path)) {
    state.partyInventory.push(path);
    scheduleSave();
  }
}

export function removePartyInventory(path: string): void {
  state.partyInventory = state.partyInventory.filter(p => p !== path);
  scheduleSave();
}

export function recalcTotalXp(): void {
  state.stats.totalXp = Object.values(state.agents).reduce((sum, a) => sum + a.xp, 0);
}

export function loadState(): void {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const loaded = JSON.parse(raw) as Partial<GuildState>;
      state = {
        config: { ...DEFAULT_CONFIG, ...loaded.config },
        agents: loaded.agents || {},
        partyInventory: loaded.partyInventory || [],
        reviews: loaded.reviews || [],
        stats: { commits: 0, flagged: 0, totalXp: 0, ...loaded.stats },
      };
      console.log(`[State] Loaded ${Object.keys(state.agents).length} agents from disk`);
    } else {
      console.log('[State] No saved state found, starting fresh');
    }
  } catch (err) {
    console.error('[State] Failed to load state:', err);
  }
}

export function saveState(): void {
  try {
    if (!fs.existsSync(CONFIG.dataDir)) {
      fs.mkdirSync(CONFIG.dataDir, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('[State] Failed to save state:', err);
  }
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveState();
  }, 2000);
}
