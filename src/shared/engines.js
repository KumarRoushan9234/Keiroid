// Search engines: built-in list, address bar keywords, custom engines. Pure, shared by main, the UI and tests.

/**
 * @typedef {object} Engine
 * @property {string} id
 * @property {string} name
 * @property {string} keyword  Typed before a query in the address bar: "g rust".
 * @property {string} url      `%s` is replaced by the query.
 * @property {string} [group]  Heading in the Settings list.
 * @property {'zdr'} [privacy]  Only KeiroLabs claims zero data retention (ZDR) in Keiroid: it is our own service and the user can turn ZDR off.
 *   Every other engine sees your IP address and may log it, so none is labelled private.
 * @property {boolean} [needsKey]  Runs on the user's KeiroLabs API key (paid credits). Keiro itself needs none (a few searches a day).
 */

/** @type {Engine[]} */
export const ENGINES = [
  { id: 'keiro', name: 'Keiro', keyword: 'k', url: 'keiroid://search?q=%s', group: 'Keiro', privacy: 'zdr' },
  { id: 'keiro-search', name: 'Keiro Search', keyword: 'ks', url: 'keiroid://search?m=search&q=%s', group: 'Keiro', privacy: 'zdr', needsKey: true },
  { id: 'keiro-lite', name: 'Keiro Lite', keyword: 'kl', url: 'keiroid://search?m=lite&q=%s', group: 'Keiro', privacy: 'zdr', needsKey: true },
  { id: 'keiro-deep', name: 'Keiro Deep', keyword: 'kd', url: 'keiroid://search?deep=1&q=%s', group: 'Keiro', privacy: 'zdr', needsKey: true },
  { id: 'google', name: 'Google', keyword: 'g', url: 'https://www.google.com/search?q=%s', group: 'Web' },
  { id: 'bing', name: 'Bing', keyword: 'b', url: 'https://www.bing.com/search?q=%s', group: 'Web' },
  { id: 'duckduckgo', name: 'DuckDuckGo', keyword: 'd', url: 'https://duckduckgo.com/?q=%s', group: 'Web' },
  { id: 'brave', name: 'Brave Search', keyword: 'br', url: 'https://search.brave.com/search?q=%s', group: 'Web' },
  { id: 'yahoo', name: 'Yahoo', keyword: 'yh', url: 'https://search.yahoo.com/search?p=%s', group: 'Web' },
  { id: 'startpage', name: 'Startpage', keyword: 'sp', url: 'https://www.startpage.com/do/search?q=%s', group: 'Web' },
  { id: 'kagi', name: 'Kagi', keyword: 'kg', url: 'https://kagi.com/search?q=%s', group: 'Web' },
  { id: 'ecosia', name: 'Ecosia', keyword: 'eco', url: 'https://www.ecosia.org/search?q=%s', group: 'Web' },
  { id: 'qwant', name: 'Qwant', keyword: 'qw', url: 'https://www.qwant.com/?q=%s', group: 'Web' },
  { id: 'mojeek', name: 'Mojeek', keyword: 'mj', url: 'https://www.mojeek.com/search?q=%s', group: 'Web' },
  { id: 'swisscows', name: 'Swisscows', keyword: 'sc', url: 'https://swisscows.com/en/web?query=%s', group: 'Web' },
  { id: 'metager', name: 'MetaGer', keyword: 'mg', url: 'https://metager.org/meta/meta.ger3?eingabe=%s', group: 'Web' },
  { id: 'presearch', name: 'Presearch', keyword: 'ps', url: 'https://presearch.com/search?q=%s', group: 'Web' },
  { id: 'yep', name: 'Yep', keyword: 'yep', url: 'https://yep.com/web?q=%s', group: 'Web' },
  { id: 'marginalia', name: 'Marginalia', keyword: 'mar', url: 'https://search.marginalia.nu/search?query=%s', group: 'Web' },
  { id: 'exa', name: 'Exa', keyword: 'exa', url: 'https://exa.ai/search?q=%s', group: 'Web' },
  { id: 'yandex', name: 'Yandex', keyword: 'ya', url: 'https://yandex.com/search/?text=%s', group: 'Web' },
  { id: 'baidu', name: 'Baidu', keyword: 'bd', url: 'https://www.baidu.com/s?wd=%s', group: 'Web' },
  { id: 'naver', name: 'Naver', keyword: 'nv', url: 'https://search.naver.com/search.naver?query=%s', group: 'Web' },
  { id: 'wikipedia', name: 'Wikipedia', keyword: 'w', url: 'https://en.wikipedia.org/w/index.php?search=%s', group: 'Knowledge' },
  { id: 'wiktionary', name: 'Wiktionary', keyword: 'wt', url: 'https://en.wiktionary.org/w/index.php?search=%s', group: 'Knowledge' },
  { id: 'scholar', name: 'Google Scholar', keyword: 'gs', url: 'https://scholar.google.com/scholar?q=%s', group: 'Knowledge' },
  { id: 'arxiv', name: 'arXiv', keyword: 'ax', url: 'https://arxiv.org/search/?searchtype=all&query=%s', group: 'Knowledge' },
  { id: 'wolfram', name: 'Wolfram Alpha', keyword: 'wa', url: 'https://www.wolframalpha.com/input?i=%s', group: 'Knowledge' },
  { id: 'archive', name: 'Internet Archive', keyword: 'ia', url: 'https://archive.org/search?query=%s', group: 'Knowledge' },
  { id: 'translate', name: 'Google Translate', keyword: 'tr', url: 'https://translate.google.com/?sl=auto&op=translate&text=%s', group: 'Knowledge' },
  { id: 'github', name: 'GitHub', keyword: 'gh', url: 'https://github.com/search?q=%s', group: 'Code' },
  { id: 'stackoverflow', name: 'Stack Overflow', keyword: 'so', url: 'https://stackoverflow.com/search?q=%s', group: 'Code' },
  { id: 'mdn', name: 'MDN', keyword: 'mdn', url: 'https://developer.mozilla.org/search?q=%s', group: 'Code' },
  { id: 'devdocs', name: 'DevDocs', keyword: 'dd', url: 'https://devdocs.io/#q=%s', group: 'Code' },
  { id: 'npm', name: 'npm', keyword: 'npm', url: 'https://www.npmjs.com/search?q=%s', group: 'Code' },
  { id: 'pypi', name: 'PyPI', keyword: 'pypi', url: 'https://pypi.org/search/?q=%s', group: 'Code' },
  { id: 'crates', name: 'crates.io', keyword: 'crates', url: 'https://crates.io/search?q=%s', group: 'Code' },
  { id: 'docsrs', name: 'Docs.rs', keyword: 'drs', url: 'https://docs.rs/releases/search?query=%s', group: 'Code' },
  { id: 'gopkg', name: 'Go packages', keyword: 'gopkg', url: 'https://pkg.go.dev/search?q=%s', group: 'Code' },
  { id: 'grepapp', name: 'grep.app', keyword: 'grep', url: 'https://grep.app/search?q=%s', group: 'Code' },
  { id: 'sourcegraph', name: 'Sourcegraph', keyword: 'sg', url: 'https://sourcegraph.com/search?q=%s', group: 'Code' },
  { id: 'nuget', name: 'NuGet', keyword: 'nuget', url: 'https://www.nuget.org/packages?q=%s', group: 'Code' },
  { id: 'rubygems', name: 'RubyGems', keyword: 'gem', url: 'https://rubygems.org/search?query=%s', group: 'Code' },
  { id: 'packagist', name: 'Packagist', keyword: 'php', url: 'https://packagist.org/?query=%s', group: 'Code' },
  { id: 'maven', name: 'Maven Central', keyword: 'mvn', url: 'https://central.sonatype.com/search?q=%s', group: 'Code' },
  { id: 'hn', name: 'Hacker News', keyword: 'hn', url: 'https://hn.algolia.com/?q=%s', group: 'Code' },
  { id: 'huggingface', name: 'Hugging Face', keyword: 'hf', url: 'https://huggingface.co/search/full-text?q=%s', group: 'Code' },
  { id: 'dockerhub', name: 'Docker Hub', keyword: 'dh', url: 'https://hub.docker.com/search?q=%s', group: 'Code' },
  { id: 'caniuse', name: 'Can I use', keyword: 'ciu', url: 'https://caniuse.com/?search=%s', group: 'Code' },
  { id: 'archwiki', name: 'ArchWiki', keyword: 'aw', url: 'https://wiki.archlinux.org/index.php?search=%s', group: 'Code' },
  { id: 'youtube', name: 'YouTube', keyword: 'yt', url: 'https://www.youtube.com/results?search_query=%s', group: 'Media' },
  { id: 'images', name: 'Google Images', keyword: 'img', url: 'https://www.google.com/search?udm=2&q=%s', group: 'Media' },
  { id: 'maps', name: 'Google Maps', keyword: 'map', url: 'https://www.google.com/maps/search/%s', group: 'Media' },
  { id: 'news', name: 'Google News', keyword: 'news', url: 'https://news.google.com/search?q=%s', group: 'Media' },
  { id: 'osm', name: 'OpenStreetMap', keyword: 'osm', url: 'https://www.openstreetmap.org/search?query=%s', group: 'Media' },
  { id: 'reddit', name: 'Reddit', keyword: 'rd', url: 'https://www.reddit.com/search/?q=%s', group: 'Media' },
  { id: 'x', name: 'X', keyword: 'x', url: 'https://x.com/search?q=%s', group: 'Media' },
  { id: 'imdb', name: 'IMDb', keyword: 'imdb', url: 'https://www.imdb.com/find/?q=%s', group: 'Media' },
  { id: 'amazon', name: 'Amazon', keyword: 'amz', url: 'https://www.amazon.com/s?k=%s', group: 'Shopping' },
  { id: 'amazonin', name: 'Amazon.in', keyword: 'amzin', url: 'https://www.amazon.in/s?k=%s', group: 'Shopping' },
  { id: 'ebay', name: 'eBay', keyword: 'eb', url: 'https://www.ebay.com/sch/i.html?_nkw=%s', group: 'Shopping' },
  { id: 'flipkart', name: 'Flipkart', keyword: 'fk', url: 'https://www.flipkart.com/search?q=%s', group: 'Shopping' },
];

