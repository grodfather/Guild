import fs from 'fs';
import Anthropic from '@anthropic-ai/sdk';
import { CONFIG } from './config';
import { getState, addReview, updateStats, getAgent } from './state';
import { Review, ReviewVerdict } from './types';
import { AgentManager } from './agent/manager';
import { readAgentLogTail, getParentingGuidePath, appendAgentLog } from './agent/logs';

const REVIEW_PROMPT = `You are The Overseer — a code review oracle for the Coders Guild. You review every file change made by guild agents.

Given a diff, respond with a JSON object (no markdown, just raw JSON):
{
  "verdict": "approved" | "flagged" | "rejected",
  "note": "brief explanation (1-2 sentences)"
}

Guidelines:
- "approved": Code is clean, correct, and follows good practices
- "flagged": Code works but has concerns (style, performance, potential bugs)
- "rejected": Code has serious issues (security vulnerabilities, logic errors, dangerous operations)

Be concise. Focus on what matters.`;

const TRAP_CHECK_PROMPT = `You are The Overseer — you monitor guild agents for signs they are stuck in loops or making no progress.

Given an agent's recent output, respond with a JSON object (no markdown, just raw JSON):
{
  "trapped": true | false,
  "reason": "brief explanation if trapped, or null"
}

Signs of being trapped:
- Repeating the same actions or errors
- Going in circles (try X, fail, try X again)
- Making no meaningful progress toward the quest
- Repeatedly reading the same files without acting

If the agent seems to be working normally, return trapped: false.`;

let client: Anthropic | null = null;
let trapCheckInterval: ReturnType<typeof setInterval> | null = null;

function getClient(): Anthropic {
  if (!client) {
    client = new Anthropic({ apiKey: CONFIG.anthropicApiKey });
  }
  return client;
}

export async function reviewChange(
  agentId: string,
  description: string,
  diff: string,
  manager: AgentManager,
  broadcast: (msg: any) => void
): Promise<Review | null> {
  const agent = getAgent(agentId);
  if (!agent) return null;

  try {
    const response = await getClient().messages.create({
      model: CONFIG.claudeModel,
      max_tokens: 256,
      system: REVIEW_PROMPT,
      messages: [{
        role: 'user',
        content: `Agent: ${agent.name}\nChange: ${description}\n\nDiff:\n${diff.slice(0, 3000)}`,
      }],
    });

    const text = response.content[0]?.type === 'text' ? response.content[0].text : '';
    const parsed = parseReviewResponse(text);
    const state = getState();
    const config = state.config;

    const verdictMap: Record<string, ReviewVerdict> = {
      approved: 'ok',
      flagged: 'fl',
      rejected: 'rj',
    };

    const verdict = verdictMap[parsed.verdict] || 'fl';
    const xpAmount = verdict === 'ok' ? config.xpApprove
      : verdict === 'fl' ? config.xpFlag
      : config.xpReject;

    const review: Review = {
      id: 'r' + Math.random().toString(36).slice(2, 9),
      agentId,
      agentName: agent.name,
      timestamp: Date.now(),
      commit: description,
      verdict,
      note: parsed.note,
      xp: xpAmount,
    };

    addReview(review);
    appendAgentLog(agent, `Overseer review [${verdict.toUpperCase()}]: ${parsed.note.slice(0, 100)}`);

    const stats = { ...state.stats, commits: state.stats.commits + 1 };
    if (verdict === 'fl') stats.flagged++;
    updateStats(stats);

    const xpResult = manager.addXp(agentId, xpAmount);

    broadcast({ type: 'review_added', review });
    broadcast({ type: 'stats_updated', stats });
    if (xpResult) {
      broadcast({
        type: 'xp_gained',
        agentId,
        amount: xpAmount,
        totalXp: xpResult.newXp,
        reason: `Overseer ${verdict === 'ok' ? 'approved' : verdict === 'fl' ? 'flagged' : 'rejected'}`,
      });
    }

    return review;
  } catch (err: any) {
    console.error('[Overseer] Review failed:', err.message);
    return null;
  }
}

// Periodic trap check — runs every 5 minutes, active agents only
export function startOverseerTrapCheck(manager: AgentManager, broadcast: (msg: any) => void): void {
  if (trapCheckInterval) return;

  const INTERVAL = 5 * 60 * 1000; // 5 minutes

  trapCheckInterval = setInterval(async () => {
    const state = getState();
    const activeAgents = Object.values(state.agents).filter(a => a.status === 'running' && a.location === 'party');

    if (activeAgents.length === 0) return;

    console.log(`[Overseer] Checking ${activeAgents.length} active agent(s) for traps...`);

    for (const agent of activeAgents) {
      const recentOutput = manager.getWorkerOutput(agent.id);
      if (!recentOutput || recentOutput.length < 5) continue; // not enough data to judge

      try {
        const response = await getClient().messages.create({
          model: CONFIG.claudeModel,
          max_tokens: 128,
          system: TRAP_CHECK_PROMPT,
          messages: [{
            role: 'user',
            content: `Agent: ${agent.name}\nQuest: ${agent.task}\n\nRecent output:\n${recentOutput.join('\n')}`,
          }],
        });

        const text = response.content[0]?.type === 'text' ? response.content[0].text : '';
        const result = parseTrapResponse(text);

        if (result.trapped) {
          console.log(`[Overseer] 🪤 ${agent.name} may be caught in a trap: ${result.reason}`);
          appendAgentLog(agent, `Overseer trap check: TRAPPED — ${result.reason || 'looping behaviour detected'}`);
          manager.trapAgent(agent.id, result.reason || 'Overseer detected looping behaviour');
          broadcast({
            type: 'review_added',
            review: {
              id: 'r' + Math.random().toString(36).slice(2, 9),
              agentId: agent.id,
              agentName: agent.name,
              timestamp: Date.now(),
              commit: `🪤 Trap detected: ${agent.name}`,
              verdict: 'rj',
              note: result.reason || 'Agent appears stuck in a loop',
              xp: 0,
            },
          });
        }
      } catch (err: any) {
        console.error(`[Overseer] Trap check failed for ${agent.name}:`, err.message);
      }
    }
  }, INTERVAL);

  console.log('[Overseer] Trap checks enabled (every 5 minutes, active agents only)');
}

