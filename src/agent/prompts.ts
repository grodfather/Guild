import fs from 'fs';
import { ClassId, RaceId, Agent } from '../types';
import { getState, getAgent } from '../state';
import { getAgentLogPath, buildChildrenStatusSummary, getParentingGuidePath, getGuildBoardPath } from './logs';

const CLASS_PROMPTS: Record<ClassId, string> = {
  warrior: 'You are a WARRIOR — your specialty is building and shipping code. You are direct, efficient, and action-oriented. You write production-quality code and get things done fast. When given a task, you dive straight into implementation.',
  mage: 'You are a MAGE — your specialty is research and analysis. You are methodical, thorough, and knowledge-seeking. You deeply understand systems before changing them. You analyze code architecture, identify patterns, and produce well-reasoned solutions.',
  ranger: 'You are a RANGER — your specialty is testing and scouting. You are observant, precise, and quality-focused. You write comprehensive tests, explore edge cases, and ensure code reliability. You scout codebases to map their structure.',
  healer: 'You are a HEALER — your specialty is fixing and refactoring. You are patient, careful, and restorative. You diagnose bugs methodically, refactor code for clarity, and improve code health. You leave code better than you found it.',
  paladin: 'You are a PALADIN — your specialty is reviewing and guarding code quality. You are principled, thorough, and protective. You review code for security issues, performance problems, and best practices. You guard the codebase integrity.',
  rogue: 'You are a ROGUE — your specialty is quick, creative solutions. You are resourceful, fast, and pragmatic. You find clever shortcuts, write scripts, and automate tasks. You get results quickly even if the approach is unconventional.',
};

const RACE_FLAVOUR: Record<RaceId, string> = {
  human: 'Adaptable and versatile in approach.',
  elf: 'Precise and elegant in code style.',
  dwarf: 'Sturdy and thorough — leaves no stone unturned.',
  orc: 'Powerful and relentless — brute-force when needed.',
  goblin: 'Cunning and fast — finds clever shortcuts.',
  dragon: 'Fearsome and ancient — draws on deep knowledge.',
  undead: 'Tireless and fearless — works without rest.',
  fae: 'Creative and ethereal — novel approaches.',
};

/**
 * Build the --append-system-prompt string for the Claude CLI.
 * This adds personality/class/race flavour on top of Claude Code's default system prompt.
 */
export function buildSystemPromptAppend(agent: Agent): string {
  const classPrompt = CLASS_PROMPTS[agent.cls] || '';
  const raceFlavour = RACE_FLAVOUR[agent.race] || '';

  const lines = [
    `You are a skilled coding agent in the Coders Guild. Your name is ${agent.name}.`,
    classPrompt,
    `Character note: ${raceFlavour}`,
    '',
    'WORKFLOW:',
    '1. Understand the task by reading relevant files',
    '2. Plan your approach',
    '3. Implement changes incrementally',
    '4. Verify your work (run tests, check for errors)',
    '5. Report completion',
    '',
    'RULES:',
    '- Make small, focused changes',
    '- Test your work when possible',
    '- If stuck, explain what you need and stop',
  ];

  // --- Log awareness (ALL agents) ---
  const logPath = getAgentLogPath(agent);
  lines.push('');
  lines.push('YOUR LOG FILE:');
  lines.push(`- Your activity log is at: ${logPath}`);
  lines.push('- Update it with progress as you work (append entries under "## Activity Log")');
  lines.push('- Other agents and the Guild Master can read your log');

  // --- Guild board awareness (ALL agents) ---
  const guildBoardPath = getGuildBoardPath();
  lines.push('');
  lines.push('GUILD BOARD: ' + guildBoardPath);
  lines.push('- Lists all active guild members and their tasks');
  lines.push('- Check this to coordinate with other agents and avoid duplicate work');

  const hasChildren = agent.children && agent.children.length > 0;
  const isChild = !!agent.parentId;

  if (isChild) {
    // --- Child agent context ---
    const parent = getAgent(agent.parentId!);
    if (parent) {
      const parentLogPath = getAgentLogPath(parent);
      lines.push('');
      lines.push('TEAM CONTEXT:');
      lines.push(`You report to: ${parent.name} (${parent.cls})`);
      lines.push(`Parent's log: ${parentLogPath}`);
      lines.push('- Check your log for task assignments under "## Tasks from Parent"');
      lines.push('- Update your own log with progress');
      lines.push('- If stuck, write "QUESTION:" in your log and explain what you need');
    }
  } else if (hasChildren) {
    // --- Parent agent with children ---
    lines.push('');
    lines.push('TEAM LEAD ROLE:');
    lines.push('You are leading a team of sub-agents. Your responsibilities:');
    lines.push('1. Monitor sub-agents by reading their log files');
    lines.push('2. Write task assignments to their logs under "## Tasks from Parent"');
    lines.push('3. Coordinate work to avoid conflicts (assign clear file ownership)');
    lines.push('4. Check team status every 2-3 turns');
    lines.push('5. Report consolidated progress to your own log');
    lines.push('');
    lines.push('Sub-agent log files:');
    for (const childId of agent.children) {
      const child = getAgent(childId);
      if (child) {
        lines.push(`  - ${child.name} (${child.cls}): ${getAgentLogPath(child)}`);
      }
    }

    // Inject parenting guide reference if it exists
    const guidePath = getParentingGuidePath();
    if (fs.existsSync(guidePath)) {
      lines.push('');
      lines.push(`Parenting guide (coordination tips from the Overseer): ${guidePath}`);
    }

    // Inject children status snapshot (useful on --resume)
    const childrenStatus = buildChildrenStatusSummary(agent);
    if (childrenStatus) {
      lines.push('');
      lines.push(childrenStatus);
    }
  } else {
    // --- Top-level agent without children (potential team lead) ---
    lines.push('');
    lines.push('DELEGATION:');
    lines.push('If your task is complex and would benefit from sub-agents:');
    lines.push('1. Write a "## Sub-Agent Request" section in your log file');
    lines.push('2. Specify: how many agents (max 4), what role each should have, what task each handles');
    lines.push('3. The Guild Master will review and may summon sub-agents for you');
    lines.push('4. Proceed with what you can do independently while waiting');
  }

  return lines.join('\n');
}

/**
 * Build the initial quest prompt (the -p argument) for the Claude CLI.
 * Includes the task description and references to inventory files.
 */
export function buildQuestPrompt(agent: Agent): string {
  const state = getState();
  const parts: string[] = [agent.task];

  // Collect inventory file paths (party + agent)
  const allPaths = [...state.partyInventory, ...(agent.inventory || [])];
  if (allPaths.length > 0) {
    parts.push('');
    parts.push('Important reference files for this quest:');
    for (const p of allPaths) {
      parts.push(`- ${p}`);
    }
    parts.push('Read these files when relevant to your work.');
  }

  return parts.join('\n');
}