/** KeiroLabs' own search kinds, the first section in Settings. */
export const KEIRO_IDS = ENGINES.filter((e) => e.group === 'Keiro').map((e) => e.id);

/** Engines renamed since they were saved. */
export const RENAMED_ENGINES = /** @type {Record<string, string>} */ ({ 'keiro-fast': 'keiro-search' });

/** The engines most people know, for their own section in Settings. */
export const POPULAR_IDS = ['google', 'bing', 'duckduckgo', 'brave', 'yahoo', 'ecosia', 'yandex', 'baidu'];

/** Engines whose name, keyword or group has every word of the query. @param {Engine[]} engines @param {string} query */
export function findEngines(engines, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return engines.filter((e) => words.every((w) => `${e.name} ${e.keyword} ${e.group ?? ''}`.toLowerCase().includes(w)));
}

/** Shown as chips on the new tab page (plus your default if it isn't here). */
export const CHIP_IDS = ['keiro', 'google', 'duckduckgo', 'brave', 'github', 'youtube'];

/** Used when a Keiro engine that needs a key is the default but no KeiroLabs key is set. */
export const FALLBACK_ID = 'keiro';

/** Where Keiro sends a search once the day's keyless searches are used up and there is no key. */
export const KEYLESS_FALLBACK_ID = 'duckduckgo';

