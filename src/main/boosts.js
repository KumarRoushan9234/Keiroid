// Puts the user's own look for a site (shared/boosts.js) into its pages: the user's tabs only, never an agent's.
import { boostCss, hidePart } from '../shared/boosts.js';
import { closest, siteOfRule } from '../shared/spaces.js';
import { pageCall } from './reader.js';

export class Boosts {
  /** @param {{ tabs: import('./tabs.js').Tabs, store: import('./store.js').Store, save: (changes: Partial<import('../shared/settings.js').Settings>) => void, edit: () => void }} deps */
  constructor(deps) {
    this.deps = deps;
    /** What is in each tab's page now. @type {Map<number, { css: string, key: Promise<string> }>} */
    this.put = new Map();
    deps.tabs.on('document', (/** @type {import('./tabs.js').Tab} */ tab) => { this.put.delete(tab.id); this.apply(tab); });
    deps.tabs.on('removed', (/** @type {number} */ id) => this.put.delete(id));
  }

  /** @param {import('./tabs.js').Tab} tab */
  apply(tab) {
    const { wc } = tab;
    if (tab.owner !== 'user' || tab.internal || tab.sleeping || wc.isDestroyed()) return;
    const css = boostCss(closest(wc.getURL(), this.deps.store.settings.boosts));
    const now = this.put.get(tab.id);
    if ((now?.css ?? '') === css) return;
    // The page may be gone by the time: nothing to take out then.
    if (now) void now.key.then((key) => (key ? wc.removeInsertedCSS(key) : undefined)).catch(() => {});
    if (css) this.put.set(tab.id, { css, key: wc.insertCSS(css, { cssOrigin: 'user' }).catch(() => '') });
    else this.put.delete(tab.id);
  }

  refresh() {
    for (const tab of this.deps.tabs.all.values()) this.apply(tab);
  }

  /** The page menu's entries. @param {import('./tabs.js').Tab} tab @param {Electron.ContextMenuParams} params @returns {import('../shared/menu.js').MenuItem[]} */
  menu(tab, params) {
    const { store, save, edit } = this.deps;
    const site = /^https?:/.test(params.pageURL) ? siteOfRule(new URL(params.pageURL).hostname) : '';
    if (tab.owner !== 'user' || !site) return [];
    const zoom = tab.wc.getZoomFactor();
    const boost = closest(params.pageURL, store.settings.boosts);
    return [
      { label: 'Hide this part', icon: 'eyeOff', click: async () => {
        const selector = await pageCall(tab.wc, 'partAt', params.x / zoom, params.y / zoom).catch(() => '');
        if (selector) save({ boosts: hidePart(store.settings.boosts, boost?.site ?? site, selector) });
      } },
      ...(boost ? [{ label: 'Change its look', icon: 'palette', click: edit }] : []),
    ];
  }
}
