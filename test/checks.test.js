import assert from 'node:assert/strict';
import test from 'node:test';
import { CHECK_MOST_MS, CHECK_STILL_MS, CheckPace, checkWorking } from '../src/shared/checks.js';

test('a check that moves is left alone, one that stands still goes to the user', () => {
  assert.ok(checkWorking({ started: 0, moved: 0 }, CHECK_STILL_MS - 1));
  assert.ok(!checkWorking({ started: 0, moved: 0 }, CHECK_STILL_MS));
  assert.ok(checkWorking({ started: 0, moved: 9000 }, 12_000));
  assert.ok(!checkWorking({ started: 0, moved: CHECK_MOST_MS }, CHECK_MOST_MS), 'never waits for ever');
});

test('agents slow down on a site that keeps checking, then stop asking the user', () => {
  const pace = new CheckPace();
  pace.add('a.example', 0);
  assert.equal(pace.wait('a.example', 1), 0, 'one check is ordinary');
  pace.add('a.example', 1000);
  assert.equal(pace.wait('a.example', 2000), 3000);
  assert.ok(!pace.giveUp('a.example', 2000));
  pace.add('a.example', 3000);
  assert.equal(pace.wait('a.example', 4000), 6000);
  assert.ok(pace.giveUp('a.example', 4000));
  assert.equal(pace.wait('b.example', 4000), 0);
  assert.equal(pace.wait('a.example', 31 * 60_000), 0, 'forgotten after half an hour');
});
