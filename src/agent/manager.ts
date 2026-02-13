import { EventEmitter } from 'events';
import { Agent, AgentConfig, AgentStatus, OutputLine } from '../types';
import { AgentWorker } from './worker';
import { getState, setAgent, removeAgent, getAgent, recalcTotalXp } from '../state';
import { CONFIG } from '../config';
import { seedAgentLog, appendAgentLog, updateGuildBoard } from './logs';

export interface ManagerEvents {
  agentAdded: (agent: Agent) => void;
  agentUpdated: (agent: Agent) => void;
  agentRemoved: (agentId: string) => void;
  agentOutput: (agentId: string, line: OutputLine) => void;
  fileChanged: (agentId: string, toolName: string, diff: string, description: string) => void;
  xpAwarded: (agentId: string, amount: number, totalXp: number) => void;
}

export class AgentManager extends EventEmitter {
  private workers = new Map<string, AgentWorker>();

  createAgent(config: AgentConfig): Agent {
    const id = 'a' + Math.random().toString(36).slice(2, 9);

    const agent: Agent = {
      id,
      name: config.name,
      race: config.race,
      gender: config.gender,
      cls: config.cls,
      status: 'idle',
      task: config.task || 'Awaiting orders...',
      xp: 0,
      parentId: config.parentId || null,
      children: [],
      inventory: [],
      location: 'party',
      createdAt: Date.now(),
    };

    // Register parent-child relationship
    if (agent.parentId) {
      const parent = getAgent(agent.parentId);
      if (parent) {
        parent.children.push(agent.id);
        setAgent(parent);
      }
    }

    setAgent(agent);
    seedAgentLog(agent);
    recalcTotalXp();
    this.emit('agentAdded', agent);
    // Notify client about updated parent so child appears in the sidebar
    if (agent.parentId) {
      const parent = getAgent(agent.parentId);
      if (parent) this.emit('agentUpdated', parent);
    }
    updateGuildBoard();

    // Always start a worker — initializes the CLI session so the agent is ready
    // If a real task is provided, it becomes the first prompt; otherwise just a greeting
    const hasTask = !!(config.task && config.task !== 'Awaiting orders...');
    console.log(`[Manager] createAgent: task="${(config.task || '').slice(0, 60)}", hasTask=${hasTask}`);
    this.startWorker(agent, hasTask ? config.task : undefined);

    return agent;
  }

  banishAgent(agentId: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    // Stop worker
    const worker = this.workers.get(agentId);
    if (worker) {
      worker.stop();
      this.workers.delete(agentId);
    }

    // Recursively banish children
    for (const childId of agent.children) {
      this.banishAgent(childId);
    }

    appendAgentLog(agent, 'Banished from the guild');
    removeAgent(agentId);
    recalcTotalXp();
    this.emit('agentRemoved', agentId);
    updateGuildBoard();
    return true;
  }

  pauseAgent(agentId: string): boolean {
    const worker = this.workers.get(agentId);
    const agent = getAgent(agentId);
    if (!worker || !agent) return false;

    worker.pause();
    agent.status = 'paused';
    setAgent(agent);
    this.emit('agentUpdated', agent);
    return true;
  }

  resumeAgent(agentId: string): boolean {
    const worker = this.workers.get(agentId);
    const agent = getAgent(agentId);
    if (!worker || !agent) return false;

    worker.resume();
    agent.status = 'running';
    setAgent(agent);
    this.emit('agentUpdated', agent);
    return true;
  }

  restartAgent(agentId: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    // Stop existing worker
    const existing = this.workers.get(agentId);
    if (existing) {
      existing.stop();
      this.workers.delete(agentId);
    }

    // Start fresh
    this.startWorker(agent);
    return true;
  }

  renameAgent(agentId: string, name: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    agent.name = name;
    setAgent(agent);
    this.emit('agentUpdated', agent);
    return true;
  }

  assignTask(agentId: string, task: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    agent.task = task;
    setAgent(agent);
    appendAgentLog(agent, `Task assigned: ${task.slice(0, 120)}`);

    const worker = this.workers.get(agentId);
    if (worker) {
      worker.sendMessage(task);
    } else {
      this.startWorker(agent, task);
    }

    this.emit('agentUpdated', agent);
    updateGuildBoard();
    return true;
  }

  sendMessage(agentId: string, message: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    const worker = this.workers.get(agentId);
    if (worker) {
      // Reuse existing worker (preserves sessionId for --resume)
      worker.sendMessage(message);
    } else {
      this.startWorker(agent, message);
    }
    return true;
  }

  addXp(agentId: string, amount: number): { newXp: number; levelUp: boolean; level: number } | null {
    const agent = getAgent(agentId);
    if (!agent) return null;

    const oldLevel = calcLevel(agent.xp).level;
    agent.xp += amount;
    const newLevel = calcLevel(agent.xp).level;

    setAgent(agent);
    recalcTotalXp();
    this.emit('agentUpdated', agent);

    return { newXp: agent.xp, levelUp: newLevel > oldLevel, level: newLevel };
  }

  moveToGuild(agentId: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    // Stop worker if running
    const worker = this.workers.get(agentId);
    if (worker) {
      worker.stop();
      this.workers.delete(agentId);
    }

    agent.location = 'guild';
    agent.status = 'idle';
    setAgent(agent);
    appendAgentLog(agent, 'Moved to guild hall (resting)');
    this.emit('agentUpdated', agent);
    updateGuildBoard();
    return true;
  }

