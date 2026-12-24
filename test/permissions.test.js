import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SitePermissions } from '../src/main/site-permissions.js';
import { cleanRules, decide, kindsOf, siteOrigin, withChoice } from '../src/shared/permissions.js';
import { AGENT_SETTINGS } from '../src/shared/settings.js';

const MEET = 'https://meet.example';

test('permissions: only secure pages and this computer can ask', () => {
  assert.equal(siteOrigin(`${MEET}/abc?x=1`), MEET);
  assert.equal(siteOrigin('http://localhost:3000/x'), 'http://localhost:3000');
  for (const url of ['http://meet.example/', 'file:///C:/a.html', 'keiroid://newtab', 'data:text/html,x', 'about:blank', '', 'http://localhost.evil.example/']) assert.equal(siteOrigin(url), '', url);
});

test('permissions: a request is for known things only, and one blocked part blocks it', () => {
  assert.deepEqual(kindsOf('media', ['video', 'audio']), ['camera', 'microphone']);
  assert.deepEqual(kindsOf('geolocation'), ['location']);
  assert.equal(kindsOf('media', []), null);
  assert.equal(kindsOf('midi'), null);
  assert.equal(decide({ camera: 'allow' }, ['camera']), 'allow');
  assert.equal(decide({ camera: 'allow' }, ['camera', 'microphone']), 'ask');
  assert.equal(decide({ camera: 'allow', microphone: 'block' }, ['camera', 'microphone']), 'block');
});

test('permissions: rules keep what is valid, and forget a site with nothing left', () => {
  assert.deepEqual(cleanRules({ [MEET]: { camera: 'allow', midi: 'allow', location: 'maybe' }, 'http://plain.example': { camera: 'allow' }, junk: 1 }), { [MEET]: { camera: 'allow' } });
  assert.deepEqual(withChoice({ [MEET]: { camera: 'allow' } }, MEET, ['camera'], null), {});
  assert.equal(AGENT_SETTINGS.has('sitePermissions'), false, 'agents can not give sites permissions');
});

function setup() {
  /** @type {import('../src/shared/permissions.js').Rules} */
  let rules = {};
  const site = new SitePermissions({ rules: () => rules, save: (r) => { rules = r; } });
  /** @type {boolean[]} */
  const replies = [];
  const ask = (/** @type {number} */ tabId, /** @type {import('../src/shared/permissions.js').Kind[]} */ kinds, isPrivate = false, url = `${MEET}/room`) => site.request({ tabId, url, kinds, isPrivate }, (ok) => replies.push(ok));
  return { site, ask, replies, saved: () => rules };
}

test('permissions: asks once per site and remembers', () => {
  const { site, ask, replies, saved } = setup();
  ask(1, ['camera', 'microphone']);
  ask(1, ['camera', 'microphone']);
  ask(2, ['camera']);
  const q = site.question(1, 1000);
  assert.deepEqual([q?.host, q?.kinds], ['meet.example', ['camera', 'microphone']]);
  site.answer(q?.id ?? 0, 'allow', 1200);
  assert.deepEqual(replies, [], 'too soon: a click meant for the page');
  site.answer(q?.id ?? 0, 'allow', 2000);
  assert.deepEqual(replies, [true, true, true], 'the same question elsewhere is settled too');
  assert.deepEqual(saved(), { [MEET]: { camera: 'allow', microphone: 'allow' } });
  ask(3, ['microphone']);
  assert.deepEqual(replies.at(-1), true);
  assert.equal(site.question(3), null);
});

test('permissions: closing the question, the page or the tab says no, without remembering', () => {
  const { site, ask, replies, saved } = setup();
  ask(1, ['location']);
  site.answer(site.question(1)?.id ?? 0, 'dismiss');
  ask(1, ['location']);
  assert.deepEqual(replies, [false, false], 'the page can not keep asking');
  assert.equal(site.question(1), null);
  site.leave(1);
  ask(1, ['location']);
  assert.ok(site.question(1), 'a new page may ask again');
  site.leave(1);
  assert.deepEqual(replies, [false, false, false]);
  assert.deepEqual(saved(), {});
});

test('permissions: private tabs keep nothing, and use nothing saved', () => {
  const { site, ask, replies, saved } = setup();
  ask(1, ['camera'], true);
  site.answer(site.question(1, 1)?.id ?? 0, 'allow', 5000);
  assert.deepEqual([replies, saved()], [[true], {}]);
  ask(2, ['camera']);
  assert.ok(site.question(2), 'a normal tab asks for itself');
  site.forgetPrivate();
  assert.equal(site.state(MEET, ['camera'], true), 'ask');
});
