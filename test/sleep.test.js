import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleEnough, idleFor, letGo, stoppable } from '../src/shared/sleep.js';

const HOUR = 3_600_000;
const tab = { sleeping: false, onScreen: false, waiting: false, busy: false, lastUsed: 0, url: 'https://a.example/', loading: false, audible: false, live: false, inspected: false };

test('sleep: only a tab nobody is looking at or working in may sleep', () => {
  assert.equal(idleEnough(tab, HOUR, HOUR), true);
  assert.equal(idleEnough(tab, HOUR, HOUR - 1), false, 'used too recently');
  for (const why of ['sleeping', 'onScreen', 'waiting', 'busy', 'loading', 'audible', 'live', 'inspected']) assert.equal(idleEnough({ ...tab, [why]: true }, HOUR, HOUR), false, why);
  assert.equal(idleEnough({ ...tab, url: 'keiroid://newtab' }, HOUR, HOUR), false);
});

test('sleep: a heavy page sleeps sooner, but never one in use', () => {
  assert.equal(idleFor(5 * 60_000, true), 60_000);
  assert.equal(idleFor(5 * 60_000, false), 5 * 60_000);
  assert.equal(idleFor(30_000, true), 30_000);
  assert.equal(idleEnough({ ...tab, onScreen: true }, idleFor(HOUR, true), HOUR), false);
});

test('sleep: a process is stopped only when everything it draws may sleep', () => {
  const all = [{ id: 1, pids: [10] }, { id: 2, pids: [10] }, { id: 3, pids: [30] }];
  assert.deepEqual(stoppable(all, new Set([1, 3]), new Set()), [[3]], 'tab 2 shares its process with 1 and stays');
  assert.deepEqual(stoppable(all, new Set([1, 2, 3]), new Set()), [[1, 2], [3]]);
  // A frame inside an awake tab, or a sign-in popup, may live in the same process as a sleepy tab.
  assert.deepEqual(stoppable([{ id: 1, pids: [10] }, { id: 2, pids: [20, 10] }], new Set([1]), new Set()), [], 'an awake tab has a frame there');
  assert.deepEqual(stoppable([{ id: 1, pids: [10] }], new Set([1]), new Set([10])), [], 'a popup lives there');
  assert.deepEqual(stoppable([{ id: 1, pids: [] }], new Set([1]), new Set()), [], 'nothing to stop');
});

test('memory limit: the pages unused for longest go first, and no more than needed', () => {
  const pages = [{ pid: 1, memory: 300, lastUsed: 30 }, { pid: 2, memory: 200, lastUsed: 10 }, { pid: 3, memory: 100, lastUsed: 20 }];
  assert.deepEqual([...letGo(pages, 150)], [2]);
  assert.deepEqual([...letGo(pages, 250)], [2, 3]);
  assert.deepEqual([...letGo(pages, 9000)], [2, 3, 1]);
  assert.deepEqual([...letGo(pages, 0)], []);
});
