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
    /** Allowed for one visit: gone when the tab leaves the site or closes, never saved. @type {Map<number, { origin: string, kinds: Set<Kind> }>} */
    this.visits = new Map();
    /** Closed without an answer: not asked again until the page changes. @type {Map<number, Set<string>>} */
    this.dismissed = new Map();
    this.nextId = 1;
  }

  /** @param {boolean} isPrivate */
  rules(isPrivate) {
    return isPrivate ? this.privateRules : this.store.rules();
  }

  /**
   * What was decided for the site at this address, for showing: what its tab was allowed for this visit is 'once'.
   * @param {string} url @param {boolean} isPrivate @param {number} [tabId] @returns {Partial<Record<Kind, import('../shared/permissions.js').Choice | 'once'>>}
   */
  decided(url, isPrivate, tabId) {
    const origin = siteOrigin(url);
    return { ...Object.fromEntries(this.visiting(tabId, origin).map((k) => [k, 'once'])), ...this.rules(isPrivate)[origin] };
  }

  /** What a tab was allowed for its visit to this site. @param {number | undefined} tabId @param {string} origin */
  visiting(tabId, origin) {
    const visit = this.visits.get(tabId ?? -1);
    return visit?.origin === origin ? [...visit.kinds] : [];
  }

  /** @param {string} url @param {Kind[]} kinds @param {boolean} isPrivate @param {number} [tabId] */
  state(url, kinds, isPrivate, tabId) {
    const origin = siteOrigin(url);
    if (!origin) return 'block';
    const saved = this.rules(isPrivate)[origin];
    const visiting = this.visiting(tabId, origin);
    return decide(saved, kinds.filter((k) => saved?.[k] === 'block' || !visiting.includes(k)));
  }

  /** What a request gets without a question: with "Ask every time" an earlier yes doesn't count. @param {string} url @param {Kind[]} kinds @param {boolean} isPrivate @param {number} tabId */
  settledState(url, kinds, isPrivate, tabId) {
    const saved = this.rules(isPrivate)[siteOrigin(url)];
    return kinds.some((k) => saved?.[k] === 'ask') ? decide(saved, kinds) : this.state(url, kinds, isPrivate, tabId);
  }

  /** Allow for this visit only. @param {number} tabId @param {string} origin @param {Kind[]} kinds */
  allowOnce(tabId, origin, kinds) {
    const visit = this.visits.get(tabId);
    this.visits.set(tabId, { origin, kinds: new Set([...(visit?.origin === origin ? visit.kinds : []), ...kinds]) });
    this.emit('change');
  }

  /** The tab is now at this address: what it was allowed for a visit elsewhere is over. @param {number} tabId @param {string} url */
  arrived(tabId, url) {
    if (this.visits.has(tabId) && this.visits.get(tabId)?.origin !== siteOrigin(url)) this.visits.delete(tabId);
  }

  /** A page asks. `reply` runs once. @param {{ tabId: number, url: string, kinds: Kind[], isPrivate: boolean }} request @param {(allowed: boolean) => void} reply */
  request({ tabId, url, kinds, isPrivate }, reply) {
    const state = this.settledState(url, kinds, isPrivate, tabId);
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

  /** @param {number} id @param {'allow' | 'once' | 'block' | 'dismiss'} choice */
  answer(id, choice, now = Date.now()) {
    const ask = this.asks.find((a) => a.id === id);
    if (!ask || ((choice === 'allow' || choice === 'once') && (!ask.shownAt || now - ask.shownAt < MISCLICK_MS))) return;
    if (choice === 'dismiss') this.dismissed.set(ask.tabId, (this.dismissed.get(ask.tabId) ?? new Set()).add(ask.kinds.join()));
    else if (choice === 'once') this.allowOnce(ask.tabId, ask.origin, ask.kinds);
    else this.decide(ask.origin, ask.kinds, choice, ask.isPrivate);
    this.finish([ask], choice === 'allow' || choice === 'once');
    // The answer may settle other questions too: the same site in another tab, or its camera alone after both.
    for (const other of [...this.asks]) {
      const state = this.settledState(other.origin, other.kinds, other.isPrivate, other.tabId);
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

  /** The tab closed. @param {number} tabId */
  closed(tabId) {
    this.leave(tabId);
    this.visits.delete(tabId);
  }

  /** The tab goes to another page: nobody is asking any more. @param {number} tabId */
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
