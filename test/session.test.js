import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MAX_CLOSED, MAX_ENTRIES, cleanSession, cleanTab, loadSession, saveSession } from '../src/main/session.js';

const e = (/** @type {string} */ url, title = '') => ({ url, title });

test('session: keeps web and keiro pages, drops file: and junk, fixes the index', () => {
  const tab = cleanTab({ entries: [e('file:///C:/secret.txt'), e('https://a.com', 'A'), { url: 5 }, e('keiroid://history'), e('javascript:alert(1)')], index: 3 });
  assert.deepEqual(tab, { entries: [e('https://a.com', 'A'), e('keiroid://history')], index: 1 });
  assert.equal(cleanTab({ entries: [e('file:///x')], index: 0 }), null);
  assert.equal(cleanTab({ entries: 'nope' }), null);
  assert.equal(cleanTab(null), null);
  assert.equal(cleanTab({ entries: [e('https://a.com')], index: 99 })?.index, 0);
});

test('session: long histories keep the pages around the current one', () => {
  const entries = Array.from({ length: 60 }, (_, i) => e(`https://a.com/${i}`));
  const tab = cleanTab({ entries, index: 50 });
  assert.equal(tab?.entries.length, MAX_ENTRIES);
  assert.equal(tab?.entries[tab.index].url, 'https://a.com/50');
  const last = cleanTab({ entries, index: 59 });
  assert.equal(last?.entries[last.index].url, 'https://a.com/59');
  assert.equal(last?.entries.at(-1)?.url, 'https://a.com/59');
});

test('session: blank new tabs are dropped and the active tab still points at the right one', () => {
  const s = cleanSession({
    tabs: [{ entries: [e('keiroid://newtab')], index: 0 }, { entries: [e('https://a.com')], index: 0 }, { entries: [e('https://b.com')], index: 0 }],
    active: 2,
    closed: Array.from({ length: MAX_CLOSED + 5 }, (_, i) => ({ entries: [e(`https://c.com/${i}`)], index: 0 })),
  });
  assert.deepEqual(s.tabs.map((t) => t.entries[0].url), ['https://a.com', 'https://b.com']);
  assert.equal(s.active, 1);
  assert.equal(s.closed.length, MAX_CLOSED);
  assert.equal(s.closed.at(-1)?.entries[0].url, `https://c.com/${MAX_CLOSED + 4}`);
  assert.deepEqual(cleanSession('garbage'), { tabs: [], active: 0, closed: [], groups: [], space: '' });
});

test('session: file round trip; missing or damaged files are empty; file: pages never come back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiro-session-'));
  const file = path.join(dir, 'session.json');
  assert.deepEqual(loadSession(file), { tabs: [], active: 0, closed: [], groups: [], space: '' });
  saveSession(file, { tabs: [{ entries: [e('https://a.com', 'A'), e('https://b.com', 'B')], index: 1 }], active: 0, closed: [] });
  assert.deepEqual(loadSession(file).tabs, [{ entries: [e('https://a.com', 'A'), e('https://b.com', 'B')], index: 1 }]);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  fs.writeFileSync(file, JSON.stringify({ tabs: [{ entries: [e('file:///C:/Windows/win.ini')], index: 0 }] }));
  assert.deepEqual(loadSession(file).tabs, []);
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(loadSession(file).tabs, []);
  fs.rmSync(dir, { recursive: true });
});
