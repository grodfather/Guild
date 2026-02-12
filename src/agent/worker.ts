import { spawn, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { CONFIG } from '../config';
import { Agent, OutputLine, OutputLineType } from '../types';
import { buildSystemPromptAppend, buildQuestPrompt } from './prompts';

export interface WorkerEvents {
  output: (agentId: string, line: OutputLine) => void;
  statusChange: (agentId: string, status: Agent['status']) => void;
  fileChanged: (agentId: string, toolName: string, diff: string, description: string) => void;
  done: (agentId: string) => void;
}

export class AgentWorker extends EventEmitter {
  private process: ChildProcess | null = null;
  private sessionId: string | null = null;
  private agent: Agent;
  private running = false;
  private _recentLines: string[] = [];
  private lineBuffer = '';
  private pendingMessage: string | null = null;
  private pendingFileChange: { toolName: string; description: string } | null = null;

  constructor(agent: Agent) {
    super();
    this.agent = agent;
  }

  get agentId(): string { return this.agent.id; }
  get isRunning(): boolean { return this.running; }

  getRecentOutput(): string[] {
    return this._recentLines.slice(-20);
  }

  private emitOutput(type: OutputLineType, text: string): void {
    this._recentLines.push(`[${type}] ${text}`);
    if (this._recentLines.length > 100) this._recentLines = this._recentLines.slice(-80);
    this.emit('output', this.agent.id, { type, text, timestamp: Date.now() });
  }

  async start(initialMessage?: string): Promise<void> {
    console.log(`[Worker:${this.agent.name}] start() called, running=${this.running}`);
    if (this.running) return;
    this.running = true;

    this.emitOutput('system', `Agent ${this.agent.name} joined the guild`);
    this.emit('statusChange', this.agent.id, 'running');

    const systemAppend = buildSystemPromptAppend(this.agent);

    if (initialMessage) {
      // Start with a specific task/message
      this.emitOutput('info', `Quest: ${initialMessage}`);
      this.spawnClaude(initialMessage, systemAppend, null);
    } else {
      // Initialize session only — agent will be ready for first message via --resume
      const greeting = `You have been summoned to the Coders Guild as ${this.agent.name}. Introduce yourself briefly (1-2 sentences about your specialty) and await instructions from the Guild Master.`;
      this.emitOutput('info', `${this.agent.name} enters the guild...`);
      this.spawnClaude(greeting, systemAppend, null);
    }
  }

  async sendMessage(message: string): Promise<void> {
    console.log(`[Worker:${this.agent.name}] sendMessage called, running=${this.running}, sessionId=${this.sessionId}`);
    this.emitOutput('prompt', message);

    if (this.running) {
      // Agent is busy — queue this message for when the current turn finishes
      console.log(`[Worker:${this.agent.name}] agent busy, queuing message`);
      this.emitOutput('info', 'Agent is busy — message queued for next turn');
      this.pendingMessage = message;
      return;
    }

    if (!this.sessionId) {
      // No session yet — start fresh with this message as the task
      console.log(`[Worker:${this.agent.name}] no session, starting fresh`);
      this.agent.task = message;
      await this.start(message);
      return;
    }

    // Agent is idle with an existing session — resume with the new message
    console.log(`[Worker:${this.agent.name}] resuming session ${this.sessionId}`);
    this.emitOutput('info', `${this.agent.name} is thinking...`);
    this.running = true;
    this.emit('statusChange', this.agent.id, 'running');
    const systemAppend = buildSystemPromptAppend(this.agent);
    this.spawnClaude(message, systemAppend, this.sessionId);
  }

  pause(): void {
    this.killProcess();
    this.emit('statusChange', this.agent.id, 'paused');
    this.emitOutput('warning', 'Agent paused by Guild Master');
  }

  resume(): void {
    if (!this.sessionId) {
      this.emitOutput('warning', 'No session to resume — assign a new task');
      return;
    }

    this.running = true;
    this.emit('statusChange', this.agent.id, 'running');
    this.emitOutput('info', 'Agent resumed');
    const systemAppend = buildSystemPromptAppend(this.agent);
    this.spawnClaude('Continue your previous task.', systemAppend, this.sessionId);
  }

  stop(): void {
    this.killProcess();
    this.running = false;
    this.pendingMessage = null;
  }

  private killProcess(): void {
    if (this.process) {
      try {
        this.process.kill('SIGTERM');
      } catch {
        // Already dead
      }
      this.process = null;
    }
    this.running = false;
    this.lineBuffer = '';
  }

  private spawnClaude(prompt: string, systemAppend: string, resumeSessionId: string | null): void {
    const args = [
      '-p', prompt,
      '--output-format', 'stream-json',
      '--verbose',
      '--dangerously-skip-permissions',
      '--model', CONFIG.agentModel,
      '--append-system-prompt', systemAppend,
    ];

    if (resumeSessionId) {
      args.push('--resume', resumeSessionId);
    }

    console.log(`[Worker:${this.agent.name}] spawning CLI (model: ${CONFIG.agentModel})${resumeSessionId ? ' [resuming session]' : ''}`);

    const child = spawn(CONFIG.claudeCliPath, args, {
      cwd: CONFIG.workspaceRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: CONFIG.anthropicApiKey,
      },
      shell: false,
    });

    this.process = child;
    this.lineBuffer = '';

    child.stdout?.on('data', (data: Buffer) => {
      const chunk = data.toString('utf-8');
      console.log(`[Worker:${this.agent.name}] stdout chunk (${chunk.length} bytes)`);
      this.lineBuffer += chunk;
      const lines = this.lineBuffer.split('\n');
      // Keep the last incomplete line in the buffer
      this.lineBuffer = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) {
          this.handleStreamLine(line.trim());
        }
      }
    });

    child.stderr?.on('data', (data: Buffer) => {
      const text = data.toString('utf-8').trim();
      console.log(`[Worker:${this.agent.name}] stderr: ${text.slice(0, 200)}`);
      if (text) {
        this.emitOutput('warning', text);
      }
    });

    child.on('error', (err: Error) => {
      console.log(`[Worker:${this.agent.name}] spawn error: ${err.message}`);
      this.emitOutput('error', `Failed to spawn Claude CLI: ${err.message}`);
      this.emit('statusChange', this.agent.id, 'error');
      this.running = false;
      this.process = null;
      this.emit('done', this.agent.id);
    });

    child.on('close', (code: number | null, signal: string | null) => {
      console.log(`[Worker:${this.agent.name}] process closed (code=${code}, signal=${signal})`);
      // Flush remaining buffer
      if (this.lineBuffer.trim()) {
        this.handleStreamLine(this.lineBuffer.trim());
        this.lineBuffer = '';
      }
      this.process = null;
      const wasRunning = this.running;
      this.running = false;
      if (wasRunning && code !== 0 && code !== null) {
        this.emitOutput('error', `Claude CLI exited with code ${code}`);
        this.emit('statusChange', this.agent.id, 'error');
      }
      this.emit('done', this.agent.id);

      // If there's a queued message, send it now
      if (this.pendingMessage) {
        const msg = this.pendingMessage;
        this.pendingMessage = null;
        console.log(`[Worker:${this.agent.name}] processing queued message`);
        this.sendMessage(msg);
      }
    });
  }

  private handleStreamLine(line: string): void {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      // Not JSON — emit as raw output
      console.log(`[Worker:${this.agent.name}] non-JSON line: ${line.slice(0, 200)}`);
      this.emitOutput('output', line);
      return;
    }

    console.log(`[Worker:${this.agent.name}] event: type=${event.type} subtype=${event.subtype || ''}`);

    switch (event.type) {
      case 'system':
        if (event.subtype === 'init' && event.session_id) {
          this.sessionId = event.session_id;
          console.log(`[Worker:${this.agent.name}] session: ${event.session_id}`);
        }
        break;

      case 'assistant':
        this.handleAssistantMessage(event);
        break;

      case 'user':
        this.handleToolResult(event);
        break;

      case 'result':
        this.handleResult(event);
        break;
    }
  }

  private handleAssistantMessage(event: any): void {
    const content = event.message?.content;
    if (!Array.isArray(content)) return;

    for (const block of content) {
      if (block.type === 'text' && block.text) {
        const lines = block.text.split('\n');
        for (const line of lines) {
          if (line.trim()) {
            this.emitOutput('output', line);
          }
        }
      } else if (block.type === 'tool_use') {
        const toolName = block.name || 'unknown';
        const inputSummary = summarizeToolInput(toolName, block.input);
        this.emitOutput('command', `${toolName}(${inputSummary})`);

        // Detect file-changing tools for overseer review
        if (toolName === 'Write' || toolName === 'Edit') {
          const filePath = block.input?.file_path || block.input?.path || 'unknown';
          const description = `${toolName}: ${filePath}`;
          this.pendingFileChange = { toolName, description };
        }
      }
    }
  }

  private handleToolResult(event: any): void {
    const content = event.message?.content;
    if (!Array.isArray(content)) return;

    for (const block of content) {
      if (block.type === 'tool_result') {
        const isError = block.is_error === true;
        if (isError) {
          const errorText = typeof block.content === 'string'
            ? block.content
            : 'Tool error';
          this.emitOutput('error', errorText.slice(0, 300));
        } else {
          this.emitOutput('success', 'Tool completed');
        }

        // If we had a pending file change, emit it for the overseer
        if (this.pendingFileChange && !isError) {
          const stdout = event.tool_use_result?.stdout || '';
          const diff = stdout.slice(0, 3000) || `[File changed by ${this.pendingFileChange.toolName}]`;
          this.emit('fileChanged', this.agent.id,
            this.pendingFileChange.toolName,
            diff,
            this.pendingFileChange.description
          );
          this.pendingFileChange = null;
        }
      }
    }

    // Also show stdout/stderr from tool_use_result if present
    if (event.tool_use_result) {
      const { stdout, stderr } = event.tool_use_result;
      if (stdout) {
        const display = stdout.length > 300 ? stdout.slice(0, 300) + '...' : stdout;
        this.emitOutput('output', display);
      }
      if (stderr) {
        const display = stderr.length > 300 ? stderr.slice(0, 300) + '...' : stderr;
        this.emitOutput('warning', display);
      }
    }
  }

  private detectNeedsInput(): boolean {
    const recent = this._recentLines.slice(-5);
    for (const line of recent) {
      if (line.includes('QUESTION:') || line.includes('NEEDS INPUT:')) return true;
    }
    // Check if the last meaningful output line ends with ?
    for (let i = recent.length - 1; i >= 0; i--) {
      const text = recent[i].replace(/^\[[^\]]+\]\s*/, '').trim();
      if (text.length > 0) {
        return text.endsWith('?');
      }
    }
    return false;
  }

  private handleResult(event: any): void {
    if (event.subtype === 'success') {
      const cost = event.total_cost_usd ? ` · $${event.total_cost_usd.toFixed(4)}` : '';
      const duration = event.duration_ms ? ` · ${(event.duration_ms / 1000).toFixed(1)}s` : '';
      console.log(`[Worker:${this.agent.name}] result: duration=${event.duration_ms}ms api=${event.duration_api_ms}ms cost=$${event.total_cost_usd}`);
      this.emitOutput('success', `Done${duration}${cost}`);
      const nextStatus = this.detectNeedsInput() ? 'needs_input' : 'idle';
      this.emit('statusChange', this.agent.id, nextStatus);
    } else {
      const errorMsg = event.result || 'unknown error';
      console.log(`[Worker:${this.agent.name}] result error: ${errorMsg}`);
      this.emitOutput('error', `Agent error: ${errorMsg}`);
      this.emit('statusChange', this.agent.id, 'error');
    }
    this.running = false;
  }
}

function summarizeToolInput(toolName: string, input: any): string {
  if (!input || typeof input !== 'object') return '';
  if (input.file_path) return input.file_path;
  if (input.command) return input.command.slice(0, 80);
  if (input.pattern) return input.pattern;
  if (input.path) return input.path;
  if (input.query) return input.query.slice(0, 80);
  return JSON.stringify(input).slice(0, 80);
}
