// What the address bar turns typed text into. Pure, so it is tested directly.
import { engineById, engineByKeyword, engineUrl } from './engines.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const NEW_TAB = 'keiroid://newtab';
const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'keiroid:', 'file:', 'about:']);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.(localhost|test))(:\d+)?([/?#].*)?$/i;
/** Host, port, and the rest from the first / ? or #. Letters of any alphabet: münchen.de. */
const HOST_LIKE = /^([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+)(:\d+)?([/?#].*)?$/u;
/** Routers, printers and other devices: they rarely have https, and an address you typed has no way back to http. */
const DEVICE_HOST = /^(\d{1,3}(\.\d{1,3}){3}|.+\.(local|lan|internal|home\.arpa))$/i;

/** Internal page addresses saved or typed under the product's old name. @param {string} url */
export const renamedUrl = (url) => url.replace(/^keiro:/i, 'keiroid:');

/** @param {string} query @param {boolean} deep */
export function searchUrl(query, deep = false) {
  const url = new URL('keiroid://search');
  url.searchParams.set('q', query);
  if (deep) url.searchParams.set('deep', '1');
  return url.toString();
}

/**
 * @typedef {object} SearchOptions
 * @property {string} [engine]  Default engine id. Keiroid when left out.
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
  const text = renamedUrl(input.trim());
  if (!text) return NEW_TAB;
  if (text.startsWith('?')) return searchUrl(text.slice(1).trim(), true);
  // A path is checked before the keyword and space rules: folder names have spaces, and "C:" looks like a scheme.
  const file = typedPath(text);
  if (file) return fileUrlOf(file);
  const keyword = /^(\S{1,12})\s+(.+)$/.exec(text);
  const byKeyword = keyword && engineByKeyword(keyword[1], options.custom);
  if (keyword && byKeyword) return engineUrl(byKeyword, keyword[2].trim());
  if (/\s/.test(text)) return search(text);
  if (/^[a-z][\w+.-]*:/i.test(text) && !/^[\w.-]+:\d+([/?#]|$)/.test(text)) {
    try {
      const url = new URL(text);
      if (ALLOWED_SCHEMES.has(url.protocol)) return url.toString();
    } catch {
      // not a URL after all: search for it
    }
    return search(text);
  }
  if (LOCAL_HOST.test(text)) return `http://${text}`;
  const host = HOST_LIKE.exec(text)?.[1];
  if (host && DEVICE_HOST.test(host)) return `http://${text}`;
  // Nothing on the web ends in a number: 3.14 is a search.
  if (host && !/\.\d+$/.test(host)) return `https://${text}`;
  return search(text);
}

/** A path to a file on this computer: C:\x, C:/x, \\server\share\x, or /home/x (not on Windows, where a leading / is more likely a search). */
const FILE_PATH = /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/])/i;
const POSIX_PATH = /^\/(?!\/)[^\s]/;

/**
 * The file: URL for an absolute path, written out by hand so the same text gives the same URL on every system.
 * Names with spaces, brackets, # or ? are encoded.
 * @param {string} filePath
 */
export function fileUrlOf(filePath) {
  const slashes = filePath.replace(/\\/g, '/').replace(/%/g, '%25').replace(/#/g, '%23').replace(/\?/g, '%3F');
  return new URL(slashes.startsWith('//') ? `file:${slashes}` : `file:///${slashes.replace(/^\//, '')}`).href;
}

/** Typed text that is a file path, quotes ("Copy as path") removed; '' if it isn't one. @param {string} text */
export function typedPath(text) {
  const bare = text.replace(/^"(.*)"$/, '$1').trim();
  return FILE_PATH.test(bare) || (process.platform !== 'win32' && POSIX_PATH.test(bare)) ? bare : '';
}

/** What the address bar shows for a URL: internal pages show their query or nothing. @param {string} url */
export function displayUrl(url) {
  if (url === NEW_TAB || url === `${NEW_TAB}/` || url === 'about:blank') return '';
  if (url.startsWith('keiroid://search')) {
    const params = new URL(url).searchParams;
    return (params.get('deep') ? '?' : '') + (params.get('q') ?? '');
  }
  // Reader mode URLs carry a one-time token: show the page, not the token.
  if (url.startsWith('keiroid://reader')) return 'keiroid://reader';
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

/** Files the OS may hand Keiroid to open (it is registered for these). */
const OPENABLE = /\.(html?|xhtml|svg|pdf)$/i;

/**
 * What to open from a launch's arguments (the OS passing a link or a file): the first web link, or the first existing
 * web page file as a file: URL. Switches are skipped; nothing else is opened.
 * @param {string[]} args @param {(file: string) => boolean} exists @returns {string}
 */
export function launchTarget(args, exists) {
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.startsWith('-')) continue;
    if (/^https?:\/\//i.test(arg)) return arg;
    if (OPENABLE.test(arg) && path.isAbsolute(arg) && exists(arg)) return fileUrlOf(arg);
  }
  return '';
}
