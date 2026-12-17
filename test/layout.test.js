import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_WIDGETS, MAX_SHORTCUTS, MAX_WIDGETS, cleanShortcuts, cleanWidgets, homeTiles, shortcutUrl } from '../src/shared/home.js';
import { GROUP_COLORS, cleanGroup, nextColor, stripOrder } from '../src/shared/groups.js';
import { SESSION_GAP_MS, cleanLog, sessions, timelineMarkdown } from '../src/shared/timeline.js';
import { DEVTOOLS_MAX, devtoolsRects, devtoolsShare, screenRects, splitRects, stackRects } from '../src/shared/split.js';
import { DEFAULT_SCREEN, cleanScreen, isPlainScreen, screenSize } from '../src/shared/devices.js';

test('home: shortcuts are web pages only, without duplicates', () => {
  assert.equal(shortcutUrl('example.com'), 'https://example.com/');
  assert.equal(shortcutUrl('http://a.test/x'), 'http://a.test/x');
  for (const bad of ['javascript:alert(1)', 'file:///c:/x', 'localhost', '', 'ftp://a.test', 'x'.repeat(3000)]) assert.equal(shortcutUrl(bad), '', bad);
  const list = cleanShortcuts([{ url: 'example.com', name: '  Ex  ' }, { url: 'https://example.com/' }, { url: 'javascript:1' }, null, { name: 'no url' }]);
  assert.deepEqual(list, [{ url: 'https://example.com/', name: 'Ex' }]);
  assert.equal(cleanShortcuts(Array.from({ length: 80 }, (_, i) => ({ url: `s${i}.test` }))).length, MAX_SHORTCUTS);
  assert.deepEqual(cleanShortcuts('nope'), []);
});

test('home: widgets keep only known values and their own settings', () => {
  assert.deepEqual(cleanWidgets('nope'), DEFAULT_WIDGETS);
  const [note, clock, countdown, bad] = cleanWidgets([
    { type: 'note', id: 'w-n1', slot: 'tl', text: 'x'.repeat(900), label: 'ignored' },
    { type: 'clock', slot: 'nowhere', look: 'plain', hour12: true, seconds: 'yes' },
    { type: 'countdown', label: ' Exam ', until: '2027-01-15' },
    { type: 'countdown', until: 'tomorrow' },
    { type: 'exploit' },
  ]);
  assert.equal(note.slot, 'tl');
  assert.equal(note.text.length, 600);
  assert.equal(note.label, '', 'a note has no label');
  assert.deepEqual([clock.slot, clock.look, clock.hour12, clock.seconds], ['under', 'plain', true, false]);
  assert.deepEqual([countdown.label, countdown.until, bad.until], ['Exam', '2027-01-15', '']);
  const ids = cleanWidgets([{ type: 'note', id: 'w-a' }, { type: 'note', id: 'w-a' }]).map((w) => w.id);
  assert.equal(new Set(ids).size, 2, 'a repeated id gets a new one');
  assert.equal(cleanWidgets(Array.from({ length: 30 }, () => ({ type: 'note' }))).length, MAX_WIDGETS);
});

test('home: tiles are your shortcuts first, then top sites you did not remove', () => {
  const sites = [
    { url: 'https://github.com/', title: 'GitHub', host: 'github.com', icon: 'i1' },
    { url: 'https://news.test/', title: 'News', host: 'www.news.test', icon: '' },
    { url: 'https://mail.test/', title: 'Mail', host: 'mail.test', icon: '' },
  ];
  const home = { shortcuts: [{ url: 'https://github.com/', name: '' }, { url: 'https://docs.test/', name: 'Docs' }], hiddenSites: ['news.test'], topSites: true, shortcutCount: 4 };
  const tiles = homeTiles(home, sites);
  assert.deepEqual(tiles.map((t) => [t.host, t.pinned]), [['github.com', true], ['docs.test', true], ['mail.test', false]]);
  assert.equal(tiles[0].title, 'GitHub', 'a shortcut borrows the title of a visited site');
  assert.equal(tiles[0].icon, 'i1');
  assert.equal(homeTiles({ ...home, topSites: false }, sites).length, 2);
  assert.equal(homeTiles({ ...home, shortcutCount: 1 }, sites).length, 1);
});

test('groups: valid ids only, colours are theme names, members stay together', () => {
  assert.equal(cleanGroup({ id: 'g12', name: ' Work\n ', color: 'agent', collapsed: true })?.name, 'Work');
  assert.equal(cleanGroup({ id: 'g1', color: 'hotpink' })?.color, 'accent');
  for (const bad of [{ id: 'x1' }, { id: 'g' }, null, 'g1']) assert.equal(cleanGroup(bad), null);
  assert.equal(nextColor([]), GROUP_COLORS[0]);
  assert.equal(nextColor([{ id: 'g1', name: '', color: 'accent', collapsed: false }]), GROUP_COLORS[1]);
  const tab = (/** @type {number} */ id, /** @type {string | null} */ group = null, pinned = false) => ({ id, group, pinned });
  const order = stripOrder([tab(1, 'g1'), tab(2), tab(3, 'g1'), tab(4, null, true), tab(5, 'g2'), tab(6, 'g1')]).map((t) => t.id);
  assert.deepEqual(order, [4, 1, 3, 6, 2, 5], 'pinned first, then each group where its first tab is');
});

