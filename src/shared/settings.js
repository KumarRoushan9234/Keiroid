// Settings shape, defaults and validation. Pure: no Electron, so tests can import it.
import { cleanRules } from './permissions.js';
import { RENAMED_ENGINES, cleanCustomEngines, engineById } from './engines.js';
import { DEFAULT_WIDGETS, MAX_HIDDEN, cleanShortcuts, cleanWidgets } from './home.js';
import { PANEL, clampPanel } from './panel.js';
import { cleanBoosts } from './boosts.js';
import { ARCHIVE_HOURS, cleanLinkRules, cleanSpaces } from './spaces.js';
import { themeId } from './themes.js';
import { BACKGROUND_IDS, PALETTE_IDS, RENAMED_BACKGROUNDS } from './backgrounds.js';
import { CLAUDE_MODELS, RUNNER_IDS } from './runners.js';
import { EFFECT_IDS } from '../page/bg/engine.js';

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
 * @property {string} bgEffect   Canvas background effect, '' for the preset's own.
 * @property {string} bgPalette  Canvas background palette (PALETTES id or 'theme'), '' for the preset's own.
 * @property {number} bgCell     Cell size in px, 0 for the preset's own.
 * @property {number} bgSpeed    0 (still) to 2.
 * @property {boolean} bgMouse   Canvas scenes follow the pointer.
 * @property {boolean} bgHud     Corner readouts on canvas scenes.
 * @property {'top' | 'side'} tabLayout  Tabs in the title bar, or a vertical sidebar.
 * @property {boolean} sidebarCollapsed  The sidebar shows icons only.
 * @property {boolean} askWhereToSave  Ask where to save each download instead of using the Downloads folder.
 * @property {'restore' | 'newtab'} startup  Reopen the last session's tabs, or start with a new tab.
 * @property {number} sleepAfterMin     Background tabs sleep after this many idle minutes. 0 = never.
 * @property {string} theme             One of THEME_IDS: system, dark or light.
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
 * @property {boolean} agentLiberal  No Allow/Deny asking for agents, except uploads. Passwords, the block list and agents' own permissions still hold.
 * @property {string[]} bgColors  The Custom background's colours (2 or 3 #rrggbb).
 * @property {number} bgAngle  The Custom background's direction in degrees.
 * @property {boolean} keiroZdr  Ask KeiroLabs for zero data retention on every search. On by default, also once a key is set.
 * @property {'search' | 'lite'} keiroSearch  With a key, plain Keiro search runs on /v2/search (better quality) or /v2/search/lite (cheaper).
 * @property {import('./home.js').Shortcut[]} shortcuts  Tiles you pinned on the new tab.
 * @property {string[]} hiddenSites  Most-visited sites you removed from the new tab.
 * @property {boolean} topSites  Fill the new tab's tiles with your most visited sites.
 * @property {boolean} showShortcuts
 * @property {boolean} showSearch
 * @property {number} shortcutCount  Most tiles on the new tab.
 * @property {import('./home.js').Widget['size']} shortcutSize
 * @property {import('./home.js').Widget[]} widgets  The new tab's widgets.
 * @property {'small' | 'default' | 'large' | 'larger' | 'largest'} textSize  Text in the browser and in Keiroid's own pages.
 * @property {'system' | 'os' | 'sans' | 'serif' | 'mono'} fontStyle  'system' is Keiroid's own font (the id is older than the font); 'os' is the computer's.
 * @property {string} fontCustom  An installed font's name; wins over fontStyle when set.
 * @property {string} accent  A #rrggbb colour for buttons and highlights, or '' for the theme's own.
 * @property {'sharp' | 'normal' | 'round'} corners
 * @property {AiProvider} aiProvider
 * @property {string} aiModel
 * @property {string} aiBaseUrl         OpenAI-compatible endpoint (Ollama, OpenRouter, KeiroLake gateway).
 * @property {string} lakeUrl
 * @property {string} lakeKb
 * @property {boolean} setupDone   First-run setup finished (or skipped).
 * @property {AgentControl} agentControl  ask: agents use their own tabs and ask before touching yours. full: agents may drive
 *   every tab, the window and settings without asking (passwords stay off-limits). auto: full control, and the browser keeps
 *   running in the tray when the window closes, so agents work on their own.
 * @property {'core' | 'all'} agentTools  core: agents start with the everyday tools (every tool costs tokens on every call) and ask for the rest with `more`. all: every tool is listed.
 * @property {import('./runners.js').RunnerId} agentRunner  The agent the Ask panel commands.
 * @property {string} claudeModel  Claude Code's model in the Ask panel, from CLAUDE_MODELS.
 * @property {number} panelWidth  The side panel's width in px (clampPanel).
 * @property {number} askWidth  The Ask sidebar's width in px (clampPanel).
 * @property {'right' | 'left'} askSide
 * @property {'show' | 'tray'} agentLaunch  When an agent's app starts Keiroid: show the window, or stay in the tray.
 * @property {string[]} toolbar     Optional toolbar items shown, from TOOLBAR_ITEMS.
 * @property {boolean} closeAgentTabs  Close an agent's tabs once it disconnects, and any agent tab left unused.
 * @property {boolean} keepRunning  Keep running in the tray when the window closes, so agents can still use the browser.
 * @property {'all' | 'important' | 'off'} systemNotifications  System notifications while the window is out of view.
 * @property {boolean} handsOff  Agents may sign in, sign up and fill forms on any site without asking (hands-off.js says what is still asked).
 * @property {boolean} agentDownloads  Agents may download files; each site is asked about first.
 * @property {boolean} askNewSites  Ask before an agent, or a script it runs, goes from your own pages to a site you have never visited.
 * @property {boolean} agentPictures  Agents' tabs load pictures, video and fonts. Off saves memory and data.
 * @property {boolean} peekPinned  A link to another site in a pinned tab opens over it.
 * @property {boolean} chatAnswers  Questions can also be answered in the coding app's chat.
 * @property {boolean} askFinal  Agents ask before they send, post or delete something, at every control level (isFinal in hands-off.js). Paying always asks.
 * @property {import('./spaces.js').Space[]} spaces
 * @property {number} spaceCount  The highest number a space ever had.
 * @property {import('./spaces.js').LinkRule[]} linkRules  Where links from other apps open.
 * @property {import('./boosts.js').Boost[]} boosts  The user's own look for sites.
 * @property {'tab' | 'little'} outsideLinks  Links from other apps with no rule of their own.
 * @property {number} archiveHours  Unused tabs are put away after this long. 0 = never.
 * @property {'' | '1password' | 'bitwarden'} passwordApp  The password app whose logins fill too, through its command line (password-app.js).
 * @property {string[]} handsOffNot  Agents, by name, that hands-off leaves out.
 * @property {'mine' | 'own'} googleForAgents  Whose Google account agents sign in with: the user's, lent for sign-ins only, or one the user signed in to for agents.
 * @property {boolean} mailCodes  With hands-off: look for a sign-in code in the user's Gmail before asking them for it (codes.js).
 * @property {string[]} signInLent  Every site whose sign-in was ever copied into the agent profile: agent scripts stay off there.
 * @property {string[]} signInSites  Sites where agents may use your sign-in: their cookies are copied into the agent profile when an agent opens a page with signed_in.
 * @property {Record<string, 'allow' | 'ask' | 'block'>} siteRules  What agents may do per site: allow (no asking), ask (every action, even in agent tabs), block.
 * @property {import('./permissions.js').Rules} sitePermissions  Camera, microphone, location and notifications, decided per site (its origin).
 * @property {number} memoryLimit  MB: over it, tabs unused for longest sleep until Keiroid fits. 0 = no limit.
 * @property {boolean} lightMode  Draw without the graphics card, which saves about 200 MB; video and 3D run slower (applies after restart).
 * @property {boolean} memorySaver  Same-site tabs share a process, no spare process, audio in the main process (applies after restart).
 */

