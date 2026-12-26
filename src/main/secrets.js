// Main's side of the secret guard (src/page/secret-guard.js): what agents may do on a page with a password, card or code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY_PATTERN } from '../shared/api-keys.js';
import { runInPage } from './in-page.js';

/** The isolated world preloads run in, where the guard lives. Pages can't reach it. */
export const GUARD_WORLD = 999;
export const GUARD_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'page', 'secret-guard.js');
const GUARD_TIMEOUT_MS = 3000;

/** @type {string | undefined} */
let guardCode;

/**
 * Run an expression on the guard. The guard is put in place first if a page somehow has none.
 * @param {Electron.WebContents} wc @param {string} expression @returns {Promise<any>}
 */
function onGuard(wc, expression) {
  guardCode ??= fs.readFileSync(GUARD_FILE, 'utf8');
  return runInPage(wc, GUARD_WORLD, `${guardCode}\n;window.__keiroSecrets.${expression}`);
}

/** Like onGuard, but fails instead of waiting forever on a page that is stuck. @param {Electron.WebContents} wc @param {string} expression */
async function ask(wc, expression) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The page did not answer in time. Try again.')), GUARD_TIMEOUT_MS); });
  try {
    return await Promise.race([onGuard(wc, expression), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** @param {Electron.WebContents} wc @returns {Promise<boolean>} */
export const hasSecrets = async (wc) => (await ask(wc, 'has()')) !== false;

/** Whether the page shows an API key as text. @param {Electron.WebContents} wc @returns {Promise<boolean>} */
export const showsKeys = async (wc) => (await ask(wc, `showsKeys(${JSON.stringify(KEY_PATTERN)})`)) !== false;

/** @param {Electron.WebContents} wc @returns {Promise<boolean>} */
export const wasScripted = async (wc) => (await ask(wc, 'wasScripted()')) === true;

/** What must never reach an agent from this page. @param {Electron.WebContents} wc @returns {Promise<string[]>} */
export const secretValues = (wc) => ask(wc, 'values()');

/**
 * Note that an agent's script is on this page. If a secret field turns up there later, the page is loaded again first, so
 * nothing the script left behind can listen to what is typed.
 * @param {Electron.WebContents} wc
 */
export async function markScripted(wc) {
  void onGuard(wc, 'markScripted()').then((needed) => { if (needed === true && !wc.isDestroyed()) wc.reload(); }, () => {});
  if (!(await wasScripted(wc))) throw new Error('The page could not be checked. Try again.');
}

/** Every text field in a frame from another site, where a payment form usually lives. Runs in that frame. @param {boolean} on */
function coverFrame(on) {
  for (const f of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('input, textarea'))) {
    if (on) f.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
    else f.style.removeProperty('-webkit-text-fill-color');
  }
}

/** @param {Electron.WebContents} wc @param {boolean} on */
async function coverFrames(wc, on) {
  const main = wc.mainFrame;
  const others = main.framesInSubtree.filter((f) => f !== main && f.origin !== main.origin && /^https?:/.test(f.url));
  await Promise.race([
    Promise.allSettled(others.map((f) => f.executeJavaScript(`(${coverFrame})(${on})`))),
    new Promise((resolve) => { setTimeout(resolve, 1000); }),
  ]);
}

/**
 * Take a picture of a page (screenshot, PDF) with its secret fields and API keys blank.
 * @template T @param {Electron.WebContents} wc @param {() => Promise<T>} take @returns {Promise<T>}
 */
export async function withCover(wc, take) {
  await Promise.all([ask(wc, `cover(${JSON.stringify(KEY_PATTERN)})`), coverFrames(wc, true)]);
  try {
    return await take();
  } finally {
    await Promise.all([ask(wc, 'uncover()').catch(() => {}), coverFrames(wc, false).catch(() => {})]);
  }
}
