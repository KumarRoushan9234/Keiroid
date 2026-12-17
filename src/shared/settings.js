// Settings shape, defaults and validation. Pure: no Electron, so tests can import it.
import { cleanCustomEngines, engineById } from './engines.js';
import { ACCENTS, THEME_IDS, TRANSPARENCY } from './themes.js';
import { BACKGROUND_IDS } from './backgrounds.js';

/** @typedef {'standard' | 'strict'} ShieldsLevel */
/** @typedef {'anthropic' | 'openai'} AiProvider */

/**
 * @typedef {object} Settings
 * @property {ShieldsLevel} shieldsLevel
 * @property {string[]} shieldsOff      Hosts where shields are off.
 * @property {string} customRules       Extra filter rules, one per line (Adblock syntax).
 * @property {boolean} agentsEnabled    Run the local agent server (MCP).
 * @property {number} agentPort
 * @property {boolean} askBeforeActing  Agents must ask before acting on tabs you shared.
 * @property {number} cdpPort           0 = off. Takes effect after restart.
 * @property {string} background  New tab background, one of BACKGROUND_IDS.
 * @property {boolean} askWhereToSave  Ask where to save each download instead of using the Downloads folder.
 * @property {'restore' | 'newtab'} startup  Reopen the last session's tabs, or start with a new tab.
 * @property {number} sleepAfterMin     Background tabs sleep after this many idle minutes. 0 = never.
 * @property {string} theme             One of THEME_IDS.
 * @property {string} accent            One of ACCENTS ('' = the theme's).
 * @property {'off' | 'subtle' | 'full'} transparency  Window material behind the browser chrome.
 * @property {boolean} stripParams       Remove click-tracking parameters (utm_*, fbclid, …) from pages you open.
 * @property {boolean} httpsUpgrade      Open http:// pages over https:// first.
 * @property {boolean} blockThirdPartyCookies
 * @property {boolean} trimReferrers     Send only the origin as referrer to other sites.
 * @property {boolean} blockFingerprinting  Noise on canvas and audio reads, common hardware values.
 * @property {boolean} googleSignIn  Present as Google Chrome on Google's sign-in pages, since Google blocks Chromium-based apps it doesn't know.
 * @property {boolean} savePasswords  Offer to save passwords after a login form is sent.
 * @property {boolean} autoUpdate  Download new versions from GitHub Releases; they install on restart.
 * @property {string} searchEngine      Engine id from engines.js, or `custom:<keyword>`.
 * @property {import('./engines.js').Engine[]} customEngines
 * @property {AiProvider} aiProvider
 * @property {string} aiModel
 * @property {string} aiBaseUrl         OpenAI-compatible endpoint (Ollama, OpenRouter, KeiroLake gateway).
 * @property {string} lakeUrl
 * @property {string} lakeKb
 * @property {boolean} setupDone   First-run setup finished (or skipped).
 * @property {AgentControl} agentControl  ask: agents use their own tabs and ask before touching yours. full: agents may drive
 *   every tab, the window and settings without asking (passwords stay off-limits). auto: full control, and the browser keeps
 *   running in the tray when the window closes, so agents work on their own.
 * @property {string[]} toolbar     Optional toolbar items shown, from TOOLBAR_ITEMS.
 * @property {'comfortable' | 'compact'} density
 * @property {boolean} keepRunning  Keep running in the tray when the window closes, so agents can still use the browser.
 * @property {'all' | 'important' | 'off'} systemNotifications  System notifications while the window is out of view.
 * @property {boolean} memorySaver  Same-site tabs share a process, no spare process, audio in the main process (applies after restart).
 */

/** @typedef {'ask' | 'full' | 'auto'} AgentControl */

/** Optional toolbar items, in toolbar order. */
export const TOOLBAR_ITEMS = /** @type {const} */ (['stats', 'shields', 'agents', 'ask']);

/** @type {Settings} */
export const DEFAULTS = Object.freeze({
  shieldsLevel: 'standard',
  shieldsOff: [],
  customRules: '',
  agentsEnabled: true,
  agentPort: 47800,
  askBeforeActing: true,
  cdpPort: 0,
  startup: 'restore',
  background: 'silk',
  askWhereToSave: false,
  sleepAfterMin: 5,
  theme: 'keiro-dark',
  accent: '',
  transparency: 'off',
  stripParams: true,
  httpsUpgrade: true,
  blockThirdPartyCookies: true,
  trimReferrers: true,
  blockFingerprinting: false,
  autoUpdate: true,
  googleSignIn: true,
  savePasswords: true,
  searchEngine: 'keiro',
  customEngines: [],
  aiProvider: 'anthropic',
  aiModel: 'claude-opus-5-5',
  aiBaseUrl: 'http://127.0.0.1:11434/v1',
  lakeUrl: 'http://127.0.0.1:8765',
  lakeKb: '',
  setupDone: false,
  agentControl: 'ask',
  toolbar: ['stats', 'shields', 'agents'],
  density: 'comfortable',
  keepRunning: false,
  systemNotifications: 'important',
  memorySaver: true,
});

