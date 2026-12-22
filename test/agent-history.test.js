import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Library } from '../src/main/library.js';
import { handle } from '../src/main/pages.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { cleanLog, describeAction, duration, timelineMarkdown } from '../src/shared/timeline.js';
import { resolveTheme } from '../src/shared/themes.js';

const entry = (/** @type {Partial<import('../src/shared/timeline.js').LogEntry>} */ e = {}) => ({ id: 1, at: Date.now(), agent: 'Claude', tool: 'click', detail: 'e12', result: /** @type {const} */ ('ok'), ...e });

test('agent history: an action reads as words, with the control and never the ref', () => {
  assert.deepEqual(describeAction(entry({ target: 'Add to cart' })), { verb: 'Clicked', object: '“Add to cart”', icon: 'pick' });
  assert.equal(describeAction(entry({ tool: 'read', detail: 'tab 3' })).object, '');
  assert.equal(describeAction(entry({ tool: 'mystery', detail: 'x' })).verb, 'mystery');
  assert.deepEqual([640, 2300, 185_000].map(duration), ['640 ms', '2.3 s', '3 min 5 s']);
});

test('agent history: the saved log keeps the new details, and exports them', () => {
  const [kept] = cleanLog([entry({ target: 'Buy', note: 'x'.repeat(900), url: 'https://a.example/p', title: 'A' })], 10);
  assert.equal(kept.target, 'Buy');
  assert.equal(kept.note?.length, 300);
  assert.match(timelineMarkdown([entry({ result: 'error', note: 'No such control', target: 'Buy' })], 'Keiroid'), /Clicked .*Buy.*No such control/);
});

test('agent history: stored, searched, filtered, totalled and cleared', () => {
  const lib = new Library(':memory:');
  lib.agentAction(entry({ target: 'Buy 100% now', site: 'a.example', url: 'https://a.example/' }));
  lib.agentAction(entry({ agent: 'Codex', tool: 'open', detail: 'https://b.example/', result: 'error', note: 'Timed out', site: 'b.example' }));
  assert.equal(lib.agentActions().total, 2);
  assert.equal(lib.agentActions({ q: '100%' }).total, 1);
  assert.equal(lib.agentActions({ q: '%' }).total, 1, 'a % is searched for, not a wildcard');
  assert.equal(lib.agentActions({ problems: true }).entries[0].note, 'Timed out');
  assert.equal(lib.agentActions({ agent: 'Claude' }).total, 1);
  assert.deepEqual(lib.agentTotals().find((t) => t.agent === 'Codex'), { agent: 'Codex', actions: 1, problems: 1, sites: 1 });
  assert.equal(lib.clearAgentHistory({ agent: 'Nobody' }), 0);
  assert.equal(lib.clearAgentHistory({ from: Date.now() + 60_000 }), 0);
  assert.equal(lib.clearAgentHistory(), 2);
  assert.equal(lib.agentActions().total, 0);
  lib.close();
});

test('agent history page: escapes what pages and agents say, and clearing needs the nonce', async () => {
  const lib = new Library(':memory:');
  lib.agentAction(entry({ agent: '<b>x</b>', target: '<img src=x>', title: '"><script>', url: 'https://a.example/', site: 'a.example', result: 'denied', note: '<i>no</i>' }));
  const ctx = /** @type {any} */ ({ keiroKey: () => '', theme: () => resolveTheme(DEFAULTS, true), blocked: () => 0, library: lib });
  const html = await (await handle(new Request('keiroid://history/agents'), ctx)).text();
  for (const raw of ['<img src=x', '<script', '<i>no', '<b>x</b>']) assert.ok(!html.includes(raw), raw);
  assert.ok(html.includes('Not done'));
  await handle(new Request('keiroid://history/agents/clear?n=wrong'), ctx);
  assert.equal(lib.agentActions().total, 1);
  lib.close();
});