/** @typedef {'ask' | 'full' | 'auto'} AgentControl */

/** Optional toolbar items, in toolbar order. */
export const TOOLBAR_ITEMS = /** @type {const} */ (['stats', 'shields', 'agents', 'dev', 'ask']);

/** Ask's widths from before it could be dragged. */
const OLD_ASK_WIDTHS = /** @type {Record<string, number>} */ ({ normal: 340, wide: 480, large: 640 });

/**
 * What an agent with full control may change through its tools: looks and layout. Everything else (protection, passwords,
 * updates, notifications, AI endpoints, agents' own permissions) is the user's, and so is any setting added later.
 */
export const AGENT_SETTINGS = new Set(['theme', 'accent', 'textSize', 'fontStyle', 'fontCustom', 'corners', 'background', 'bgEffect', 'bgPalette', 'bgCell',
  'bgSpeed', 'bgMouse', 'bgHud', 'bgColors', 'bgAngle', 'tabLayout', 'sidebarCollapsed', 'startup', 'searchEngine', 'shortcuts', 'hiddenSites', 'topSites',
  'showShortcuts', 'showSearch', 'shortcutCount', 'shortcutSize', 'widgets', 'toolbar', 'panelWidth', 'askWidth', 'askSide', 'sleepAfterMin', 'memoryLimit']);

