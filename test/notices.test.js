import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_NOTICES, NOTICE_MS, addNotice, answeredOutside, wantsSystem } from '../src/shared/notices.js';
import { DEFAULTS, cleanSettings } from '../src/shared/settings.js';

test('notices: same text merges and counts, same key replaces, unknown kinds are info', () => {
  let { list } = addNotice([], { body: 'Bookmarked' }, 1);
  ({ list } = addNotice(list, { body: 'Bookmarked' }, 2));
  assert.equal(list.length, 1);
  assert.equal(list[0].count, 2);
  assert.equal(list[0].id, 2);
  const step = addNotice(list, { body: 'a.zip', title: 'Downloading', key: 'download:1' }, 3);
  const done = addNotice(step.list, { body: 'a.zip', title: 'Downloaded', kind: 'success', key: 'download:1', actions: ['Open', 'Show', 'Third', 'Extra'] }, 4);
  assert.equal(done.replaced, 3);
  assert.equal(done.list.length, 2);
  assert.deepEqual(done.notice.actions, ['Open', 'Show', 'Third']);
  assert.equal(done.notice.ms, NOTICE_MS.success);
  assert.equal(addNotice([], { body: 'x', kind: 'nonsense' }, 5).notice.kind, 'info');
});

test('notices: past the limit the oldest self-closing one goes, sticky ones stay', () => {
  let { list } = addNotice([], { body: 'needs you', kind: 'attention' }, 1);
  for (let i = 2; i <= 8; i++) ({ list } = addNotice(list, { body: `n${i}` }, i));
  assert.equal(list.length, MAX_NOTICES);
  assert.equal(list[0].kind, 'attention');
  assert.equal(list[0].ms, 0);
  assert.deepEqual(list.slice(1).map((n) => n.body), ['n6', 'n7', 'n8']);
});

test('notices: system notifications follow the setting', () => {
  assert.equal(wantsSystem('info', 'off', true), false);
  assert.equal(wantsSystem('info', 'all', false), true);
  assert.equal(wantsSystem('info', 'important', false), false);
  assert.equal(wantsSystem('info', 'important', true), true);
  assert.equal(wantsSystem('attention', 'important', false), true);
  assert.equal(wantsSystem('error', 'important', false), true);
});

test('questions: answered on the notification, so the window stays put unless notifications are off', () => {
  assert.equal(answeredOutside({ system: true, setting: 'important' }), true);
  assert.equal(answeredOutside({ system: true, setting: 'all' }), true);
  assert.equal(answeredOutside({ system: true, setting: 'off' }), false);
  assert.equal(answeredOutside({ system: false, setting: 'all' }), false);
});

test('settings: autonomous control and notification levels', () => {
  assert.equal(cleanSettings({ agentControl: 'auto' }).agentControl, 'auto');
  assert.equal(cleanSettings({ agentControl: 'root' }).agentControl, DEFAULTS.agentControl);
  assert.equal(DEFAULTS.systemNotifications, 'important');
  assert.equal(cleanSettings({ systemNotifications: 'off' }).systemNotifications, 'off');
  assert.equal(cleanSettings({ systemNotifications: 'loud' }).systemNotifications, 'important');
});