  moveToParty(agentId: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    agent.location = 'party';
    setAgent(agent);
    appendAgentLog(agent, 'Returned to active party');
    this.emit('agentUpdated', agent);
    updateGuildBoard();
    return true;
  }

  broadcastMessage(message: string): string[] {
    const state = getState();
    const sent: string[] = [];
    for (const agent of Object.values(state.agents)) {
      if (agent.status === 'running' || agent.status === 'idle') {
        this.sendMessage(agent.id, message);
        sent.push(agent.name);
      }
    }
    return sent;
  }

  broadcastPause(): string[] {
    const state = getState();
    const paused: string[] = [];
    for (const agent of Object.values(state.agents)) {
      if (agent.status === 'running') {
        this.pauseAgent(agent.id);
        paused.push(agent.name);
      }
    }
    return paused;
  }

  broadcastResume(): string[] {
    const state = getState();
    const resumed: string[] = [];
    for (const agent of Object.values(state.agents)) {
      if (agent.status === 'paused' || agent.status === 'trapped' || agent.status === 'needs_input') {
        this.resumeAgent(agent.id);
        resumed.push(agent.name);
      }
    }
    return resumed;
  }

  addInventory(agentId: string, path: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;
    if (!agent.inventory.includes(path)) {
      agent.inventory.push(path);
      setAgent(agent);
      this.emit('agentUpdated', agent);
    }
    return true;
  }

  removeInventory(agentId: string, path: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;
    agent.inventory = agent.inventory.filter(p => p !== path);
    setAgent(agent);
    this.emit('agentUpdated', agent);
    return true;
  }

  getRunningCount(): number {
    return Array.from(this.workers.values()).filter(w => w.isRunning).length;
  }

  trapAgent(agentId: string, reason: string): boolean {
    const agent = getAgent(agentId);
    if (!agent) return false;

    const worker = this.workers.get(agentId);
    if (worker) worker.stop();

    agent.status = 'trapped';
    setAgent(agent);
    appendAgentLog(agent, `TRAPPED: ${reason}`);
    this.emit('agentOutput', agentId, {
      type: 'warning',
      text: `🪤 ${agent.name} may be caught in a trap: ${reason}`,
      timestamp: Date.now(),
    });
    this.emit('agentUpdated', agent);
    updateGuildBoard();
    return true;
  }

  getWorkerOutput(agentId: string): string[] | null {
    const worker = this.workers.get(agentId);
    if (!worker) return null;
    return worker.getRecentOutput();
  }

  private startWorker(agent: Agent, initialMessage?: string): void {
    console.log(`[Manager] startWorker called for ${agent.name} (${agent.id}), running=${this.getRunningCount()}/${CONFIG.maxConcurrentAgents}`);
    if (this.getRunningCount() >= CONFIG.maxConcurrentAgents) {
      agent.status = 'awaiting';
      setAgent(agent);
      this.emit('agentUpdated', agent);
      this.emit('agentOutput', agent.id, {
        type: 'warning',
        text: `Waiting for agent slot (${CONFIG.maxConcurrentAgents} concurrent max)`,
        timestamp: Date.now(),
      });
      return;
    }

    const worker = new AgentWorker(agent);

    worker.on('output', (id: string, line: OutputLine) => {
      this.emit('agentOutput', id, line);
    });

    worker.on('statusChange', (id: string, status: AgentStatus) => {
      const a = getAgent(id);
      if (a) {
        const previousStatus = a.status;
        a.status = status;
        setAgent(a);
        this.emit('agentUpdated', a);
        appendAgentLog(a, `Status: ${previousStatus} → ${status}`);
        updateGuildBoard();

        // Award XP on turn completion (running -> idle or needs_input)
        if (previousStatus === 'running' && (status === 'idle' || status === 'needs_input')) {
          const state = getState();
          const xpAmount = state.config.xpTurnComplete || 5;
          const xpResult = this.addXp(id, xpAmount);
          if (xpResult) {
            this.emit('xpAwarded', id, xpAmount, xpResult.newXp);
            this.emit('agentOutput', id, {
              type: 'xp',
              text: `+${xpAmount} XP (turn completed)`,
              timestamp: Date.now(),
            });
            appendAgentLog(a, `+${xpAmount} XP (turn completed, total: ${xpResult.newXp})`);
          }
        }
      }
    });

    worker.on('fileChanged', (id: string, toolName: string, diff: string, description: string) => {
      this.emit('fileChanged', id, toolName, diff, description);
    });

    worker.on('done', (id: string) => {
      // Check if any agents are awaiting a slot
      const state = getState();
      for (const a of Object.values(state.agents)) {
        if (a.status === 'awaiting') {
          this.startWorker(a);
          break;
        }
      }
    });

    this.workers.set(agent.id, worker);
    worker.start(initialMessage);
  }
}

function calcLevel(xp: number): { level: number; current: number; needed: number } {
  let level = 1, remaining = xp;
  while (remaining >= level * 100 && level < 50) {
    remaining -= level * 100;
    level++;
  }
  return { level, current: remaining, needed: level * 100 };
}