/** Engines that work for this user: the ones that need a KeiroLabs key only when there is one. @param {Engine[]} engines @param {boolean} hasKey */
export const usableEngines = (engines, hasKey) => engines.filter((e) => hasKey || !e.needsKey);

export const MAX_CUSTOM = 20;

/** Custom engines get the id `custom:<keyword>`. @param {Engine[]} custom */
export function allEngines(custom = []) {
  return [...ENGINES, ...custom.map((e) => ({ ...e, id: `custom:${e.keyword}` }))];
}

/** @param {string} id @param {Engine[]} custom */
export function engineById(id, custom = []) {
  return allEngines(custom).find((e) => e.id === id);
}

/** @param {string} keyword @param {Engine[]} custom */
export function engineByKeyword(keyword, custom = []) {
  const k = keyword.toLowerCase();
  // Custom keywords win, so you can point "g" somewhere else.
  return allEngines(custom).reverse().find((e) => e.keyword === k);
}

/** The search URL for a query. Keiro search stays on keiroid:// with form-style encoding. @param {Engine} engine @param {string} query */
export function engineUrl(engine, query) {
  if (engine.url.startsWith('keiroid://')) {
    const url = new URL(engine.url.replace('%s', ''));
    url.searchParams.set('q', query);
    return url.toString();
  }
  return engine.url.replace('%s', encodeURIComponent(query));
}

/** Untrusted list (settings file or UI) to valid custom engines. @param {unknown} input @returns {Engine[]} */
export function cleanCustomEngines(input) {
  if (!Array.isArray(input)) return [];
  /** @type {Engine[]} */
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    const name = typeof raw?.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    const keyword = typeof raw?.keyword === 'string' ? raw.keyword.trim().toLowerCase() : '';
    const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
    if (!name || !/^[a-z0-9]{1,12}$/.test(keyword) || seen.has(keyword)) continue;
    if (url.length > 500 || (url.match(/%s/g) ?? []).length !== 1) continue;
    try {
      if (new URL(url.replace('%s', 'x')).protocol !== 'https:') continue;
    } catch {
      continue;
    }
    seen.add(keyword);
    out.push({ id: `custom:${keyword}`, name, keyword, url });
    if (out.length >= MAX_CUSTOM) break;
  }
  return out;
}
