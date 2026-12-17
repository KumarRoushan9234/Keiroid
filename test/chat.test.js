import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ITEMS, applyEvent, chatTitle, tabOf, turns } from '../src/shared/chat.js';
import { inline, parseMarkdown } from '../src/shared/markdown.js';
import { foldConsole, SHORT_CHARS } from '../src/shared/devlog.js';

/** @param {any[]} events */
const run = (events) => events.reduce((items, e) => applyEvent(items, e), /** @type {any[]} */ ([]));

test('chat: text streams into one answer, tool calls close, errors are kept apart', () => {
  const items = run([
    { type: 'user', text: 'find it' },
    { type: 'text', text: '\nLooking' },
    { type: 'text', text: ' now.' },
    { type: 'tool', id: 't1', name: 'open', detail: 'url=https://example.com' },
    { type: 'tool-done', id: 't1', ok: true },
    { type: 'text', text: 'Found it.' },
    { type: 'error', message: 'later failure' },
    { type: 'done' },
  ]);
  assert.deepEqual(items.map((/** @type {any} */ i) => i.kind), ['user', 'assistant', 'tool', 'assistant', 'error']);
  assert.equal(items[1].text, 'Looking now.', 'a leading newline is dropped and chunks join');
  assert.equal(items[2].ok, true);
  const [turn] = turns(items);
  assert.equal(turn.user, 'find it');
  assert.deepEqual(turn.steps.map((s) => s.kind), ['assistant', 'tool'], 'what was said before the last tool call is a step');
  assert.equal(turn.answer, 'Found it.');
  assert.deepEqual(turn.errors, ['later failure']);
});

test('chat: every question is its own turn, and a long chat keeps only the newest items', () => {
  const two = turns(run([{ type: 'user', text: 'a' }, { type: 'text', text: '1' }, { type: 'user', text: 'b' }, { type: 'text', text: '2' }]));
  assert.deepEqual(two.map((t) => [t.user, t.answer]), [['a', '1'], ['b', '2']]);
  let items = /** @type {any[]} */ ([]);
  for (let i = 0; i < MAX_ITEMS + 50; i++) items = applyEvent(items, { type: 'user', text: String(i) });
  assert.equal(items.length, MAX_ITEMS);
  assert.equal(items.at(-1).text, String(MAX_ITEMS + 49));
});

test('chat: titles, and the tab a tool call names', () => {
  assert.equal(chatTitle(run([{ type: 'text', text: 'hi' }])), 'New chat');
  assert.equal(chatTitle(run([{ type: 'user', text: '  buy   a\nusb cable  ' }])), 'buy a usb cable');
  assert.equal(chatTitle(run([{ type: 'user', text: 'x'.repeat(200) }])).length, 80);
  assert.equal(tabOf('tab=7 ref=e3'), 7);
  assert.equal(tabOf('url=https://a.test/?tab=9'), 0, 'only a tab argument counts');
  assert.equal(tabOf(''), 0);
});

test('markdown: blocks become data, only web links become links, nothing becomes HTML', () => {
  const blocks = parseMarkdown('# Title\n\nSome **bold** and `code` with [a link](https://example.com) and [bad](javascript:alert(1)).\n\n- one\n- two\n\n1. first\n\n```\nlet x = <b>1</b>\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |');
  assert.deepEqual(blocks.map((b) => b.t), ['h', 'p', 'ul', 'ol', 'pre', 'table']);
  const p = /** @type {any} */ (blocks[1]);
  assert.deepEqual(p.c.filter((/** @type {any} */ c) => c.t === 'link').map((/** @type {any} */ c) => c.href), ['https://example.com']);
  assert.ok(p.c.some((/** @type {any} */ c) => c.t === 'text' && c.v.includes('javascript:')), 'a script link stays plain text');
  assert.equal(/** @type {any} */ (blocks[4]).v, 'let x = <b>1</b>');
  assert.deepEqual(/** @type {any} */ (blocks[5]).rows, [[[{ t: 'text', v: '1' }], [{ t: 'text', v: '2' }]]]);
  assert.deepEqual(inline('see https://example.com/a.'), [{ t: 'text', v: 'see ' }, { t: 'link', v: 'https://example.com/a', href: 'https://example.com/a' }, { t: 'text', v: '.' }]);
});

test('dev log: repeats fold into one row, newest first, long messages are cut', () => {
  const rows = foldConsole([
    { level: 'error', text: 'Failed to load /a/1', source: 'app.js:10' },
    { level: 'log', text: 'hello' },
    { level: 'error', text: 'Failed to load /a/2', source: 'app.js:99' },
    { level: 'error', text: 'Failed to load /a/3', source: 'app.js:12' },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].level, rows[0].count, rows[0].full], ['error', 3, 'Failed to load /a/3']);
  assert.equal(rows[1].short, 'hello');
  const [long] = foldConsole([{ level: 'warn', text: `${'w'.repeat(300)}\nsecond line` }]);
  assert.equal(long.short.length, SHORT_CHARS);
  assert.ok(long.short.endsWith('…'));
});
