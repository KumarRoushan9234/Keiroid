// Calls into page-script.js inside a page's isolated world (the secret guard's), loading it on first use per document.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInPage } from './in-page.js';
import { GUARD_FILE, GUARD_WORLD as WORLD_ID } from './secrets.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** @type {string | undefined} */
let libraryCode;
function library() {
  libraryCode ??= [
    fs.readFileSync(GUARD_FILE, 'utf8'),
    fs.readFileSync(require.resolve('@mozilla/readability/Readability.js'), 'utf8'),
    fs.readFileSync(require.resolve('turndown/lib/turndown.browser.umd.js'), 'utf8'),
    fs.readFileSync(path.join(here, '..', 'page', 'page-script.js'), 'utf8'),
  ].join(';\n');
  return libraryCode;
}

/**
 * Call window.__keiro[method](...args) in the page. Arguments are JSON, never pasted as code.
 * @param {Electron.WebContents} wc
 * @param {'read' | 'target' | 'focus' | 'choose' | 'scroll' | 'activeIsProtected' | 'pressSays' | 'pick' | 'fileInput' | 'waitFor' | 'mark' | 'unmark' | 'quiet' | 'spotOf' | 'seek' | 'partAt'} method
 * @param {unknown[]} args
 * @returns {Promise<any>}
 */
export async function pageCall(wc, method, ...args) {
  // A tab that never committed a page (a link that was a download, say) would make the script below wait forever.
  if (!wc.getURL()) throw new Error('Nothing loaded in this tab. If the link was a file: the downloads tool says how it is going (call more for it first).');
  const loaded = await runInPage(wc, WORLD_ID, 'typeof window.__keiro === "object"');
  if (!loaded) await runInPage(wc, WORLD_ID, library());
  const call = `window.__keiro[${JSON.stringify(method)}](...${JSON.stringify(args)})`;
  return runInPage(wc, WORLD_ID, call);
}

/**
 * @typedef {object} PageRead
 * @property {string} title
 * @property {string} url
 * @property {string} markdown
 * @property {string[]} elements
 * @property {string[]} warnings
 * @property {number} hiddenCount
 */

/**
 * @param {Electron.WebContents} wc @param {'auto' | 'article' | 'full'} mode
 * @param {{ all?: boolean, find?: string }} [options]  all: every control, not just the ones near the screen. find: only controls containing this text.
 * @returns {Promise<PageRead>}
 */
export function readPage(wc, mode = 'auto', options = {}) {
  return pageCall(wc, 'read', mode, options);
}

/** The page as LLM context: a source line, then markdown. @param {PageRead} page */
export function asContext(page) {
  return `# ${page.title || page.url}\nSource: ${page.url}\n\n${page.markdown}`;
}