test('timeline: a long pause starts a new session, and the export is plain table text', () => {
  const at = Date.UTC(2026, 11, 17, 10, 0, 0);
  const e = (/** @type {number} */ id, /** @type {number} */ offset, /** @type {string} */ agent, result = 'ok', detail = 'x') => ({ id, at: at + offset, agent, tool: 'open', detail, result: /** @type {'ok'} */ (result) });
  const log = [e(1, 0, 'Claude Code'), e(2, 1000, 'Claude Code', 'denied'), e(3, 2000, 'Cursor'), e(4, SESSION_GAP_MS + 5000, 'Claude Code', 'error')];
  const list = sessions(log);
  assert.deepEqual(list.map((s) => [s.agent, s.entries.length, s.denied, s.errors]), [['Claude Code', 1, 0, 1], ['Cursor', 1, 0, 0], ['Claude Code', 2, 1, 0]], 'newest first');
  const md = timelineMarkdown([e(1, 0, 'Agent | `x`', 'ok', 'a|b\nc')], 'Keiroid');
  assert.match(md, /^# Keiroid agent timeline/);
  assert.ok(!/\n\| .*[^\\]\|.*a\|b/.test(md), 'a pipe in a detail cannot make a column');
  assert.ok(md.includes('a\\|b c'));
});

test('timeline: a saved log keeps only well-formed entries, up to the limit', () => {
  const good = { id: 1, at: 5, agent: 'A', tool: 'open', detail: 'd', result: 'ok', ms: 12, site: 'a.test' };
  assert.deepEqual(cleanLog([good, { ...good, id: 'x' }, { ...good, result: 'weird' }, null, 'junk', { ...good, id: 2, ms: 'slow' }], 10).map((x) => x.id), [1, 2]);
  assert.equal(cleanLog([good, { ...good, id: 2 }, { ...good, id: 3 }], 2).length, 2);
  assert.deepEqual(cleanLog('nope', 10), []);
});

test('split: pages and DevTools share the area, and the page always keeps most of it', () => {
  const area = { x: 0, y: 40, width: 1000, height: 600 };
  const [left, right] = splitRects(area, 0.5, 8);
  assert.deepEqual([left.width, right.x, right.width], [496, 504, 496]);
  assert.equal(splitRects(area, 0.01, 8)[0].width, Math.round(992 * 0.2), 'a page is never squeezed under a fifth');
  const [top, bottom] = stackRects(area, 0.5, 8);
  assert.equal(top.height + 8 + bottom.height, 600);
  const [page, tools] = devtoolsRects(area, 0.4, 6, 'right');
  assert.ok(tools.x > page.x && tools.width >= 320);
  assert.ok(devtoolsRects({ ...area, width: 600 }, 0.4, 6)[1].y > area.y, 'a narrow area puts DevTools below');
  assert.equal(devtoolsRects(area, 0.4, 6, 'left')[1].x, 0, 'left dock');
  assert.equal(devtoolsShare(1000, 0.99, 320), DEVTOOLS_MAX);
  const { bar, view, scale } = screenRects({ x: 0, y: 0, width: 1000, height: 640 }, { width: 400, height: 2000 });
  assert.equal(bar.height, 40);
  assert.ok(scale < 1 && view.height <= 640 - 40 - 32, 'a tall device scales to fit');
  assert.equal(screenRects({ x: 0, y: 0, width: 1000, height: 640 }, null).scale, 1);
});

test('devices: screens keep known values and a typed size becomes custom', () => {
  assert.equal(isPlainScreen(DEFAULT_SCREEN), true);
  assert.equal(screenSize(DEFAULT_SCREEN), null);
  const typed = cleanScreen({ width: 5000, height: 10 });
  assert.deepEqual([typed.device, typed.width, typed.height], ['custom', 4096, 200]);
  assert.equal(cleanScreen({ device: 'nope', scheme: 'neon', vision: 'x', throttle: 'x' }).scheme, 'auto');
  assert.equal(cleanScreen({ device: 'nope' }).device, 'responsive');
  const rotated = screenSize(cleanScreen({ width: 400, height: 800, rotate: true }));
  assert.deepEqual([rotated?.width, rotated?.height], [800, 400]);
  assert.equal(isPlainScreen(cleanScreen({ scheme: 'dark' })), false);
});
