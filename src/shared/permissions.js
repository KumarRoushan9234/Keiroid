// What a site may be allowed to use, and what was decided for each site. Pure: main/site-permissions.js asks and remembers.

/** @typedef {'camera' | 'microphone' | 'location' | 'notifications'} Kind */
/** ask: every time, never remembered. @typedef {'allow' | 'ask' | 'block'} Choice */
/** What was decided, by site (its origin). @typedef {Record<string, Partial<Record<Kind, Choice>>>} Rules */

export const KINDS = /** @type {const} */ (['camera', 'microphone', 'location', 'notifications']);
export const KIND_NAMES = /** @type {const} */ ({ camera: 'Camera', microphone: 'Microphone', location: 'Location', notifications: 'Notifications' });
const MAX_SITES = 1000;

/** The site a decision belongs to: only secure pages (and this computer's own) can ask at all. @param {string} url @returns {string} its origin, or '' */
export function siteOrigin(url) {
  try {
    const { protocol, hostname, origin } = new URL(url);
    const local = protocol === 'http:' && (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) || hostname.endsWith('.localhost'));
    return protocol === 'https:' || local ? origin : '';
  } catch {
    return '';
  }
}

/** What Chromium's request is for, or null when it isn't one of ours. @param {string} permission @param {readonly string[]} [media] @returns {Kind[] | null} */
export function kindsOf(permission, media = []) {
  if (permission === 'geolocation') return ['location'];
  if (permission === 'notifications') return ['notifications'];
  if (permission !== 'media') return null;
  /** @type {Kind[]} */
  const kinds = [];
  if (media.includes('video')) kinds.push('camera');
  if (media.includes('audio')) kinds.push('microphone');
  return kinds.length ? kinds : null;
}

/**
 * allow, block, or ask (also when nothing was decided). One blocked part blocks the whole request: a page can't be given half of what it asked for.
 * @param {Partial<Record<Kind, Choice>> | undefined} decided @param {Kind[]} kinds @returns {Choice}
 */
export function decide(decided, kinds) {
  if (kinds.some((k) => decided?.[k] === 'block')) return 'block';
  return kinds.every((k) => decided?.[k] === 'allow') ? 'allow' : 'ask';
}

/** The rules with these kinds decided for a site; null forgets them, so the site asks again. @param {Rules} rules @param {string} origin @param {Kind[]} kinds @param {Choice | null} choice @returns {Rules} */
export function withChoice(rules, origin, kinds, choice) {
  const site = { ...rules[origin] };
  for (const kind of kinds) {
    if (choice) site[kind] = choice;
    else delete site[kind];
  }
  const { [origin]: _old, ...others } = rules;
  return Object.keys(site).length ? { ...others, [origin]: site } : others;
}

/** Rules from a settings file or the UI, keeping only what is valid. @param {unknown} input @returns {Rules} */
export function cleanRules(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  /** @type {Rules} */
  const rules = {};
  // The newest are last: those stay when there are too many.
  for (const [key, value] of Object.entries(input).slice(-MAX_SITES)) {
    const origin = siteOrigin(key);
    if (!origin || !value || typeof value !== 'object') continue;
    const site = Object.fromEntries(KINDS.filter((k) => ['allow', 'ask', 'block'].includes(value[k])).map((k) => [k, value[k]]));
    if (Object.keys(site).length) rules[origin] = site;
  }
  return rules;
}

/**
 * What a page is using, from what it was given and what it says. A camera or microphone is on from the moment it is given
 * (`fresh`: the page hasn't said anything since) until the page has stopped it. Frames say nothing, so what a frame was given
 * stays on until the page goes.
 * @param {{ given: Kind[], frames: Kind[], fresh: boolean, said: string[], locationAllowed: boolean }} page @returns {Kind[]}
 */
export function inUse({ given, frames, fresh, said, locationAllowed }) {
  return KINDS.filter((k) => {
    if (k === 'notifications') return false;
    if (frames.includes(k)) return true;
    return k === 'location' ? locationAllowed && said.includes(k) : given.includes(k) && (fresh || said.includes(k));
  });
}

const WANTS = /** @type {const} */ ({ camera: 'use your camera', microphone: 'use your microphone', location: 'know your location', notifications: 'send notifications' });
/** "wants to use your camera and microphone" @param {Kind[]} kinds */
export const wantsText = (kinds) => `wants to ${kinds.length > 1 ? 'use your camera and microphone' : WANTS[kinds[0]]}`;
