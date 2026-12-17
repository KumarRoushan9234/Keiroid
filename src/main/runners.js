// Runs the agent picked in the Ask panel: an installed command-line agent, or a model with Keiroid's tools.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  RUNNERS, claudeMcpConfig, claudeRunArgs, codexRunArgs, isLocalModel, openCodeConfig, openCodeRunArgs, parseClaude, parseCodex,
  parseOpenCode, shimTarget,
} from '../shared/runners.js';
import * as ai from './ai.js';

/** @typedef {import('../shared/runners.js').RunEvent} RunEvent */
/** @typedef {import('../shared/runners.js').RunnerId} RunnerId */
/** @typedef {import('../shared/runners.js').Bridge} Bridge */

const MAX_LINE = 2_000_000;
const MAX_STDERR = 2000;

/** A program on PATH as something spawn() runs without a shell, or null. @param {string} name @returns {{ command: string, args: string[], env: Record<string, string> } | null} */
export function findProgram(name, env = process.env, platform = process.platform) {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    if (platform !== 'win32') {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) return { command: file, args: [], env: {} };
      continue;
    }
    const exe = path.join(dir, `${name}.exe`);
    if (fs.existsSync(exe)) return { command: exe, args: [], env: {} };
    const cmd = path.join(dir, `${name}.cmd`);
    if (!fs.existsSync(cmd)) continue;
    const target = shimTarget(fs.readFileSync(cmd, 'utf8'), dir);
    if (!target || !fs.existsSync(target)) continue;
    // A script runs on our own executable as Node, which installed builds always have.
    return /\.exe$/i.test(target) ? { command: target, args: [], env: {} } : { command: process.execPath, args: [target], env: { ELECTRON_RUN_AS_NODE: '1' } };
  }
  return null;
}

/** Stop a program and everything it started. @param {import('node:child_process').ChildProcess} child */
function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
  else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill();
    }
  }
}

/**
 * Run one command-line agent: the task on stdin, one JSON object per line out. Always ends with a done or error event
 * (nothing after a stop).
 * @param {{ command: string, args: string[], input: string, env: NodeJS.ProcessEnv, cwd: string, signal: AbortSignal,
 *   parse: (m: any) => RunEvent[], onEvent: (e: RunEvent) => void }} run @returns {Promise<void>}
 */
