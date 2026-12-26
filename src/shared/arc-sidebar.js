// Arc keeps what other browsers call bookmarks in its sidebar: spaces, with folders and tabs in them. Pure: import.js reads the file.

/**
 * The tabs in Arc's StorableSidebar.json, each with its folder path: "Work/Clients". Tabs that were only open, not pinned,
 * go in "<space>/Unpinned"; favourites belong to no space and go in "Favorites".
 * @param {string} json
 * @returns {{ url: string, title: string, folder: string }[]}
 */
export function parseArcSidebar(json) {
  /** @type {any[]} */
  const containers = JSON.parse(json)?.sidebar?.containers ?? [];
  const data = containers.find((c) => Array.isArray(c?.items) && Array.isArray(c?.spaces));
  if (!data) return [];
  // Lists alternate ids and objects; the objects carry their own id.
  const items = data.items.filter((/** @type {any} */ i) => i && typeof i === 'object' && i.id);
  const byId = new Map(items.map((/** @type {any} */ i) => [i.id, i]));

  /** The path each top container stands for. @type {Map<string, string>} */
  const places = new Map();
  data.spaces.filter((/** @type {any} */ s) => s && typeof s === 'object').forEach((/** @type {any} */ space, /** @type {number} */ n) => {
    const name = folderName(space.title) || `Space ${n + 1}`;
    const ids = space.newContainerIDs ?? [];
    ids.forEach((/** @type {any} */ marker, /** @type {number} */ i) => {
      if (marker && typeof marker === 'object' && typeof ids[i + 1] === 'string') places.set(ids[i + 1], 'unpinned' in marker ? `${name}/Unpinned` : name);
    });
  });

  /** @param {any} item */
  const folderOf = (item) => {
    /** @type {string[]} */
    const path = [];
    const seen = new Set();
    let up = item.parentID;
    while (byId.has(up) && !seen.has(up)) {
      seen.add(up); // a damaged file could loop
      const parent = byId.get(up);
      if (places.has(up)) break;
      const name = folderName(parent.title);
      if (name) path.unshift(name);
      up = parent.parentID;
    }
    return [places.get(up) ?? 'Favorites', ...path].join('/');
  };

  return items.flatMap((/** @type {any} */ item) => {
    const tab = item.data?.tab;
    if (typeof tab?.savedURL !== 'string') return [];
    return [{ url: tab.savedURL, title: String(item.title || tab.savedTitle || ''), folder: folderOf(item) }];
  });
}

/** Tabs taken from one Arc space, so a huge sidebar doesn't open hundreds. All of them are bookmarks as well. */
const MAX_SPACE_TABS = 40;

/**
 * Arc's spaces as Keiroid's: pinned tabs stay pinned, a folder becomes a tab group. Favourites belong to every space in Arc: they have no name here.
 * @param {ReturnType<typeof parseArcSidebar>} tabs
 * @returns {{ name: string, tabs: { url: string, title: string, pinned: boolean, group: string }[] }[]}
 */
export function arcSpaces(tabs) {
  /** @type {Map<string, { url: string, title: string, pinned: boolean, group: string }[]>} */
  const out = new Map();
  for (const { url, title, folder } of tabs) {
    const [place, ...path] = folder.split('/');
    const loose = path[0] === 'Unpinned';
    const group = (loose ? path.slice(1) : path).join(', ');
    const name = place === 'Favorites' ? '' : place;
    const list = out.get(name) ?? [];
    if (/^https?:/.test(url) && list.length < MAX_SPACE_TABS) list.push({ url, title, pinned: !loose && !group, group });
    out.set(name, list);
  }
  return [...out].map(([name, list]) => ({ name, tabs: list }));
}

/** "/" separates folders. @param {unknown} name */
const folderName = (name) => (typeof name === 'string' ? name.replaceAll('/', '-').trim() : '');
