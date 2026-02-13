import fs from 'fs';
import path from 'path';
import { CONFIG } from '../config';
import { Agent } from '../types';
import { getState, getAgent } from '../state';

const AGENT_LOGS_DIR = path.join(CONFIG.workspaceRoot, 'agent_logs');
const OVERSEER_DIR = path.join(CONFIG.workspaceRoot, 'overseer');

/** Create log directories on startup */
export function initLogDirectories(): void {
  for (const dir of [AGENT_LOGS_DIR, OVERSEER_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      console.log(`[Logs] Created ${dir}`);
    }
  }
}

/** Safe filename from agent name + id */
function safeName(agent: Agent): string {
  const clean = agent.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
  return `${clean}_${agent.id}`;
}

/** Returns the log file path for an agent */
export function getAgentLogPath(agent: Agent): string {
  return path.join(AGENT_LOGS_DIR, `${safeName(agent)}.md`);
}

/** Create initial log file with agent metadata */
export function seedAgentLog(agent: Agent): void {
  const logPath = getAgentLogPath(agent);
  if (fs.existsSync(logPath)) return; // don't overwrite existing

  const parent = agent.parentId ? getAgent(agent.parentId) : null;
  const content = `# Agent Log: ${agent.name}
- **ID:** ${agent.id}
- **Class:** ${agent.cls}
- **Race:** ${agent.race}
- **Status:** ${agent.status}
- **Task:** ${agent.task}
${parent ? `- **Parent:** ${parent.name} (${parent.id})` : '- **Role:** Top-level agent'}
- **Created:** ${new Date(agent.createdAt).toISOString()}

## Status
Active

## Activity Log
- [${new Date().toISOString()}] Agent summoned to the guild
`;

  try {
    fs.writeFileSync(logPath, content, 'utf-8');
    console.log(`[Logs] Seeded log for ${agent.name}: ${logPath}`);
  } catch (err: any) {
    console.error(`[Logs] Failed to seed log for ${agent.name}:`, err.message);
  }
}

/** Read last N lines of an agent's log */
export function readAgentLogTail(agent: Agent, lines = 20): string {
  const logPath = getAgentLogPath(agent);
  try {
    if (!fs.existsSync(logPath)) return '(no log file)';
    const content = fs.readFileSync(logPath, 'utf-8');
    const allLines = content.split('\n');
    return allLines.slice(-lines).join('\n');
  } catch {
    return '(error reading log)';
  }
}

/** Build a status summary of all children for a parent agent */
export function buildChildrenStatusSummary(parentAgent: Agent): string {
  const state = getState();
  if (!parentAgent.children.length) return '';

  const parts: string[] = [`SUB-AGENT STATUS (as of ${new Date().toISOString()}):`];

  for (const childId of parentAgent.children) {
    const child = state.agents[childId];
    if (!child) continue;

    const logTail = readAgentLogTail(child, 10);
    parts.push(`--- ${child.name} (${child.cls}) [${child.status}] ---`);
    parts.push(`Task: ${child.task}`);
    parts.push(`Recent log:`);
    parts.push(logTail);
    parts.push('');
  }

  return parts.join('\n');
}

/** Returns path to the overseer's parenting guide */
export function getParentingGuidePath(): string {
  return path.join(OVERSEER_DIR, 'parenting_guide.md');
}

/** Append a timestamped entry to an agent's activity log */
export function appendAgentLog(agent: Agent, entry: string): void {
  const logPath = getAgentLogPath(agent);
  const timestamp = new Date().toISOString();
  const line = `\n- [${timestamp}] ${entry}`;

  try {
    if (!fs.existsSync(logPath)) {
      seedAgentLog(agent);
    }
    fs.appendFileSync(logPath, line, 'utf-8');
  } catch (err: any) {
    console.error(`[Logs] Failed to append to ${agent.name}'s log:`, err.message);
  }
}

/** Update the guild board with all active agents and their status */
export function updateGuildBoard(): void {
  const state = getState();
  const agents = Object.values(state.agents);
  const now = new Date().toISOString();

  const lines: string[] = [
    '# Guild Board',
    `_Last updated: ${now}_`,
    '',
    '## Active Roster',
    '',
    '| Agent | Class | Status | Task | Parent |',
    '|-------|-------|--------|------|--------|',
  ];

  const partyAgents = agents.filter(a => a.location === 'party');
  const guildAgents = agents.filter(a => a.location === 'guild');

  for (const agent of partyAgents) {
    const parent = agent.parentId ? getAgent(agent.parentId) : null;
    const parentCol = parent ? parent.name : '—';
    const taskSnippet = agent.task.length > 60 ? agent.task.slice(0, 57) + '...' : agent.task;
    lines.push(`| ${agent.name} | ${agent.cls} | ${agent.status} | ${taskSnippet} | ${parentCol} |`);
  }

  if (partyAgents.length === 0) {
    lines.push('| _(no active agents)_ | | | | |');
  }

  // Team structure section
  const topLevel = partyAgents.filter(a => !a.parentId);
  if (topLevel.some(a => a.children.length > 0)) {
    lines.push('');
    lines.push('## Team Structure');
    lines.push('');
    for (const parent of topLevel) {
      if (parent.children.length === 0) continue;
      lines.push(`- **${parent.name}** (${parent.cls})`);
      for (const childId of parent.children) {
        const child = getAgent(childId);
        if (child) {
          lines.push(`  - ${child.name} (${child.cls}) [${child.status}]`);
        }
      }
    }
  }

  // Guild hall (archived) section
  if (guildAgents.length > 0) {
    lines.push('');
    lines.push('## Guild Hall (Resting)');
    lines.push('');
    for (const agent of guildAgents) {
      lines.push(`- ${agent.name} (${agent.cls}) — ${agent.xp} XP`);
    }
  }

  lines.push('');

  const boardPath = path.join(CONFIG.workspaceRoot, 'guild_board.md');
  try {
    if (!fs.existsSync(CONFIG.workspaceRoot)) {
      fs.mkdirSync(CONFIG.workspaceRoot, { recursive: true });
    }
    fs.writeFileSync(boardPath, lines.join('\n'), 'utf-8');
  } catch (err: any) {
    console.error('[Logs] Failed to update guild board:', err.message);
  }
}

/** Returns path to the guild board */
export function getGuildBoardPath(): string {
  return path.join(CONFIG.workspaceRoot, 'guild_board.md');
}

/** Create log if it doesn't exist (for backfilling existing agents on startup) */
export function ensureAgentLog(agent: Agent): void {
  const logPath = getAgentLogPath(agent);
  if (!fs.existsSync(logPath)) {
    seedAgentLog(agent);
  }
}
