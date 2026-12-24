import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PANEL, clampPanel } from '../src/shared/panel.js';
import { AGENT_SETTINGS, DEFAULTS, cleanSettings } from '../src/shared/settings.js';
import { matches } from '../src/shared/timeline.js';

test('panel widths stay within their limits and the window', () => {
  assert.equal(clampPanel(10), PANEL.min);
  assert.equal(clampPanel(5000), PANEL.max);
  assert.equal(clampPanel(600, 700), 490);
  assert.equal(clampPanel(400, 300), PANEL.min);
  assert.equal(cleanSettings({ panelWidth: 5000 }).panelWidth, PANEL.max);
  assert.equal(cleanSettings({ panelWidth: 'wide', askWidth: 'wide' }).askWidth, 480);
  assert.equal(cleanSettings({ panelWidth: NaN }).panelWidth, DEFAULTS.panelWidth);
});

test('agents may change looks and layout, never protection or their own permissions', () => {
  for (const key of AGENT_SETTINGS) assert.ok(key in DEFAULTS, key);
  for (const key of ['agentControl', 'agentLiberal', 'handsOff', 'siteRules', 'signInSites', 'shieldsLevel', 'shieldsOff', 'customRules', 'blockThirdPartyCookies', 'savePasswords', 'autoUpdate',
    'systemNotifications', 'aiBaseUrl', 'keepRunning', 'cdpPort', 'agentPort', 'customEngines', 'closeAgentTabs']) assert.ok(!AGENT_SETTINGS.has(key), key);
});

test('part of the agent history: one agent, a stretch of time, or all', () => {
  const e = { agent: 'Codex', at: 100 };
  assert.ok(matches(e, {}));
  assert.ok(matches(e, { agent: 'Codex', from: 100, to: 100 }));
  assert.ok(!matches(e, { agent: 'Other' }));
  assert.ok(!matches(e, { from: 101 }));
});
