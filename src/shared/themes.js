// Themes: each is a set of colours used by the browser chrome, the new tab page and keiro:// pages.
// Pure data and functions, no DOM or Electron, so main, the UI and tests share it.

/**
 * @typedef {object} ThemeColors
 * @property {'dark' | 'light'} scheme
 * @property {string} bg       Window and tab strip.
 * @property {string} surface  Toolbar, active tab, side panel.
 * @property {string} raised   Inputs and code blocks.
 * @property {string} line
 * @property {string} fg
 * @property {string} muted
 * @property {string} accent
 * @property {string} agent    Agent tabs and activity.
 * @property {string} good     Shields.
 * @property {string} danger
 */

/** @type {Record<string, { name: string } & ThemeColors>} */
export const THEMES = {
  'keiro-dark': {
    name: 'Keiro Dark', scheme: 'dark',
    bg: '#09090b', surface: '#111113', raised: '#19191d', line: '#26262c',
    fg: '#ededef', muted: '#8b8b94', accent: '#6e8bff', agent: '#b28cff', good: '#4cc38a', danger: '#f2555a',
  },
  'keiro-light': {
    name: 'Keiro Light', scheme: 'light',
    bg: '#f7f7f8', surface: '#ffffff', raised: '#f0f0f2', line: '#e4e4e8',
    fg: '#121316', muted: '#6b6e76', accent: '#3d63f0', agent: '#7c4ddc', good: '#1d8a50', danger: '#d63b3f',
  },
  midnight: {
    name: 'Midnight', scheme: 'dark',
    bg: '#000000', surface: '#0b0b0d', raised: '#151518', line: '#222226',
    fg: '#ededef', muted: '#8a8a90', accent: '#4f8cff', agent: '#c58af9', good: '#81c995', danger: '#f28b82',
  },
  night: {
    name: 'Night', scheme: 'dark',
    bg: '#0e0b1f', surface: '#161230', raised: '#1f1a40', line: '#2c2655',
    fg: '#ece9ff', muted: '#a49fc7', accent: '#8b7bff', agent: '#e08af9', good: '#7fd1a8', danger: '#ff8fa3',
  },
  paper: {
    name: 'Paper', scheme: 'light',
    bg: '#f3efe6', surface: '#fbf9f4', raised: '#ede8dd', line: '#e0d9ca',
    fg: '#22201c', muted: '#6e685c', accent: '#2f5bd3', agent: '#8a3fb8', good: '#2f7d4a', danger: '#c0392b',
  },
  forest: {
    name: 'Forest', scheme: 'dark',
    bg: '#0b130f', surface: '#111c16', raised: '#18271f', line: '#22362a',
    fg: '#e6f0ea', muted: '#93a89b', accent: '#5cc98a', agent: '#c58af9', good: '#81c995', danger: '#f28b82',
  },
  ember: {
    name: 'Ember', scheme: 'dark',
    bg: '#140d0a', surface: '#1d1410', raised: '#291c16', line: '#3a2a21',
    fg: '#f5ece6', muted: '#b39a8b', accent: '#ff8a4c', agent: '#d8a0ff', good: '#9ccc65', danger: '#ff7a7a',
  },
  contrast: {
    name: 'High contrast', scheme: 'dark',
    bg: '#000000', surface: '#000000', raised: '#0d0d0d', line: '#ffffff',
    fg: '#ffffff', muted: '#e6e6e6', accent: '#ffd400', agent: '#ff9cff', good: '#7dff9b', danger: '#ff6b6b',
  },
};

/** `system` follows the OS between Keiro Dark and Keiro Light. */
export const THEME_IDS = ['system', ...Object.keys(THEMES)];

/** Accent choices. Empty means the theme's own. */
export const ACCENTS = ['', '#4f8cff', '#22d3ee', '#a855f7', '#81c995', '#ff8a4c', '#f472b6'];

export const TRANSPARENCY = /** @type {const} */ (['off', 'subtle', 'full']);

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Text colour that reads on top of `hex`. @param {string} hex */
export function textOn(hex) {
  return luminance(hex) > 0.4 ? '#000000' : '#ffffff';
}

/**
 * @typedef {object} ResolvedTheme
 * @property {string} id
 * @property {'dark' | 'light'} scheme
 * @property {'off' | 'subtle' | 'full'} transparency
 * @property {Record<string, string>} vars  CSS custom properties, names without `--`.
 */

/**
 * @param {{ theme: string, accent: string, transparency: 'off' | 'subtle' | 'full' }} settings
 * @param {boolean} osDark
 * @returns {ResolvedTheme}
 */
export function resolveTheme(settings, osDark) {
  const id = settings.theme === 'system' || !THEMES[settings.theme] ? (osDark ? 'keiro-dark' : 'keiro-light') : settings.theme;
  const { name: _name, scheme, ...colors } = THEMES[id];
  const accent = settings.accent && ACCENTS.includes(settings.accent) && id !== 'contrast' ? settings.accent : colors.accent;
  /** @type {Record<string, string>} */
  const vars = {};
  for (const [key, value] of Object.entries({ ...colors, accent })) vars[key] = value;
  vars['accent-fg'] = textOn(accent);
  return { id, scheme, transparency: settings.transparency, vars };
}

/** The `:root { --x: … }` block for pages that can't run scripts. @param {ResolvedTheme} theme */
export function cssVars(theme) {
  return `:root{color-scheme:${theme.scheme};${Object.entries(theme.vars).map(([k, v]) => `--${k}:${v}`).join(';')}}`;
}
