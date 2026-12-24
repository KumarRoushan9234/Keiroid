// Sites that want your camera, microphone, location or to send notifications: ask once, remember the answer for that site.
// The question shows in a bar above the page (ui.js). Agent tabs never get any of these, and never see the question.
import { EventEmitter } from 'node:events';
import { cleanRules, decide, siteOrigin, withChoice } from '../shared/permissions.js';

/** @typedef {import('../shared/permissions.js').Kind} Kind */
/** @typedef {import('../shared/permissions.js').Rules} Rules */
/** @typedef {{ id: number, tabId: number, origin: string, kinds: Kind[], isPrivate: boolean, shownAt: number, replies: ((allowed: boolean) => void)[] }} Ask */

/** An Allow this soon after the question appears was a click meant for the page under it. */
const MISCLICK_MS = 500;

export class SitePermissions extends EventEmitter {
  /** @param {{ rules: () => Rules, save: (rules: Rules) => void }} store */
  constructor(store) {
    super();
    this.store = store;
    /** Decisions made in private tabs: kept until the last one closes, never saved. @type {Rules} */
    this.privateRules = {};
    /** Questions waiting for an answer, oldest first. @type {Ask[]} */
    this.asks = [];
    /** Closed without an answer: not asked again until the page changes. @type {Map<number, Set<string>>} */
    this.dismissed = new Map();
    this.nextId = 1;
  }

  /** @param {boolean} isPrivate */
  rules(isPrivate) {
    return isPrivate ? this.privateRules : this.store.rules();
  }

  /** What was decided for the site at this address. @param {string} url @param {Kind[]} kinds @param {boolean} isPrivate */
  state(url, kinds, isPrivate) {
    const origin = siteOrigin(url);
    return origin ? decide(this.rules(isPrivate)[origin], kinds) : 'block';
  }

  /** A page asks. `reply` runs once. @param {{ tabId: number, url: string, kinds: Kind[], isPrivate: boolean }} request @param {(allowed: boolean) => void} reply */
  request({ tabId, url, kinds, isPrivate }, reply) {
    const state = this.state(url, kinds, isPrivate);
    if (state !== 'ask' || this.dismissed.get(tabId)?.has(kinds.join())) return reply(state === 'allow');
    const origin = siteOrigin(url);
    const same = this.asks.find((a) => a.tabId === tabId && a.origin === origin && a.kinds.join() === kinds.join());
    if (same) return void same.replies.push(reply);
    const ask = { id: this.nextId++, tabId, origin, kinds, isPrivate, shownAt: 0, replies: [reply] };
    this.asks.push(ask);
    this.emit('ask', ask);
    this.emit('change');
  }

  /** The question to show for a tab. @param {number} tabId @returns {{ id: number, host: string, kinds: Kind[] } | null} */
  question(tabId, now = Date.now()) {
    const ask = this.asks.find((a) => a.tabId === tabId);
    if (!ask) return null;
    ask.shownAt ||= now;
    return { id: ask.id, host: new URL(ask.origin).host, kinds: ask.kinds };
  }

  /** @param {number} id @param {'allow' | 'block' | 'dismiss'} choice */
  answer(id, choice, now = Date.now()) {
    const ask = this.asks.find((a) => a.id === id);
    if (!ask || (choice === 'allow' && (!ask.shownAt || now - ask.shownAt < MISCLICK_MS))) return;
    if (choice === 'dismiss') this.dismissed.set(ask.tabId, (this.dismissed.get(ask.tabId) ?? new Set()).add(ask.kinds.join()));
    else this.decide(ask.origin, ask.kinds, choice, ask.isPrivate);
    this.finish([ask], choice === 'allow');
    // The answer may settle other questions too: the same site in another tab, or its camera alone after both.
    for (const other of [...this.asks]) {
      const state = this.state(other.origin, other.kinds, other.isPrivate);
      if (state !== 'ask') this.finish([other], state === 'allow');
    }
  }

  /** Set or forget (null) a decision. @param {string} origin @param {Kind[]} kinds @param {import('../shared/permissions.js').Choice | null} choice @param {boolean} isPrivate */
  decide(origin, kinds, choice, isPrivate) {
    const rules = cleanRules(withChoice(this.rules(isPrivate), origin, kinds, choice));
    if (isPrivate) this.privateRules = rules;
    else this.store.save(rules);
    this.emit('change');
  }

  /** The tab went to another page, or closed: nobody is asking any more. @param {number} tabId */
  leave(tabId) {
    this.dismissed.delete(tabId);
    this.finish(this.asks.filter((a) => a.tabId === tabId), false);
  }

  forgetPrivate() {
    this.privateRules = {};
  }

  /** @param {Ask[]} asks @param {boolean} allowed */
  finish(asks, allowed) {
    if (!asks.length) return;
    this.asks = this.asks.filter((a) => !asks.includes(a));
    for (const ask of asks) {
      for (const reply of ask.replies) reply(allowed);
      this.emit('settled', ask);
    }
    this.emit('change');
  }
}