export function runCli({ command, args, input, env, cwd, signal, parse, onEvent }) {
  return new Promise((resolve) => {
    let ended = false;
    let buffer = '';
    let stderr = '';
    /** @param {RunEvent} event */
    const emit = (event) => {
      if (signal.aborted || ended) return;
      if (event.type === 'done' || event.type === 'error') ended = true;
      onEvent(event);
    };
    /** @param {string} line */
    const read = (line) => {
      if (!line.startsWith('{')) return;
      try {
        for (const event of parse(JSON.parse(line))) emit(event);
      } catch {
        // a line that isn't JSON is the program talking to a terminal
      }
    };
    const child = spawn(command, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32' });
    const stop = () => killTree(child);
    signal.addEventListener('abort', stop, { once: true });
    const finish = () => {
      signal.removeEventListener('abort', stop);
      resolve();
    };
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      if (buffer.length > MAX_LINE) buffer = '';
      for (const line of lines) read(line.trim());
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr = (stderr + chunk).slice(-MAX_STDERR)));
    child.on('error', (error) => {
      emit({ type: 'error', message: `Could not start it: ${error.message}` });
      finish();
    });
    child.on('close', (code) => {
      read(buffer.trim());
      emit(code === 0 ? { type: 'done' } : { type: 'error', message: stderr.trim().split('\n').slice(-3).join('\n') || `It stopped with code ${code}` });
      finish();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** How many conversations may work at the same time. */
export const MAX_RUNS = 4;

export class Runners {
  /**
   * @param {{ store: import('./store.js').Store, agents: import('./agents.js').Agents, bridge: Bridge, dir: string }} deps
   *   bridge: the stdio command that connects to this Keiroid. dir: where the command-line agents run (an empty folder).
   */
  constructor({ store, agents, bridge, dir }) {
    this.store = store;
    this.agents = agents;
    this.bridge = bridge;
    this.dir = dir;
    /** @type {Map<string, ai.Conversation>} a model's history per chat (memory only) */
    this.conversations = new Map();
    /** @type {Map<string, AbortController>} chats working now */
    this.active = new Map();
  }

  /** The choices for the panel: the model, and the command-line agents installed here. */
  list() {
    const { aiModel } = this.store.settings;
    return RUNNERS.filter((r) => r.id === 'model' || findProgram(r.program)).map((r) => ({ id: r.id, name: r.id === 'model' ? aiModel : r.name }));
  }

  /** @param {string} chat */
  running(chat) {
    return this.active.has(chat);
  }

  /** Stop one chat, or all of them. @param {string} [chat] */
  stop(chat) {
    for (const [id, controller] of this.active) if (!chat || id === chat) controller.abort();
  }

  /** @param {string} chat */
  forget(chat) {
    this.stop(chat);
    this.conversations.delete(chat);
  }

  /**
   * @param {{ chat: string, id: RunnerId, task: string, session?: string, page: { url: string, text: string } | null, onEvent: (e: RunEvent) => void }} run
   *   session: the command-line agent's conversation to continue. A 'session' event reports the new one.
   */
  async run({ chat, id, task, session, page, onEvent }) {
    if (this.active.has(chat)) throw new Error('This chat is still working.');
    if (this.active.size >= MAX_RUNS) throw new Error(`${MAX_RUNS} chats are already working. Stop one first.`);
    const controller = new AbortController();
    this.active.set(chat, controller);
    try {
      if (!this.store.settings.agentsEnabled || this.agents.paused) throw new Error('Agents are off or paused. Turn them on in Settings, Agents & MCP.');
      if (id === 'model') await this.runModel(chat, task, page, controller.signal, onEvent);
      else await this.runProgram(id, task, session, page, controller.signal, onEvent);
    } catch (error) {
      if (!controller.signal.aborted) onEvent({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      this.active.delete(chat);
    }
  }

  /** @param {RunnerId} id @param {string} task @param {string | undefined} session @param {{ url: string, text: string } | null} page @param {AbortSignal} signal @param {(e: RunEvent) => void} onEvent */
  async runProgram(id, task, session, page, signal, onEvent) {
    const runner = RUNNERS.find((r) => r.id === id);
    const program = runner && 'program' in runner ? findProgram(runner.program) : null;
    if (!runner || !program) throw new Error('That agent is not installed.');
    if (!this.agents.url) await this.agents.start();
    fs.mkdirSync(this.dir, { recursive: true });
    const env = { ...process.env, ...program.env };
    // Keiroid may itself have been started from inside an agent's terminal.
    delete env.CLAUDECODE;
    delete env.CLAUDE_CODE_ENTRYPOINT;
    let args;
    let parse;
    if (id === 'claude-code') {
      const config = path.join(this.dir, 'claude-mcp.json');
      fs.writeFileSync(config, JSON.stringify(claudeMcpConfig(this.bridge)));
      args = claudeRunArgs(config, session, this.store.settings.claudeModel);
      parse = parseClaude;
    } else if (id === 'opencode') {
      env.OPENCODE_CONFIG_CONTENT = JSON.stringify(openCodeConfig(this.bridge));
      args = openCodeRunArgs(session);
      parse = parseOpenCode;
    } else {
      args = codexRunArgs(this.bridge, session);
      parse = parseCodex;
    }
    await runCli({
      command: program.command, args: [...program.args, ...args], input: page ? ai.withPageText(page, task) : task,
      env, cwd: this.dir, signal, parse, onEvent,
    });
  }

  /** @param {string} chat @param {string} task @param {{ url: string, text: string } | null} page @param {AbortSignal} signal @param {(e: RunEvent) => void} onEvent */
  async runModel(chat, task, page, signal, onEvent) {
    const conversation = this.conversations.get(chat) ?? ai.newConversation();
    this.conversations.set(chat, conversation);
    const settings = this.store.settings;
    const key = this.store.secret(settings.aiProvider === 'anthropic' ? 'anthropicKey' : 'openaiKey');
    // A model on this computer is easier to talk into things by page text: it never gets full control.
    const server = this.agents.buildServer({ restricted: isLocalModel(settings) });
    const client = new Client({ name: 'keiro-ask', version: '1.0.0' });
    const [mine, theirs] = InMemoryTransport.createLinkedPair();
    await server.connect(theirs);
    await client.connect(mine);
    try {
      const { tools } = await client.listTools();
      await ai.converse({
        settings, key, signal, onEvent, conversation, task, page, tools,
        callTool: async (name, args) => /** @type {any} */ (await client.callTool({ name, arguments: args }, undefined, { signal, timeout: 200_000 })),
      });
      onEvent({ type: 'done' });
    } finally {
      await client.close();
    }
  }
}