/** Choices for memoryLimit, in MB. */
const MEMORY_LIMITS = [0, 1024, 2048, 4096];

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
  bgEffect: '',
  bgPalette: '',
  bgCell: 0,
  bgSpeed: 1,
  bgMouse: true,
  bgHud: false,
  tabLayout: 'top',
  sidebarCollapsed: false,
  askWhereToSave: false,
  sleepAfterMin: 5,
  theme: 'system',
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
  keiroZdr: true,
  agentLiberal: true,
  bgColors: ['#1f2a44', '#3b1f4a'],
  bgAngle: 135,
  keiroSearch: 'search',
  shortcuts: [],
  hiddenSites: [],
  topSites: true,
  showShortcuts: true,
  showSearch: true,
  shortcutCount: 8,
  shortcutSize: 'medium',
  widgets: DEFAULT_WIDGETS,
  textSize: 'default',
  fontStyle: 'system',
  fontCustom: '',
  accent: '',
  corners: 'normal',
  aiProvider: 'anthropic',
  aiModel: 'claude-opus-5-5',
  aiBaseUrl: 'http://127.0.0.1:11434/v1',
  lakeUrl: 'http://127.0.0.1:8765',
  lakeKb: '',
  setupDone: false,
  agentControl: 'ask',
  agentLaunch: 'show',
  agentTools: 'core',
  agentRunner: 'model',
  claudeModel: '',
  panelWidth: PANEL.normal,
  askWidth: PANEL.normal,
  askSide: 'right',
  toolbar: ['shields', 'agents', 'dev'],
  keepRunning: false,
  closeAgentTabs: true,
  systemNotifications: 'important',
  memorySaver: true,
  memoryLimit: 0,
  lightMode: false,
  handsOff: false,
  mailCodes: false,
  passwordApp: '',
  spaces: cleanSpaces([]),
  spaceCount: 0,
  linkRules: [],
  archiveHours: 0,
  outsideLinks: 'tab',
  boosts: [],
  handsOffNot: [],
  googleForAgents: 'mine',
  askFinal: true,
  agentDownloads: true,
  askNewSites: true,
  agentPictures: true,
  peekPinned: true,
  chatAnswers: false,
  signInSites: [],
  signInLent: [],
  siteRules: {},
  sitePermissions: {},
});

/** Secrets live encrypted, apart from settings, and never go back to the UI. */
export const SECRET_NAMES = /** @type {const} */ (['keiroKey', 'anthropicKey', 'openaiKey', 'lakeKey', 'bitwardenSession']);
/** @typedef {typeof SECRET_NAMES[number]} SecretName */

