import http from 'http';
import fs from 'fs';
import path from 'path';
import { CONFIG, validateConfig } from './config';

// Debug log to file (avoids stdout buffering issues when piped)
const LOG_FILE = path.resolve(__dirname, '..', 'debug.log');
fs.writeFileSync(LOG_FILE, `[${new Date().toISOString()}] Server starting\n`);
const origLog = console.log;
console.log = (...args: any[]) => {
  const msg = args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
  origLog(...args);
  fs.appendFileSync(LOG_FILE, `${msg}\n`);
};
import { loadState, saveState } from './state';
import { AgentManager } from './agent/manager';
import { createHttpServer } from './server/http';
import { createWebSocketServer } from './server/websocket';
import { startOverseerTrapCheck, stopOverseerTrapCheck, startOverseerParentingReview, stopOverseerParentingReview } from './overseer';
import { initLogDirectories, ensureAgentLog } from './agent/logs';
import { getState } from './state';

console.log('');
console.log('  ╔═══════════════════════════════════════╗');
console.log('  ║   🏰 CODERS GUILD — Agent Orchestrator ║');
console.log('  ║           v0.2  —  Starting...         ║');
console.log('  ╚═══════════════════════════════════════╝');
console.log('');

// Validate
validateConfig();

// Ensure workspace exists
if (!fs.existsSync(CONFIG.workspaceRoot)) {
  fs.mkdirSync(CONFIG.workspaceRoot, { recursive: true });
  console.log(`[Init] Created workspace at ${CONFIG.workspaceRoot}`);
}

// Init log directories
initLogDirectories();

// Load persisted state
loadState();

// Backfill log files for existing agents
const existingState = getState();
for (const agent of Object.values(existingState.agents)) {
  ensureAgentLog(agent);
}

// Create components
const manager = new AgentManager();
const app = createHttpServer();
const server = http.createServer(app);
const wss = createWebSocketServer(server, manager);

// Start Overseer trap checks (reviews active agents every 5 min)
startOverseerTrapCheck(manager, (msg) => {
  const WebSocket = require('ws');
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(msg));
    }
  }
});

// Start Overseer parenting guide reviews (every 15 min, parent agents only)
startOverseerParentingReview(manager, (msg) => {
  const WebSocket = require('ws');
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(msg));
    }
  }
});

// Start
server.listen(CONFIG.port, () => {
  console.log(`[Server] HTTP + WS listening on http://localhost:${CONFIG.port}`);
  console.log(`[Server] Workspace: ${CONFIG.workspaceRoot}`);
  console.log(`[Server] Model: ${CONFIG.claudeModel}`);
  console.log('');
  console.log('  Open http://localhost:' + CONFIG.port + ' to enter the Guild');
  console.log('');
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n[Shutdown] Saving state...');
  stopOverseerTrapCheck();
  stopOverseerParentingReview();
  saveState();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n[Shutdown] Saving state...');
  stopOverseerTrapCheck();
  stopOverseerParentingReview();
  saveState();
  process.exit(0);
});
