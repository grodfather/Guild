import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

export const CONFIG = {
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  port: parseInt(process.env.PORT || '3000', 10),
  workspaceRoot: process.env.WORKSPACE_ROOT || path.resolve(__dirname, '..', 'workspace'),
  dataDir: path.resolve(__dirname, '..', 'data'),
  publicDir: path.resolve(__dirname, '..', 'public'),
  maxConcurrentAgents: parseInt(process.env.MAX_CONCURRENT_AGENTS || '5', 10),
  claudeModel: process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514',
  commandTimeout: parseInt(process.env.COMMAND_TIMEOUT || '30000', 10),
  agentModel: process.env.AGENT_MODEL || 'sonnet',
  claudeCliPath: process.env.CLAUDE_CLI_PATH || 'claude',
};

export function validateConfig(): void {
  if (!CONFIG.anthropicApiKey) {
    console.error('ERROR: ANTHROPIC_API_KEY not set. Copy .env.example to .env and set your key.');
    process.exit(1);
  }
}
