// What a page an agent's script ran in may still reach. The script can send on what the agent read in the user's own pages
// (fetch, a picture's address, a form, a new page), at once or later: a site neither of them has been to needs the user's yes.
import { isLocalDev } from '../shared/address.js';

/** @typedef {{ sites: Set<string>, own: { site: string, tab: number, sensitive: boolean } | null }} Been */
/** @typedef {{ been: Been, agent: string, handsOff: boolean, sites: Set<string>, asking: Map<string, Promise<boolean>>, refused: boolean }} Watch */
/** @typedef {{ url: string, resourceType: string, webContentsId?: number }} Request */

/** A click this recent sent the user's own tab to the next page, not the script. */
const CLICK_MS = 1000;
/** A page can still send a last message as it goes. */
const LEAVING_MS = 5000;

export class ScriptWatch {
  /**
   * @param {object} deps
   * @param {import('./tabs.js').Tabs} deps.tabs
   * @param {(url: string) => string} deps.siteOf
   * @param {(site: string, url: string) => boolean} deps.known  The user has been there, or allows it.
   * @param {() => boolean} deps.on
   * @param {(tab: import('./tabs.js').Tab, agent: string, action: string, site: string) => Promise<boolean>} deps.ask
   */
  constructor(deps) {
    this.deps = deps;
    /** By tab. @type {Map<number, Watch>} */
    this.pages = new Map();
    /** Pages just left, with when. @type {Map<number, { watch: Watch, at: number }>} */
    this.left = new Map();
    deps.tabs.on('document', (/** @type {import('./tabs.js').Tab} */ tab) => {
      const watch = this.pages.get(tab.id);
      if (watch) this.left.set(tab.id, { watch, at: Date.now() });
      this.pages.delete(tab.id);
    });
    deps.tabs.on('removed', (/** @type {number} */ id) => { this.pages.delete(id); this.left.delete(id); });
  }

  /** Before a script runs in a tab. @param {import('./tabs.js').Tab} tab @param {{ been: Been, agent: string, handsOff: boolean }} by */
  start(tab, { been, agent, handsOff }) {
    const before = this.pages.get(tab.id);
    if (before?.been === been) return;
    // What the page itself already talks to is not the script's doing.
    const sites = new Set([tab.wc.getURL(), ...tab.network.map((n) => n.url)].map(this.deps.siteOf));
    this.pages.set(tab.id, { been, agent, handsOff, sites, asking: new Map(), refused: false });
  }

  /** Whether a question about a tab's script is open. @param {number} tabId */
  waits(tabId) {
    return Boolean(this.pages.get(tabId)?.asking.size);
  }

  /** Whether a request may go out; a promise while the user decides. @param {Request} request @returns {boolean | Promise<boolean>} */
  allows({ url, resourceType, webContentsId }) {
    if (!this.pages.size && !this.left.size) return true;
    const { tabs, siteOf, known, on } = this.deps;
    const tab = webContentsId === undefined ? undefined : tabs.get(webContentsId);
    if (!tab || !/^(https?|wss?):/.test(url)) return true;
    const main = resourceType === 'mainFrame';
    // A page the script opened: its address can carry something too.
    const opened = main && !tab.wc.getURL() && tab.opener !== null ? this.pages.get(tab.opener) : undefined;
    const gone = this.left.get(tab.id);
    if (gone && Date.now() - gone.at > LEAVING_MS) this.left.delete(tab.id);
    const watch = this.pages.get(tab.id) ?? opened ?? (resourceType === 'ping' ? this.left.get(tab.id)?.watch : undefined);
    if (!watch?.been.own || !on() || isLocalDev(url)) return true;
    // Hands-off already covers new sites, except with what a bank or mailbox showed.
    if (watch.handsOff && !watch.been.own.sensitive) return true;
    const site = siteOf(url.replace(/^ws/, 'http')) || new URL(url).hostname;
    if (watch.sites.has(site) || watch.been.sites.has(site) || known(site, url)) return true;
    if (main && tab.owner === 'user' && !tab.busy && Date.now() - Math.max(tab.pressedAt, tab.sentAt) < CLICK_MS) return true;
    if (watch.refused) return false;
    const open = watch.asking.get(site);
    if (open) return open;
    // One question at a time: after a no, the page reaches nothing new at all.
    const answer = Promise.all(watch.asking.values()).then(async () => {
      if (watch.refused) return false;
      const ok = await this.deps.ask(tab, watch.agent, `let its script on this page reach ${site}, a site you have never visited, after reading your ${watch.been.own?.site} page`, site);
      if (ok) watch.been.sites.add(site);
      else watch.refused = true;
      return ok;
    }).finally(() => watch.asking.delete(site));
    watch.asking.set(site, answer);
    return answer;
  }
}
