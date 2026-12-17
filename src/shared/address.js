// What the address bar turns typed text into. Pure, so it is tested directly.
import { engineById, engineByKeyword, engineUrl } from './engines.js';
import { pathToFileURL } from 'node:url';

export const NEW_TAB = 'keiro://newtab';
const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'keiro:', 'file:', 'about:']);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.(localhost|test))(:\d+)?(\/.*)?$/i;
const HOST_LIKE = /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/;

/** @param {string} query @param {boolean} deep */
export function searchUrl(query, deep = false) {
  const url = new URL('keiro://search');
  url.searchParams.set('q', query);
  if (deep) url.searchParams.set('deep', '1');
  return url.toString();
}

/**
 * @typedef {object} SearchOptions
 * @property {string} [engine]  Default engine id. Keiro when left out.
 * @property {import('./engines.js').Engine[]} [custom]
 */

/** Search for text with the default engine, even if it looks like an address. @param {string} query @param {SearchOptions} [options] */
export function searchFor(query, options = {}) {
  const engine = engineById(options.engine ?? 'keiro', options.custom);
  return engine ? engineUrl(engine, query) : searchUrl(query);
}

/**
 * Typed text to a URL. "?question" runs a Keiro Deep Search, "g rust" searches with the engine whose keyword is "g",
 * and anything else that isn't a URL goes to the default engine.
 * @param {string} input
 * @param {SearchOptions} [options]
 */
export function toUrl(input, options = {}) {
  const search = (/** @type {string} */ q) => searchFor(q, options);
  const text = input.trim();
  if (!text) return NEW_TAB;
  if (text.startsWith('?')) return searchUrl(text.slice(1).trim(), true);
  const keyword = /^(\S{1,12})\s+(.+)$/.exec(text);
  const byKeyword = keyword && engineByKeyword(keyword[1], options.custom);
  if (keyword && byKeyword) return engineUrl(byKeyword, keyword[2].trim());
  if (/\s/.test(text)) return search(text);
  if (/^[a-z][\w+.-]*:/i.test(text) && !/^[\w-]+:\d+/.test(text)) {
    try {
      const url = new URL(text);
      if (ALLOWED_SCHEMES.has(url.protocol)) return url.toString();
    } catch {
      // not a URL after all: search for it
    }
    return search(text);
  }
  if (LOCAL_HOST.test(text)) return `http://${text}`;
  if (HOST_LIKE.test(text)) return `https://${text}`;
  return search(text);
}

/** What the address bar shows for a URL: internal pages show their query or nothing. @param {string} url */
export function displayUrl(url) {
  if (url === NEW_TAB || url === `${NEW_TAB}/` || url === 'about:blank') return '';
  if (url.startsWith('keiro://search')) {
    const params = new URL(url).searchParams;
    return (params.get('deep') ? '?' : '') + (params.get('q') ?? '');
  }
  // Reader mode URLs carry a one-time token: show the page, not the token.
  if (url.startsWith('keiro://reader')) return 'keiro://reader';
  return url;
}

/** Host without "www.", or '' for internal pages. @param {string} url */
export function hostOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** True for pages served from this computer, where agents may run scripts. @param {string} url */
export function isLocalDev(url) {
  try {
    const { protocol, host } = new URL(url);
    return (protocol === 'http:' || protocol === 'https:') && LOCAL_HOST.test(host);
  } catch {
    return false;
  }
}

/** Whether `url` is this local file (any #hash or ?query ignored). @param {string} url @param {string} file */
export function isFile(url, file) {
  try {
    const a = new URL(url), b = pathToFileURL(file);
    return a.protocol === 'file:' && decodeURIComponent(a.pathname).toLowerCase() === decodeURIComponent(b.pathname).toLowerCase();
  } catch {
    return false;
  }
}
