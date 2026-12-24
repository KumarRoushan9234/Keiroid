import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readSource, sources } from '../src/main/import.js';
import { parseArcSidebar } from '../src/shared/arc-sidebar.js';

const tab = (/** @type {string} */ id, /** @type {string} */ parentID, /** @type {string} */ savedURL, title = '') => ({ id, parentID, title, data: { tab: { savedURL, savedTitle: `Page ${id}` } } });
const list = (/** @type {{ id: string }[]} */ ...all) => all.flatMap((x) => [x.id, x]);
const SIDEBAR = JSON.stringify({ sidebar: { containers: [{ global: {} }, {
  spaces: list(/** @type {any} */ ({ id: 's1', title: 'Work', newContainerIDs: [{ pinned: {} }, 'p1', { unpinned: { _0: { shared: {} } } }, 'u1'] }), /** @type {any} */ ({ id: 's2', newContainerIDs: [{ pinned: {} }, 'p2'] })),
  items: list(
    /** @type {any} */ ({ id: 'p1', data: { itemContainer: {} } }), /** @type {any} */ ({ id: 'f1', parentID: 'p1', title: 'Clients/EU', data: { list: {} } }),
    tab('t1', 'f1', 'https://client.example/', 'Renamed'), tab('t2', 'p1', 'https://mail.example/'), tab('t3', 'u1', 'https://later.example/'),
    tab('t4', 'p2', 'https://home.example/'), tab('t5', 'top', 'https://fav.example/'),
    /** @type {any} */ ({ id: 'loop', parentID: 'loop', title: 'Loop' }), tab('t6', 'loop', 'https://loop.example/'),
  ),
}] } });

test('arc import: spaces and folders become bookmark folders, with the names people gave', () => {
  assert.deepEqual(parseArcSidebar(SIDEBAR).map((b) => [b.folder, b.title, b.url]), [
    ['Work/Clients-EU', 'Renamed', 'https://client.example/'], ['Work', 'Page t2', 'https://mail.example/'], ['Work/Unpinned', 'Page t3', 'https://later.example/'],
    ['Space 2', 'Page t4', 'https://home.example/'], ['Favorites', 'Page t5', 'https://fav.example/'], ['Favorites/Loop', 'Page t6', 'https://loop.example/'],
  ]);
  assert.deepEqual(parseArcSidebar('{}'), []);
});

test('arc import: found on Windows and on a Mac, and the sidebar comes once', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-arc-'));
  try {
    const local = path.join(home, 'local');
    for (const [where, arc] of /** @type {const} */ ([
      [{ home, local, platform: 'win32' }, path.join(local, 'Packages', 'TheBrowserCompany.Arc_ttt1ap7aakyb4', 'LocalCache', 'Local', 'Arc')],
      [{ home, local, platform: 'darwin' }, path.join(home, 'Library', 'Application Support', 'Arc')],
    ])) {
      for (const profile of ['Default', 'Profile 1']) {
        fs.mkdirSync(path.join(arc, 'User Data', profile), { recursive: true });
        fs.writeFileSync(path.join(arc, 'User Data', profile, 'Bookmarks'), '{}');
      }
      fs.writeFileSync(path.join(arc, 'StorableSidebar.json'), SIDEBAR);
      assert.deepEqual(sources(where).map((s) => s.id), ['arc:Default', 'arc:Profile 1']);
      assert.equal(readSource('arc:Default', where).bookmarks[0].folder, 'Arc (Default)/Work/Clients-EU');
      assert.equal(readSource('arc:Profile 1', where).bookmarks.length, 0);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
