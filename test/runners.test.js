import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  claudeMcpConfig, claudeRunArgs, codexRunArgs, isLocalModel, openCodeConfig, openCodeRunArgs, parseClaude, parseCodex, parseOpenCode, shimTarget, toolDetail,
} from '../src/shared/runners.js';

const bridge = { command: 'C:\\Keiroid\\Keiroid.exe', args: ['C:\\Keiroid\\app.asar\\bin\\keiroid-mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };

test('runners: Claude Code output becomes events, with tool names read plainly', () => {
  assert.deepEqual(parseClaude({ type: 'system', subtype: 'init', session_id: 's-1' }), [{ type: 'session', id: 's-1' }]);
  assert.deepEqual(parseClaude({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } }), [{ type: 'text', text: 'hi' }]);
  assert.deepEqual(parseClaude({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u1', name: 'mcp__keiroid__open', input: { url: 'https://a.test' } }] } }),
    [{ type: 'tool', id: 'u1', name: 'open', detail: 'url=https://a.test' }]);
  assert.deepEqual(parseClaude({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', is_error: true }] } }), [{ type: 'tool-done', id: 'u1', ok: false }]);
  assert.deepEqual(parseClaude({ type: 'result', is_error: false }), [{ type: 'done' }]);
  assert.deepEqual(parseClaude({ type: 'result', is_error: true, result: 'no credit' }), [{ type: 'error', message: 'no credit' }]);
  assert.deepEqual(parseClaude({ type: 'rate_limit_event' }), []);
});

test('runners: OpenCode and Codex output becomes events', () => {
  assert.deepEqual(parseOpenCode({ type: 'step_start', sessionID: 'ses_1' }), [{ type: 'session', id: 'ses_1' }]);
  assert.deepEqual(parseOpenCode({ type: 'tool_use', part: { callID: 'c1', tool: 'keiroid_read', state: { status: 'completed', input: { tab: 2 } } } }),
    [{ type: 'tool', id: 'c1', name: 'read', detail: 'tab=2' }, { type: 'tool-done', id: 'c1', ok: true }]);
  assert.deepEqual(parseOpenCode({ type: 'error', error: { data: { message: 'bad key' } } }), [{ type: 'error', message: 'bad key' }]);
  assert.deepEqual(parseCodex({ type: 'thread.started', thread_id: 'th1' }), [{ type: 'session', id: 'th1' }]);
  assert.deepEqual(parseCodex({ type: 'item.started', item: { type: 'mcp_tool_call', id: 'i1', tool: 'click', arguments: { ref: 'e3' } } }), [{ type: 'tool', id: 'i1', name: 'click', detail: 'ref=e3' }]);
  assert.deepEqual(parseCodex({ type: 'item.completed', item: { type: 'mcp_tool_call', id: 'i1', status: 'failed' } }), [{ type: 'tool-done', id: 'i1', ok: false }]);
  assert.deepEqual(parseCodex({ type: 'item.completed', item: { type: 'agent_message', text: 'done it' } }), [{ type: 'text', text: 'done it' }]);
  assert.deepEqual(parseCodex({ type: 'turn.completed' }), [{ type: 'done' }]);
});

test('runners: command-line agents get Keiroid\'s tools only, and never the task on the command line', () => {
  const claude = claudeRunArgs('cfg.json', 'sess-1', 'opus');
  assert.deepEqual(claude.slice(claude.indexOf('--tools'), claude.indexOf('--tools') + 2), ['--tools', ''], 'no built-in tools');
  for (const flag of ['--strict-mcp-config', '--disable-slash-commands']) assert.ok(claude.includes(flag), flag);
  assert.equal(claude[claude.indexOf('--allowedTools') + 1], 'mcp__keiroid');
  assert.deepEqual(claude.slice(-2), ['--resume', 'sess-1']);
  assert.ok(!claudeRunArgs('cfg.json', 'bad id; rm -rf').includes('--resume'), 'a session id is only passed back in its own shape');
  assert.ok(!claudeRunArgs('cfg.json', '', 'gpt-9').includes('--model'), 'only known model names');
  assert.deepEqual(claudeMcpConfig(bridge), { mcpServers: { keiroid: bridge } });
  assert.deepEqual(openCodeRunArgs('ses_1'), ['run', '--format', 'json', '--session', 'ses_1']);
  assert.deepEqual(openCodeConfig(bridge).tools, { '*': false, 'keiroid_*': true });
  const codex = codexRunArgs(bridge, 'th1');
  assert.ok(codex.includes('features.shell_tool=false') && codex.includes('read-only'));
  assert.deepEqual(codex.slice(-3), ['resume', 'th1', '-'], 'the task comes on stdin');
});

test('runners: tool details are one short line, npm shims are never run through a shell', () => {
  assert.equal(toolDetail({ url: 'https://a.test', n: 2, deep: { a: 1 } }), 'url=https://a.test n=2 deep={"a":1}');
  assert.equal(toolDetail('x'), '');
  assert.equal(toolDetail({ big: 'x'.repeat(500) }).length, 200);
  const shim = '@ECHO off\r\n"%~dp0\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n';
  assert.equal(shimTarget(shim, 'C:\\npm'), 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe');
  assert.equal(shimTarget('"%dp0%\\node.exe" "%dp0%\\cli.js" %*', 'C:\\npm'), 'C:\\npm\\cli.js', 'node itself is not the target');
  assert.equal(shimTarget('echo nothing here', 'C:\\npm'), '');
});

test('runners: a model counts as local only on this computer', () => {
  assert.equal(isLocalModel({ aiProvider: 'openai', aiBaseUrl: 'http://127.0.0.1:8080/v1' }), true);
  assert.equal(isLocalModel({ aiProvider: 'openai', aiBaseUrl: 'http://localhost:11434/v1' }), true);
  assert.equal(isLocalModel({ aiProvider: 'openai', aiBaseUrl: 'https://api.example.com/v1' }), false);
  assert.equal(isLocalModel({ aiProvider: 'openai', aiBaseUrl: 'http://127.0.0.1.evil.test/' }), false);
  assert.equal(isLocalModel({ aiProvider: 'anthropic', aiBaseUrl: 'http://127.0.0.1/' }), false);
  assert.equal(isLocalModel({ aiProvider: 'openai', aiBaseUrl: 'not a url' }), false);
});
