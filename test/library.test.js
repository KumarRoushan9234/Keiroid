import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Library } from '../src/main/library.js';
import { chromeTime, parseBookmarks } from '../src/main/import.js';

test('history: visits count up, titles update, only web pages are kept', () => {
  const lib = new Library(':memory:');
  lib.visit('https://github.com/', 'GitHub');
  lib.visit('https://github.com/', '');
  lib.visit('keiroid://newtab/', 'New tab');
  lib.visit('file:///C:/secret.txt', 'secret');
  const [entry, ...rest] = lib.history();
  assert.equal(rest.length, 0);
  assert.equal(entry.visits, 2);
  assert.equal(entry.title, 'GitHub');
  lib.setTitle('https://github.com/', 'GitHub: code');
  assert.equal(lib.history('code')[0].title, 'GitHub: code');
  assert.equal(lib.history('100%').length, 0, 'a typed % matches itself, not everything');
  lib.forget('https://github.com/');
  assert.equal(lib.history().length, 0);
});

test('suggestions: bookmarks first, host matches before mentions, no duplicates', () => {
  const lib = new Library(':memory:');
  const now = Date.now();
  lib.visit('https://news.example.com/about-github', 'An article about git', now);
  for (let i = 0; i < 5; i++) lib.visit('https://github.com/', 'GitHub', now);
  lib.visit('https://www.gitlab.com/', 'GitLab', now);
  lib.addBookmark('https://git-scm.com/docs', 'Git docs');
  const s = lib.suggest('git');
  assert.equal(s[0].url, 'https://git-scm.com/docs');
  assert.equal(s[0].kind, 'bookmark');
  assert.deepEqual(s.slice(1, 3).map((x) => x.url).sort(), ['https://github.com/', 'https://www.gitlab.com/']);
  assert.equal(s.at(-1)?.url, 'https://news.example.com/about-github');
  lib.addBookmark('https://github.com/', 'GitHub');
  assert.equal(lib.suggest('github').filter((x) => x.url === 'https://github.com/').length, 1);
  assert.deepEqual(lib.suggest('  '), []);
});

test('bookmarks: add once, remove, clear history keeps bookmarks', () => {
  const lib = new Library(':memory:');
  assert.equal(lib.addBookmark('https://a.dev/', 'A'), true);
  lib.addBookmark('https://a.dev/', 'A again');
  assert.equal(lib.addBookmark('javascript:alert(1)', 'x'), false);
  assert.equal(lib.bookmarks().length, 1);
  assert.equal(lib.isBookmarked('https://a.dev/'), true);
  lib.visit('https://a.dev/', 'A');
  lib.clearHistory();
  assert.equal(lib.history().length, 0);
  assert.equal(lib.bookmarks().length, 1);
  lib.removeBookmark('https://a.dev/');
  assert.equal(lib.isBookmarked('https://a.dev/'), false);
});

test('import: merges with what is there, skips non-web URLs, counts what was added', () => {
  const lib = new Library(':memory:');
  lib.visit('https://a.dev/', 'A');
  const added = lib.import({
    history: [{ url: 'https://a.dev/', title: 'Old A', visits: 9, lastAt: 1 }, { url: 'https://b.dev/', title: 'B', visits: 3, lastAt: 2 }, { url: 'chrome://settings', title: 'x', visits: 1, lastAt: 3 }],
    bookmarks: [{ url: 'https://b.dev/', title: 'B', folder: 'Chrome/Bar', addedAt: 4 }],
  });
  assert.deepEqual(added, { history: 1, bookmarks: 1 }, 'a.dev was already there: merged, not counted');
  const a = lib.history('a.dev')[0];
  assert.equal(a.visits, 9);
  assert.equal(a.title, 'A', 'our own title wins');
  assert.equal(lib.bookmarks()[0].folder, 'Chrome/Bar');
});

test('chromium import: times and nested bookmark folders', () => {
  assert.equal(chromeTime('13300000000000000'), 13300000000000 - 11644473600000);
  assert.equal(chromeTime(0), 0);
  const json = JSON.stringify({ roots: {
    bookmark_bar: { name: 'Bookmarks bar', type: 'folder', children: [
      { type: 'url', name: 'Docs', url: 'https://docs.dev/', date_added: '13300000000000000' },
      { type: 'folder', name: 'Work', children: [{ type: 'url', name: 'CI', url: 'https://ci.dev/' }] },
    ] },
    other: { name: 'Other bookmarks', type: 'folder', children: [{ type: 'url', name: 'X', url: 'https://x.dev/' }] },
  } });
  const marks = parseBookmarks(json);
  assert.deepEqual(marks.map((m) => [m.url, m.folder]), [
    ['https://docs.dev/', 'Bookmarks bar'], ['https://ci.dev/', 'Bookmarks bar/Work'], ['https://x.dev/', 'Other bookmarks'],
  ]);
});

test('chromium import: reads a History file with real-size timestamps, skips hidden rows', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { readHistory } = await import('../src/main/import.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const file = path.join(os.tmpdir(), `keiro-test-history-${process.pid}.sqlite`);
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INT, last_visit_time INT, hidden INT DEFAULT 0)');
  const now = (BigInt(Date.now()) + 11644473600000n) * 1000n;
  db.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?)').run('https://a.dev/', 'A', 3, now, 0);
  db.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?)').run('https://h.dev/', 'H', 1, now, 1);
  db.close();
  try {
    const rows = readHistory(file);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].visits, 3);
    assert.ok(Math.abs(rows[0].lastAt - Date.now()) < 60_000);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('import: importing the same pages again counts none as added', () => {
  const lib = new Library(':memory:');
  const data = { history: [{ url: 'https://a.example/', title: 'A', visits: 2, lastAt: 1000 }, { url: 'https://b.example/', title: 'B', visits: 1, lastAt: 2000 }], bookmarks: [] };
  assert.equal(lib.import(data).history, 2);
  assert.equal(lib.import(data).history, 0);
  assert.equal(lib.import({ history: [...data.history, { url: 'https://c.example/', title: 'C', visits: 1, lastAt: 3000 }], bookmarks: [] }).history, 1);
  lib.close();
});

test('history: it stays within its limit as you browse, not only after an import', () => {
  const lib = new Library(':memory:', { maxHistory: 50 });
  for (let i = 0; i < 400; i++) lib.visit(`https://a.example/${i}`, 'A', 1000 + i);
  const { total } = lib.browse({}, 0, 1);
  assert.ok(total < 400, `${total} kept`);
  assert.equal(lib.history('', 1)[0].url, 'https://a.example/399');
  lib.close();
});
