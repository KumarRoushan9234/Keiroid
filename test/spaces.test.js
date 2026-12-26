import assert from 'node:assert/strict';
import test from 'node:test';
import { arcSpaces } from '../src/shared/arc-sidebar.js';
import { cleanSettings } from '../src/shared/settings.js';
import { MAX_SPACES, addSpace, archiveDue, cleanLinkRules, cleanSpaces, ruleFor, siteOfRule } from '../src/shared/spaces.js';

test('spaces: the first is always there and never has its own sign-ins; ids are never used again', () => {
  assert.deepEqual(cleanSpaces('nonsense').map((s) => s.id), ['main']);
  assert.equal(cleanSpaces([{ id: 'main', name: '', own: true }])[0].own, false);
  assert.deepEqual(cleanSpaces([{ id: '../x' }, { id: 's1', name: 'A', color: 'url(x)' }]).map((s) => [s.id, s.color]), [['main', 'accent'], ['s1', 'accent']]);
  const { spaces, space } = addSpace(cleanSpaces([]), { name: ' Work ' }, 4);
  assert.deepEqual([space.id, space.name], ['s5', 'Work']);
  assert.notEqual(space.color, spaces[0].color);
  let all = spaces;
  while (all.length < MAX_SPACES) all = addSpace(all, {}).spaces;
  assert.throws(() => addSpace(all, {}));
});

test('link rules: the closest host wins, and rules to a deleted space go', () => {
  const spaces = cleanSpaces([{ id: 's1', name: 'Work' }]);
  const rules = cleanLinkRules([{ site: 'https://www.GitHub.com/x', to: 's1' }, { site: 'gist.github.com', to: 'little' }, { site: 'a.example', to: 's9' }, { site: 'no dots', to: 's1' }], spaces);
  assert.deepEqual(rules, [{ site: 'github.com', to: 's1' }, { site: 'gist.github.com', to: 'little' }]);
  assert.equal(ruleFor('https://gist.github.com/a', rules), 'little');
  assert.equal(ruleFor('https://api.github.com/', rules), 's1');
  for (const url of ['https://notgithub.com/', 'https://github.com.evil.example/', 'nonsense']) assert.equal(ruleFor(url, rules), '', url);
  assert.equal(siteOfRule('127.0.0.1'), '');
  const s = cleanSettings({ spaces, linkRules: rules });
  assert.deepEqual(cleanSettings({ spaces: [] }, s).linkRules, [{ site: 'gist.github.com', to: 'little' }]);
});

test('unused tabs: only plain tabs of yours, off screen, after the time', () => {
  const tab = { mine: true, onScreen: false, pinned: false, private: false, internal: false, shared: false, busy: false, lastUsed: 0 };
  const now = 13 * 3_600_000;
  assert.ok(archiveDue(tab, 12, now));
  assert.ok(!archiveDue(tab, 24, now) && !archiveDue(tab, 0, now));
  for (const key of ['onScreen', 'pinned', 'private', 'internal', 'shared', 'busy']) assert.ok(!archiveDue({ ...tab, [key]: true }, 12, now), key);
  assert.ok(!archiveDue({ ...tab, mine: false }, 12, now));
});

test('arc import: spaces with pinned tabs, folders as groups, and only web pages', () => {
  assert.deepEqual(arcSpaces([
    { url: 'https://a.example/', title: 'A', folder: 'Work' }, { url: 'https://b.example/', title: 'B', folder: 'Work/Clients/EU' },
    { url: 'https://c.example/', title: 'C', folder: 'Work/Unpinned' }, { url: 'javascript:alert(1)', title: 'D', folder: 'Work' }, { url: 'https://e.example/', title: 'E', folder: 'Favorites' },
  ]), [
    { name: 'Work', tabs: [{ url: 'https://a.example/', title: 'A', pinned: true, group: '' }, { url: 'https://b.example/', title: 'B', pinned: false, group: 'Clients, EU' }, { url: 'https://c.example/', title: 'C', pinned: false, group: '' }] },
    { name: '', tabs: [{ url: 'https://e.example/', title: 'E', pinned: true, group: '' }] },
  ]);
});