const MAX_RULES_CHARS = 200_000;
const MAX_HOSTS = 5_000;
const MAX_SITE_RULES = 1_000;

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
  const background = typeof input.background === 'string' ? (RENAMED_BACKGROUNDS[input.background] ?? input.background) : '';
  if (BACKGROUND_IDS.includes(background)) s.background = background;
  if (input.bgEffect === '' || (typeof input.bgEffect === 'string' && EFFECT_IDS.includes(input.bgEffect))) s.bgEffect = input.bgEffect;
  if (input.bgPalette === '' || input.bgPalette === 'theme' || (typeof input.bgPalette === 'string' && PALETTE_IDS.includes(input.bgPalette))) s.bgPalette = input.bgPalette;
  if (typeof input.bgCell === 'number' && Number.isFinite(input.bgCell)) s.bgCell = input.bgCell === 0 ? 0 : Math.min(32, Math.max(4, Math.round(input.bgCell)));
  if (typeof input.bgSpeed === 'number' && Number.isFinite(input.bgSpeed)) s.bgSpeed = Math.min(2, Math.max(0, input.bgSpeed));
  if (typeof input.bgMouse === 'boolean') s.bgMouse = input.bgMouse;
  if (typeof input.bgHud === 'boolean') s.bgHud = input.bgHud;
  if (input.tabLayout === 'top' || input.tabLayout === 'side') s.tabLayout = input.tabLayout;
  if (typeof input.sidebarCollapsed === 'boolean') s.sidebarCollapsed = input.sidebarCollapsed;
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
  if (MEMORY_LIMITS.includes(Number(input.memoryLimit))) s.memoryLimit = Number(input.memoryLimit);
  // Themes from before the redesign (Night, Paper…) become the mode they were closest to.
  if (typeof input.theme === 'string') s.theme = themeId(input.theme);
  for (const key of /** @type {const} */ (['stripParams', 'httpsUpgrade', 'blockThirdPartyCookies', 'trimReferrers', 'blockFingerprinting', 'autoUpdate', 'googleSignIn', 'savePasswords', 'askWhereToSave', 'setupDone', 'keepRunning', 'memorySaver', 'lightMode', 'closeAgentTabs', 'keiroZdr', 'agentLiberal', 'handsOff', 'mailCodes', 'askFinal', 'agentDownloads', 'askNewSites', 'agentPictures', 'peekPinned', 'chatAnswers', 'topSites', 'showShortcuts', 'showSearch'])) {
    if (typeof input[key] === 'boolean') s[key] = input[key];
  }
  if (input.customEngines !== undefined) s.customEngines = cleanCustomEngines(input.customEngines);
  s.searchEngine = RENAMED_ENGINES[s.searchEngine] ?? s.searchEngine;
  if (typeof input.searchEngine === 'string') {
    const wanted = RENAMED_ENGINES[input.searchEngine] ?? input.searchEngine;
    if (engineById(wanted, s.customEngines)) s.searchEngine = wanted;
  }
  if (!engineById(s.searchEngine, s.customEngines)) s.searchEngine = DEFAULTS.searchEngine;
  if (Array.isArray(input.bgColors)) {
    const colors = input.bgColors.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase()).slice(0, 3);
    if (colors.length >= 2) s.bgColors = colors;
  }
  if (typeof input.bgAngle === 'number' && Number.isFinite(input.bgAngle)) s.bgAngle = Math.round(Math.min(360, Math.max(0, input.bgAngle)));
  if (Array.isArray(input.spaces)) s.spaces = cleanSpaces(input.spaces);
  if (Number.isSafeInteger(input.spaceCount) && Number(input.spaceCount) >= 0) s.spaceCount = Number(input.spaceCount);
  if (Array.isArray(input.linkRules) || input.spaces) s.linkRules = cleanLinkRules(input.linkRules ?? s.linkRules, s.spaces);
  if (Array.isArray(input.boosts)) s.boosts = cleanBoosts(input.boosts);
  if (input.outsideLinks === 'tab' || input.outsideLinks === 'little') s.outsideLinks = input.outsideLinks;
  if (ARCHIVE_HOURS.includes(/** @type {any} */ (input.archiveHours))) s.archiveHours = /** @type {number} */ (input.archiveHours);
  if (input.passwordApp === '' || input.passwordApp === '1password' || input.passwordApp === 'bitwarden') s.passwordApp = input.passwordApp;
  if (Array.isArray(input.handsOffNot)) s.handsOffNot = [...new Set(input.handsOffNot.filter((a) => typeof a === 'string' && a.length > 0 && a.length <= 40))].slice(0, 100);
  if (input.googleForAgents === 'mine' || input.googleForAgents === 'own') s.googleForAgents = input.googleForAgents;
  if (input.keiroSearch === 'search' || input.keiroSearch === 'lite') s.keiroSearch = input.keiroSearch;
  if (input.shortcuts !== undefined) s.shortcuts = cleanShortcuts(input.shortcuts);
  if (Array.isArray(input.hiddenSites)) s.hiddenSites = [...new Set(input.hiddenSites.map(cleanHost).filter(Boolean))].slice(0, MAX_HIDDEN);
  if (input.widgets !== undefined) s.widgets = cleanWidgets(input.widgets);
  if (input.shortcutCount !== undefined) {
    const n = Number(input.shortcutCount);
    if (Number.isInteger(n) && n >= 0 && n <= 24) s.shortcutCount = n;
  }
  if (input.shortcutSize === 'small' || input.shortcutSize === 'medium' || input.shortcutSize === 'large') s.shortcutSize = input.shortcutSize;
  if (['small', 'default', 'large', 'larger', 'largest'].includes(/** @type {string} */ (input.textSize))) s.textSize = /** @type {any} */ (input.textSize);
  if (['system', 'os', 'sans', 'serif', 'mono'].includes(/** @type {string} */ (input.fontStyle))) s.fontStyle = /** @type {any} */ (input.fontStyle);
  if (typeof input.fontCustom === 'string') s.fontCustom = /^[\p{L}\p{N} _-]{1,40}$/u.test(input.fontCustom.trim()) ? input.fontCustom.trim() : '';
  if (typeof input.accent === 'string') s.accent = /^#[0-9a-f]{6}$/i.test(input.accent.trim()) ? input.accent.trim().toLowerCase() : '';
  if (input.corners === 'sharp' || input.corners === 'normal' || input.corners === 'round') s.corners = input.corners;
  if (input.aiProvider === 'anthropic' || input.aiProvider === 'openai') s.aiProvider = input.aiProvider;
  if (typeof input.aiModel === 'string' && /^[\w.:/@-]{1,120}$/.test(input.aiModel.trim())) s.aiModel = input.aiModel.trim();
  if (input.aiBaseUrl !== undefined) s.aiBaseUrl = httpUrl(input.aiBaseUrl, s.aiBaseUrl);
  if (input.lakeUrl !== undefined) s.lakeUrl = httpUrl(input.lakeUrl, s.lakeUrl);
  if (typeof input.lakeKb === 'string' && /^[\w-]{0,80}$/.test(input.lakeKb)) s.lakeKb = input.lakeKb;
  if (input.agentControl === 'ask' || input.agentControl === 'full' || input.agentControl === 'auto') s.agentControl = input.agentControl;
  if (input.agentTools === 'core' || input.agentTools === 'all') s.agentTools = input.agentTools;
  if (input.agentLaunch === 'show' || input.agentLaunch === 'tray') s.agentLaunch = input.agentLaunch;
  if (CLAUDE_MODELS.includes(/** @type {any} */ (input.claudeModel))) s.claudeModel = /** @type {any} */ (input.claudeModel);
  for (const key of /** @type {const} */ (['panelWidth', 'askWidth'])) {
    const value = OLD_ASK_WIDTHS[/** @type {string} */ (input[key])] ?? input[key];
    if (typeof value === 'number' && Number.isFinite(value)) s[key] = clampPanel(value);
  }
  if (input.askSide === 'right' || input.askSide === 'left') s.askSide = input.askSide;
  if (RUNNER_IDS.includes(/** @type {any} */ (input.agentRunner))) s.agentRunner = /** @type {any} */ (input.agentRunner);
  if (input.systemNotifications === 'all' || input.systemNotifications === 'important' || input.systemNotifications === 'off') s.systemNotifications = input.systemNotifications;
  for (const [key, most] of /** @type {const} */ ([['signInSites', 100], ['signInLent', 1000]])) {
    const hosts = input[key];
    if (Array.isArray(hosts)) s[key] = [...new Set(hosts.filter((h) => typeof h === 'string' && /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(h)))].slice(0, most).sort();
  }
  if (input.siteRules && typeof input.siteRules === 'object' && !Array.isArray(input.siteRules)) {
    /** @type {Record<string, 'allow' | 'ask' | 'block'>} */
    const rules = {};
    for (const [key, value] of Object.entries(input.siteRules).slice(0, MAX_SITE_RULES)) {
      const host = cleanHost(key);
      if (host && (value === 'allow' || value === 'ask' || value === 'block')) rules[host] = value;
    }
    s.siteRules = rules;
  }
  if (input.sitePermissions !== undefined) s.sitePermissions = cleanRules(input.sitePermissions);
  if (Array.isArray(input.toolbar)) {
    const wanted = /** @type {unknown[]} */ (input.toolbar);
    s.toolbar = TOOLBAR_ITEMS.filter((item) => wanted.includes(item));
  }
  return s;
}
