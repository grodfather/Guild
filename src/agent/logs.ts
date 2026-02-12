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

/** Create log if it doesn't exist (for backfilling existing agents on startup) */
export function ensureAgentLog(agent: Agent): void {
  const logPath = getAgentLogPath(agent);
  if (!fs.existsSync(logPath)) {
    seedAgentLog(agent);
  }
}