/** Secrets live encrypted, apart from settings, and never go back to the UI. */
export const SECRET_NAMES = /** @type {const} */ (['keiroKey', 'anthropicKey', 'openaiKey', 'lakeKey']);
/** @typedef {typeof SECRET_NAMES[number]} SecretName */

const MAX_RULES_CHARS = 200_000;
const MAX_HOSTS = 5_000;

/** @param {unknown} value @param {number} fallback */
function port(value, fallback, allowZero = false) {
  const n = Number(value);
  if (allowZero && n === 0) return 0;
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fallback;
}

/** @param {unknown} value @param {string} fallback */
function httpUrl(value, fallback) {
  if (typeof value !== 'string') return fallback;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString().replace(/\/$/, '') : fallback;
  } catch {
    return fallback;
  }
}

/** Custom rules text to a clean list of filter lines (comments and blanks dropped). @param {string} text */
export function ruleLines(text) {
  return [...new Set(text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('!')))];
}

/** @param {unknown} value */
export function cleanHost(value) {
  if (typeof value !== 'string') return '';
  const host = value.trim().toLowerCase().replace(/^www\./, '');
  return /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(host) ? host : '';
}

/**
 * Merge untrusted input (a settings file or the UI) over the current settings, keeping only valid values.
 * @param {Partial<Record<keyof Settings, unknown>>} input
 * @param {Settings} current
 * @returns {Settings}
 */
export function cleanSettings(input, current = DEFAULTS) {
  const s = { ...current };
  if (input.shieldsLevel === 'standard' || input.shieldsLevel === 'strict') s.shieldsLevel = input.shieldsLevel;
  if (input.startup === 'restore' || input.startup === 'newtab') s.startup = input.startup;
  if (typeof input.background === 'string' && BACKGROUND_IDS.includes(input.background)) s.background = input.background;
  if (Array.isArray(input.shieldsOff)) {
    s.shieldsOff = [...new Set(input.shieldsOff.map(cleanHost).filter(Boolean))].slice(0, MAX_HOSTS);
  }
  if (typeof input.customRules === 'string') s.customRules = input.customRules.slice(0, MAX_RULES_CHARS);
  if (typeof input.agentsEnabled === 'boolean') s.agentsEnabled = input.agentsEnabled;
  if (input.agentPort !== undefined) s.agentPort = port(input.agentPort, s.agentPort);
  if (typeof input.askBeforeActing === 'boolean') s.askBeforeActing = input.askBeforeActing;
  if (input.cdpPort !== undefined) s.cdpPort = port(input.cdpPort, s.cdpPort, true);
  if (input.sleepAfterMin !== undefined) {
    const n = Number(input.sleepAfterMin);
    if (Number.isInteger(n) && n >= 0 && n <= 240) s.sleepAfterMin = n;
  }
  if (typeof input.theme === 'string' && THEME_IDS.includes(input.theme)) s.theme = input.theme;
  if (typeof input.accent === 'string' && ACCENTS.includes(input.accent)) s.accent = input.accent;
  if (TRANSPARENCY.includes(/** @type {any} */ (input.transparency))) s.transparency = /** @type {Settings['transparency']} */ (input.transparency);
  for (const key of /** @type {const} */ (['stripParams', 'httpsUpgrade', 'blockThirdPartyCookies', 'trimReferrers', 'blockFingerprinting', 'autoUpdate', 'googleSignIn', 'savePasswords', 'askWhereToSave', 'setupDone', 'keepRunning', 'memorySaver'])) {
    if (typeof input[key] === 'boolean') s[key] = input[key];
  }
  if (input.customEngines !== undefined) s.customEngines = cleanCustomEngines(input.customEngines);
  if (typeof input.searchEngine === 'string' && engineById(input.searchEngine, s.customEngines)) s.searchEngine = input.searchEngine;
  if (!engineById(s.searchEngine, s.customEngines)) s.searchEngine = DEFAULTS.searchEngine;
  if (input.aiProvider === 'anthropic' || input.aiProvider === 'openai') s.aiProvider = input.aiProvider;
  if (typeof input.aiModel === 'string' && /^[\w.:/@-]{1,120}$/.test(input.aiModel.trim())) s.aiModel = input.aiModel.trim();
  if (input.aiBaseUrl !== undefined) s.aiBaseUrl = httpUrl(input.aiBaseUrl, s.aiBaseUrl);
  if (input.lakeUrl !== undefined) s.lakeUrl = httpUrl(input.lakeUrl, s.lakeUrl);
  if (typeof input.lakeKb === 'string' && /^[\w-]{0,80}$/.test(input.lakeKb)) s.lakeKb = input.lakeKb;
  if (input.agentControl === 'ask' || input.agentControl === 'full' || input.agentControl === 'auto') s.agentControl = input.agentControl;
  if (input.systemNotifications === 'all' || input.systemNotifications === 'important' || input.systemNotifications === 'off') s.systemNotifications = input.systemNotifications;
  if (input.density === 'comfortable' || input.density === 'compact') s.density = input.density;
  if (Array.isArray(input.toolbar)) {
    const wanted = /** @type {unknown[]} */ (input.toolbar);
    s.toolbar = TOOLBAR_ITEMS.filter((item) => wanted.includes(item));
  }
  return s;
}
