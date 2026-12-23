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

/** "/" separates folders. @param {unknown} name */
const folderName = (name) => (typeof name === 'string' ? name.replaceAll('/', '-').trim() : '');
