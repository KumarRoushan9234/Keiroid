import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readSource, sources } from '../src/main/import.js';

/** A Chromium time: microseconds since 1601. @param {number} ms */
const chromium = (ms) => String((BigInt(ms) + 11_644_473_600_000n) * 1000n);

/**
 * A profile folder with a real-format History database and Bookmarks file.
 * @param {string} dir
 * @param {{ pages: [string, string, number, number, boolean][], marks: [string, string][] }} content
 */
function profile(dir, { pages, marks }) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'History'));
  db.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER, hidden INTEGER)');
  const add = db.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?)');
  for (const [url, title, visits, at, hidden] of pages) add.run(url, title, visits, BigInt(chromium(at)), hidden ? 1 : 0);
  db.close();
  fs.writeFileSync(path.join(dir, 'Bookmarks'), JSON.stringify({
    roots: { bookmark_bar: { name: 'Bookmarks bar', type: 'folder', children: marks.map(([name, url]) => ({ type: 'url', name, url, date_added: chromium(1_700_000_000_000) })) }, other: { name: 'Other bookmarks', children: [] } },
  }));
}

test('import: finds every profile of every browser and reads each one', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-import-'));
  const where = { home, platform: /** @type {const} */ ('linux') };
  const chrome = path.join(home, '.config', 'google-chrome');
  profile(path.join(chrome, 'Default'), { pages: [['https://example.com/a', 'A', 3, 1_700_000_000_000, false], ['https://hidden.example/', 'Hidden', 1, 1_700_000_000_000, true]], marks: [['Docs', 'https://docs.example/']] });
  profile(path.join(chrome, 'Profile 2'), { pages: [['https://work.example/', 'Work', 1, 1_700_000_100_000, false]], marks: [] });
  fs.mkdirSync(path.join(chrome, 'Profile 3'), { recursive: true }); // no history or bookmarks: not listed
  fs.mkdirSync(path.join(chrome, 'Crashpad'), { recursive: true });
  fs.writeFileSync(path.join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Personal' }, 'Profile 2': { name: 'Work' } } } }));
  profile(path.join(home, '.config', 'microsoft-edge', 'Default'), { pages: [['https://edge.example/', 'Edge page', 2, 1_700_000_200_000, false]], marks: [['Edge mark', 'https://edge-mark.example/']] });

  const listed = sources(where);
  assert.deepEqual(listed.map((s) => [s.id, s.name]), [['chrome:Default', 'Chrome (Personal)'], ['chrome:Profile 2', 'Chrome (Work)'], ['edge:Default', 'Edge']]);

  const personal = readSource('chrome:Default', where);
  assert.equal(personal.history.length, 1, 'hidden rows are skipped');
  assert.deepEqual([personal.history[0].url, personal.history[0].visits, personal.history[0].lastAt], ['https://example.com/a', 3, 1_700_000_000_000]);
  assert.deepEqual(personal.bookmarks.map((b) => [b.url, b.folder, b.addedAt]), [['https://docs.example/', 'Chrome (Personal)/Bookmarks bar', 1_700_000_000_000]]);

  assert.equal(readSource('chrome:Profile 2', where).history[0].url, 'https://work.example/');
  assert.equal(readSource('edge:Default', where).bookmarks[0].folder, 'Edge/Bookmarks bar');
  // Two profiles with the same name stay tellable apart.
  fs.writeFileSync(path.join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Sam' }, 'Profile 2': { name: 'Sam' } } } }));
  assert.deepEqual(sources(where).filter((s) => s.id.startsWith('chrome')).map((s) => s.name), ['Chrome (Sam, Default)', 'Chrome (Sam, Profile 2)']);
  assert.throws(() => readSource('brave:Default', where), /not on this computer/);
  fs.rmSync(home, { recursive: true, force: true });
});

test('import: a browser that is not installed is not listed', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-import-'));
  assert.deepEqual(sources({ home, platform: 'linux' }), []);
  fs.rmSync(home, { recursive: true, force: true });
});
