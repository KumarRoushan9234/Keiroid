import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpuLoad } from '../src/shared/computer.js';
import { cleanLog, sessions } from '../src/shared/timeline.js';

const cpu = (/** @type {number} */ user, /** @type {number} */ idle) => ({ times: { user, idle, nice: 0, sys: 0, irq: 0 } });

test('computer: processor load is what changed between two looks', () => {
  assert.equal(cpuLoad([cpu(100, 100), cpu(0, 0)], [cpu(150, 150), cpu(0, 100)]), 25);
  assert.equal(cpuLoad([], [cpu(5, 5)]), 0, 'nothing to compare with yet');
  assert.equal(cpuLoad([cpu(1, 1)], [cpu(1, 1)]), 0, 'no time passed');
});

test('timeline: a session knows the most memory and processor it used, also after a restart', () => {
  const step = (/** @type {number} */ id, /** @type {number} */ mb, /** @type {number} */ load) => ({ id, at: id, agent: 'a', tool: 'open', detail: '', result: 'ok', mb, cpu: load });
  const log = cleanLog(JSON.parse(JSON.stringify([step(1, 900, 40), step(2, 3400, 10), { ...step(3, 5, 5), mb: 'x', cpu: -1 }])), 10);
  const [s] = sessions(log);
  assert.deepEqual([s.peakMB, s.peakCpu], [3400, 40]);
  assert.equal('mb' in log[2], false, 'junk is dropped');
});