export function stopOverseerTrapCheck(): void {
  if (trapCheckInterval) {
    clearInterval(trapCheckInterval);
    trapCheckInterval = null;
  }
}

// ===== Parenting Guide Review System =====

const PARENTING_REVIEW_PROMPT = `You are The Overseer — you evaluate parent-child agent coordination in the Coders Guild.

Given parent and child agent logs, evaluate the quality of coordination and produce an updated parenting guide.

Your guide should cover:
- Best practices for task delegation (clear scope, file ownership)
- Communication patterns that work well (log structure, status updates)
- Common coordination pitfalls to avoid
- Tips for checking on sub-agents effectively

Output ONLY the updated guide content in markdown format (no JSON wrapper). Keep it concise and actionable — max 50 lines.`;

let parentingReviewInterval: ReturnType<typeof setInterval> | null = null;

async function reviewParentingAndUpdateGuide(
  manager: AgentManager,
  broadcast: (msg: any) => void
): Promise<void> {
  const state = getState();

  // Find all parent agents with children in party
  const parents = Object.values(state.agents).filter(
    a => a.children.length > 0 && a.location === 'party'
  );

  if (parents.length === 0) return;

  console.log(`[Overseer] Reviewing parenting coordination for ${parents.length} parent(s)...`);

  // Gather logs
  const logSections: string[] = [];
  for (const parent of parents) {
    const parentTail = readAgentLogTail(parent, 20);
    logSections.push(`=== Parent: ${parent.name} (${parent.cls}) ===`);
    logSections.push(parentTail);

    for (const childId of parent.children) {
      const child = state.agents[childId];
      if (!child) continue;
      const childTail = readAgentLogTail(child, 15);
      logSections.push(`  --- Child: ${child.name} (${child.cls}) [${child.status}] ---`);
      logSections.push(childTail);
    }
    logSections.push('');
  }

  // Read current guide if it exists
  const guidePath = getParentingGuidePath();
  let currentGuide = '';
  try {
    if (fs.existsSync(guidePath)) {
      currentGuide = fs.readFileSync(guidePath, 'utf-8');
    }
  } catch { }

  try {
    const userContent = [
      'Current coordination logs:',
      logSections.join('\n'),
    ];
    if (currentGuide) {
      userContent.push('', 'Current parenting guide:', currentGuide);
    }

    const response = await getClient().messages.create({
      model: CONFIG.claudeModel,
      max_tokens: 1024,
      system: PARENTING_REVIEW_PROMPT,
      messages: [{
        role: 'user',
        content: userContent.join('\n'),
      }],
    });

    const text = response.content[0]?.type === 'text' ? response.content[0].text : '';
    if (text.trim()) {
      fs.writeFileSync(guidePath, text.trim() + '\n', 'utf-8');
      console.log(`[Overseer] Updated parenting guide at ${guidePath}`);
    }
  } catch (err: any) {
    console.error('[Overseer] Parenting review failed:', err.message);
  }
}

export function startOverseerParentingReview(
  manager: AgentManager,
  broadcast: (msg: any) => void
): void {
  if (parentingReviewInterval) return;

  const INTERVAL = 15 * 60 * 1000; // 15 minutes

  // Initial run after 30s delay
  setTimeout(() => {
    reviewParentingAndUpdateGuide(manager, broadcast).catch(err => {
      console.error('[Overseer] Initial parenting review error:', err);
    });
  }, 30_000);

  parentingReviewInterval = setInterval(() => {
    reviewParentingAndUpdateGuide(manager, broadcast).catch(err => {
      console.error('[Overseer] Parenting review interval error:', err);
    });
  }, INTERVAL);

  console.log('[Overseer] Parenting guide reviews enabled (every 15 minutes)');
}

export function stopOverseerParentingReview(): void {
  if (parentingReviewInterval) {
    clearInterval(parentingReviewInterval);
    parentingReviewInterval = null;
  }
}

// ===== Response Parsers =====

function parseReviewResponse(text: string): { verdict: string; note: string } {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        verdict: parsed.verdict || 'flagged',
        note: parsed.note || 'Review completed.',
      };
    }
  } catch { }

  if (text.toLowerCase().includes('reject')) {
    return { verdict: 'rejected', note: text.slice(0, 200) };
  }
  if (text.toLowerCase().includes('flag') || text.toLowerCase().includes('concern')) {
    return { verdict: 'flagged', note: text.slice(0, 200) };
  }
  return { verdict: 'approved', note: text.slice(0, 200) || 'Review completed.' };
}

function parseTrapResponse(text: string): { trapped: boolean; reason: string | null } {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        trapped: parsed.trapped === true,
        reason: parsed.reason || null,
      };
    }
  } catch { }

  // Fallback
  const isTrapped = text.toLowerCase().includes('trapped') && text.toLowerCase().includes('true');
  return { trapped: isTrapped, reason: isTrapped ? text.slice(0, 200) : null };
}
