import { WebSocketServer, WebSocket } from 'ws';
import { Server } from 'http';
import { AgentManager } from '../agent/manager';
import { getState, updateConfig, addPartyInventory, removePartyInventory } from '../state';
import { reviewChange } from '../overseer';
import { ClientMessage, ServerMessage, OutputLine, Agent } from '../types';

export function createWebSocketServer(httpServer: Server, manager: AgentManager): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const clients = new Set<WebSocket>();

  // Heartbeat: ping all clients every 30s, terminate if no pong received
  const HEARTBEAT_INTERVAL = 30_000;
  const aliveMap = new WeakMap<WebSocket, boolean>();

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (aliveMap.get(client) === false) {
        // No pong received since last ping — connection is dead
        console.log('[WS] Terminating stale client (no pong)');
        client.terminate();
        clients.delete(client);
        continue;
      }
      aliveMap.set(client, false);
      client.ping();
    }
  }, HEARTBEAT_INTERVAL);

  wss.on('close', () => clearInterval(heartbeat));

  // In-memory output buffer per agent (survives page refreshes, not server restarts)
  const outputBuffers = new Map<string, OutputLine[]>();
  const MAX_BUFFER = 200;

  function broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  // Wire manager events to broadcasts
  manager.on('agentAdded', (agent: Agent) => {
    broadcast({ type: 'agent_added', agent });
  });

  manager.on('agentUpdated', (agent: Agent) => {
    broadcast({ type: 'agent_updated', agent });
  });

  manager.on('agentRemoved', (agentId: string) => {
    outputBuffers.delete(agentId);
    broadcast({ type: 'agent_removed', agentId });
  });

  manager.on('agentOutput', (agentId: string, line: OutputLine) => {
    // Buffer output for reconnecting clients
    if (!outputBuffers.has(agentId)) outputBuffers.set(agentId, []);
    const buf = outputBuffers.get(agentId)!;
    buf.push(line);
    if (buf.length > MAX_BUFFER) buf.splice(0, buf.length - MAX_BUFFER);
    broadcast({ type: 'agent_output', agentId, line });
  });

  manager.on('xpAwarded', (agentId: string, amount: number, totalXp: number) => {
    broadcast({ type: 'xp_gained', agentId, amount, totalXp, reason: 'Turn completed' });
  });

  manager.on('fileChanged', (agentId: string, toolName: string, diff: string, description: string) => {
    // Trigger overseer review asynchronously
    reviewChange(agentId, description, diff, manager, broadcast).catch(err => {
      console.error('[WS] Overseer review error:', err);
    });
  });

  wss.on('connection', (ws) => {
    clients.add(ws);
    aliveMap.set(ws, true);
    ws.on('pong', () => aliveMap.set(ws, true));
    console.log(`[WS] Client connected (${clients.size} total)`);

    // Send full state on connect
    ws.send(JSON.stringify({ type: 'state_sync', state: getState() } satisfies ServerMessage));

    // Replay buffered output for all agents so the client has history
    for (const [agentId, lines] of outputBuffers) {
      for (const line of lines) {
        ws.send(JSON.stringify({ type: 'agent_output', agentId, line } satisfies ServerMessage));
      }
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as ClientMessage;
        handleClientMessage(msg, manager, broadcast);
      } catch (err: any) {
        console.error('[WS] Bad message:', err.message);
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' } satisfies ServerMessage));
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      console.log(`[WS] Client disconnected (${clients.size} remaining)`);
    });
  });

  return wss;
}

function handleClientMessage(msg: ClientMessage, manager: AgentManager, broadcast: (msg: ServerMessage) => void): void {
  switch (msg.type) {
    case 'summon_agent': {
      const agent = manager.createAgent(msg.config);
      console.log(`[CMD] Summoned agent: ${agent.name} (${agent.id})`);
      break;
    }

    case 'banish_agent': {
      manager.banishAgent(msg.agentId);
      console.log(`[CMD] Banished agent: ${msg.agentId}`);
      break;
    }

    case 'move_to_guild': {
      manager.moveToGuild(msg.agentId);
      console.log(`[CMD] Moved to guild: ${msg.agentId}`);
      break;
    }

    case 'move_to_party': {
      manager.moveToParty(msg.agentId);
      console.log(`[CMD] Moved to party: ${msg.agentId}`);
      break;
    }

    case 'pause_agent': {
      manager.pauseAgent(msg.agentId);
      break;
    }

    case 'resume_agent': {
      manager.resumeAgent(msg.agentId);
      break;
    }

    case 'restart_agent': {
      manager.restartAgent(msg.agentId);
      break;
    }

    case 'rename_agent': {
      manager.renameAgent(msg.agentId, msg.name);
      break;
    }

    case 'assign_task': {
      manager.assignTask(msg.agentId, msg.task);
      break;
    }

    case 'send_message': {
      manager.sendMessage(msg.agentId, msg.message);
      break;
    }

    case 'broadcast_message': {
      const sent = manager.broadcastMessage(msg.message);
      console.log(`[CMD] Broadcast to ${sent.length} agents: ${msg.message.slice(0, 60)}`);
      break;
    }

    case 'broadcast_pause': {
      const paused = manager.broadcastPause();
      console.log(`[CMD] Broadcast pause: ${paused.length} agents paused`);
      break;
    }

    case 'broadcast_resume': {
      const resumed = manager.broadcastResume();
      console.log(`[CMD] Broadcast resume: ${resumed.length} agents resumed`);
      break;
    }

    case 'add_inventory': {
      manager.addInventory(msg.agentId, msg.path);
      break;
    }

    case 'remove_inventory': {
      manager.removeInventory(msg.agentId, msg.path);
      break;
    }

    case 'add_party_inventory': {
      addPartyInventory(msg.path);
      broadcast({ type: 'state_sync', state: getState() });
      break;
    }

    case 'remove_party_inventory': {
      removePartyInventory(msg.path);
      broadcast({ type: 'state_sync', state: getState() });
      break;
    }

    case 'update_config': {
      updateConfig(msg.config);
      const state = getState();
      broadcast({ type: 'config_updated', config: state.config });
      break;
    }

    case 'request_state': {
      broadcast({ type: 'state_sync', state: getState() });
      break;
    }
  }
}
