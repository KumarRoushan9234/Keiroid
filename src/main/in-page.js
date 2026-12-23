// Runs Keiroid's scripts in a page as soon as its document is there. Electron holds a script back until the page's last
// file has arrived, so one tracker or advert that never answers would hold up every read of a page that is already usable.

/** Pages whose document is complete (files may still be coming). @type {WeakSet<Electron.WebContents>} */
const ready = new WeakSet();

/** Follow a tab's page from the start. @param {Electron.WebContents} wc */
export function watchDocument(wc) {
  wc.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) ready.delete(wc); });
  wc.on('dom-ready', () => { ready.add(wc); });
}

/** @param {Electron.WebContents} wc */
export const documentReady = (wc) => ready.has(wc);

/**
 * @param {Electron.WebContents} wc @param {number} world  0 is the page's own. @param {string} code @param {boolean} [gesture]
 * @returns {Promise<any>}
 */
export function runInPage(wc, world, code, gesture = false) {
  // The same call without the wait. Electron has no public name for it, so the normal one is the fallback.
  const direct = /** @type {any} */ (wc)._executeJavaScript;
  if (ready.has(wc) && typeof direct === 'function') return direct.call(wc, world, [{ code }], gesture);
  return world === 0 ? wc.executeJavaScript(code, gesture) : wc.executeJavaScriptInIsolatedWorld(world, [{ code }], gesture);
}
