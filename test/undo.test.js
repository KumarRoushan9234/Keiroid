import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toArguments } from '../bin/terminal.js';
import { Undo } from '../src/main/undo.js';
import { answerTokens, sessions, tokenText } from '../src/shared/timeline.js';

test('undo takes back the last change first, and a setting to what it was', async () => {
  const undo = new Undo();
  /** @type {any} */
  let now = { accent: 'blue', size: 1 };
  const set = (/** @type {any} */ changes, at = 0) => {
    const before = now;
    now = { ...now, ...changes };
    undo.settings(before, now, Object.keys(changes), (old) => { now = { ...now, ...old }; }, at);
  };
  set({ accent: 'red' }, 0);
  set({ accent: 'green' }, 500); // dragging on: one step
  set({ size: 2 }, 600);
  set({ size: 2 }, 9000); // nothing changed
  undo.add('closed tab', () => {});
  assert.equal(await undo.undo(), 'closed tab');
  assert.equal(await undo.undo(), 'settings change');
  assert.deepEqual(now, { accent: 'green', size: 1 });
  await undo.undo();
  assert.deepEqual(now, { accent: 'blue', size: 1 });
  assert.equal(await undo.undo(), '');
});

test('the timeline adds up what answers cost', () => {
  assert.equal(answerTokens({ content: [{ type: 'text', text: 'x'.repeat(400) }, { type: 'image', data: '…' }] }), 1600);
  const log = [1, 2].map((id) => ({ id, at: id, agent: 'a', tool: 'read', detail: '', result: /** @type {const} */ ('ok'), tokens: 700 }));
  assert.equal(sessions(log)[0].tokens, 1400);
  assert.deepEqual([tokenText(850), tokenText(12_300)], ['850 tokens', '12k tokens']);
});

test('words on the command line become a tool’s arguments', () => {
  const tool = { name: 'open', inputSchema: { properties: { url: { type: 'string' }, tab: { anyOf: [] }, text: { type: 'string' } }, required: ['url'] } };
  assert.deepEqual(toArguments(tool, ['https://a.example/?q=1', 'tab=3', 'text=42']), { url: 'https://a.example/?q=1', tab: 3, text: '42' });
  assert.throws(() => toArguments(tool, ['a', 'b']), /name=value/);
  assert.throws(() => toArguments(tool, ['a', 'nope=1']), /no "nope"/);
});
