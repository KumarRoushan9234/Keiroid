// Spaces: switching, naming and deleting them, moving tabs between them, and putting unused tabs away.
import { GROUP_COLORS, cleanName } from '../shared/groups.js';
import { MAIN_SPACE, MAX_SPACES, addSpace, archiveDue, cleanSpaces } from '../shared/spaces.js';

/** @typedef {import('../shared/spaces.js').Space} Space */
/** @typedef {import('../shared/menu.js').MenuItem} MenuItem */

export const COLOR_NAMES = { accent: 'Accent', agent: 'Violet', good: 'Green', danger: 'Red', muted: 'Grey' };

export class Spaces {
  /**
   * @param {{
   *   tabs: import('./tabs.js').Tabs, store: import('./store.js').Store, push: () => void, toast: (text: string) => void,
   *   rename: () => void, forget: (id: string) => Promise<void>, settings: () => void,
   * }} deps  rename: let the user name the space on show. forget: wipe a deleted space's sign-ins.
   */
  constructor(deps) {
    this.deps = deps;
    const { tabs } = deps;
    tabs.spaces = () => this.all;
    if (!this.get(tabs.space)) tabs.space = MAIN_SPACE;
  }

  get all() {
    return this.deps.store.settings.spaces;
  }

  /** @param {string} id */
  get(id) {
    return this.all.find((s) => s.id === id);
  }

  /** @param {{ name?: string, own?: boolean }} [wanted] @returns {Space} */
  add(wanted = {}) {
    const { store } = this.deps;
    const { spaces, space, number } = addSpace(this.all, wanted, store.settings.spaceCount);
    store.update({ spaces, spaceCount: number });
    return space;
  }

  /** A new space on show, waiting for its name. @param {{ own?: boolean }} [wanted] */
  start(wanted) {
    this.deps.tabs.showSpace(this.add(wanted).id);
    this.deps.push();
    // A page takes the keyboard when it loads: ask for the name once it has.
    const wc = this.deps.tabs.active?.wc;
    if (wc?.isLoading()) wc.once('did-stop-loading', () => this.deps.rename());
    else this.deps.rename();
  }

  /** @param {string} id @param {Partial<Pick<Space, 'name' | 'color' | 'agents'>>} changes */
  change(id, changes) {
    const { store, push } = this.deps;
    const { name, color, agents } = changes ?? {};
    store.update({ spaces: cleanSpaces(this.all.map((s) => (s.id === id ? { ...s, ...(name?.trim() ? { name } : {}), ...(color ? { color } : {}), ...(typeof agents === 'boolean' ? { agents } : {}) } : s))) });
    push();
  }

  /** Delete a space. Its tabs close (Reopen closed tab has them); sign-ins of its own are wiped. @param {string} id */
  async remove(id) {
    const { tabs, store, push, forget } = this.deps;
    const space = this.get(id);
    if (!space || id === MAIN_SPACE) return;
    if (tabs.space === id) tabs.showSpace(MAIN_SPACE);
    for (const tab of [...tabs.all.values()].filter((t) => t.owner === 'user' && t.space === id)) tabs.close(tab.id);
    store.update({ spaces: this.all.filter((s) => s.id !== id) });
    push();
    if (space.own) await forget(id);
  }

  /** @param {-1 | 1} step */
  cycle(step) {
    const ids = this.all.map((s) => s.id);
    if (ids.length > 1) this.deps.tabs.showSpace(ids[(ids.indexOf(this.deps.tabs.space) + step + ids.length) % ids.length]);
  }

  /** The menu behind the space's name. @returns {MenuItem[]} */
  menu() {
    const { tabs, rename, settings } = this.deps;
    const here = this.get(tabs.space) ?? this.all[0];
    const count = tabs.ordered(here.id).length;
    return [
      ...this.all.map((s, i) => ({ label: s.name, checked: s.id === here.id, accelerator: i < 9 ? `CmdOrCtrl+Shift+${i + 1}` : '', click: () => tabs.showSpace(s.id) })),
      { type: 'separator' },
      ...this.newItems(),
      { label: 'Rename', icon: 'tag', click: rename },
      { label: 'Colour', icon: 'palette', submenu: GROUP_COLORS.map((color) => ({ label: COLOR_NAMES[color], checked: here.color === color, click: () => this.change(here.id, { color }) })) },
      { label: 'Agents can use its tabs', icon: 'agent', checked: here.agents, click: () => this.change(here.id, { agents: !here.agents }) },
      { label: 'Spaces settings', icon: 'settings', click: settings },
      ...(here.id === MAIN_SPACE ? [] : [{ type: /** @type {const} */ ('separator') }, { label: 'Delete space', icon: 'x', danger: true, submenu: [
        { label: `${count ? `Close ${count} tab${count === 1 ? '' : 's'} and delete` : 'Delete'}${here.own ? ', sign out of its sites' : ''}`, danger: true, click: () => void this.remove(here.id) }] }]),
    ];
  }

  /** @returns {MenuItem[]} */
  newItems() {
    return [{ label: 'New space', icon: 'plus', click: () => this.start() }, { label: 'New space, own sign-ins', icon: 'user', click: () => this.start({ own: true }) }];
  }

  /** The tab menu's entry. @param {import('./tabs.js').Tab} tab @returns {MenuItem[]} */
  tabItems(tab) {
    const { tabs } = this.deps;
    const others = this.all.filter((s) => s.id !== tab.space);
    if (tab.owner !== 'user' || tab.internal || tab.private || !others.length) return [];
    return [{ label: 'Move to space', icon: 'layout', submenu: others.map((s) => ({ label: s.name, click: () => tabs.moveToSpace(tab, s.id) })) }];
  }

  /** Spaces from another browser: their tabs come asleep, and one that is open already is left out. @param {ReturnType<typeof import('../shared/arc-sidebar.js').arcSpaces>} list */
  bring(list) {
    const { tabs, push } = this.deps;
    let made = 0;
    for (const { name, tabs: wanted } of list) {
      let space = name ? this.all.find((s) => s.name === cleanName(name)) : this.get(MAIN_SPACE);
      if (!space) {
        if (this.all.length >= MAX_SPACES) break;
        space = this.add({ name });
      }
      made += name ? 1 : 0;
      const place = space.id;
      const open = new Set(tabs.ordered(place).map((t) => t.restore?.entries[t.restore.index].url ?? t.wc.getURL()));
      /** @type {Map<string, string>} */
      const groups = new Map();
      for (const { url, title, pinned, group } of wanted) {
        if (open.has(url)) continue;
        const tab = tabs.create(undefined, { restore: { entries: [{ url, title }], index: 0, pinned, space: place }, activate: false });
        const id = groups.get(group);
        if (id) tabs.addToGroup(tab, id);
        else if (group) groups.set(group, tabs.newGroup(tab, group));
      }
    }
    push();
    return made;
  }

  /** Put tabs away that nobody used for as long as Settings says. They stay in the list of closed tabs. */
  async archive(now = Date.now()) {
    const { tabs, store } = this.deps;
    const due = () => [...tabs.all.values()].filter((t) => archiveDue(tabs.archiveFacts(t), store.settings.archiveHours, now));
    const ids = await Promise.all(due().map(async (t) => (!t.sleeping && await tabs.holdsWork(t) ? 0 : t.id)));
    // Asked again: a tab may have been used while its page answered.
    const put = due().filter((t) => ids.includes(t.id));
    for (const tab of put) tabs.close(tab.id);
    return put.length;
  }
}
