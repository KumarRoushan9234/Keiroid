// Themes: the colours used by the browser chrome, the new tab page and keiroid:// pages.
// Pure data and functions, no DOM or Electron, so main, the UI and tests share it.

/**
 * @typedef {object} ThemeColors
 * @property {'dark' | 'light'} scheme
 * @property {string} strip    The tab strip and the window buttons' background.
 * @property {string} bg       Page background: Settings, the new tab, history.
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

/**
 * Two modes in neutral greys. What is on or chosen is ink (`on`, resolved below); the orange accent is for links and progress
 * only, and the logo's blue for anything an agent does. `system` follows the OS.
 * @type {Record<'dark' | 'light', { name: string } & ThemeColors>}
 */
export const THEMES = {
  dark: {
    name: 'Dark', scheme: 'dark',
    strip: '#0a0a0b', bg: '#0f0f10', surface: '#18181a', raised: '#232326', line: '#343438',
    fg: '#ededef', muted: '#9c9ca3', accent: '#ff7a3d', agent: '#7db0ff', good: '#4fd08f', danger: '#ff6b6b',
  },
  light: {
    name: 'Light', scheme: 'light',
    strip: '#e8e8ea', bg: '#f5f5f6', surface: '#fcfcfd', raised: '#ececee', line: '#d6d6da',
    fg: '#161618', muted: '#5e5e65', accent: '#c23c10', agent: '#2a5fc4', good: '#1d7a50', danger: '#b0231c',
  },
};

export const THEME_IDS = ['system', 'dark', 'light'];

/** Themes from before the redesign, by the mode they were closest to. */
const OLD_LIGHT = new Set(['keiro-light', 'paper', 'low-tide']);
const OLD_DARK = new Set(['keiro-dark', 'midnight', 'night', 'forest', 'ember', 'indigo-hour', 'kelp-forest', 'moon-haze', 'autumn-ridge', 'shrine-gate', 'contrast']);

/** A saved theme id as one of THEME_IDS; anything unknown follows the system. @param {unknown} id */
export function themeId(id) {
  if (typeof id !== 'string') return 'system';
  if (THEME_IDS.includes(id)) return id;
  if (OLD_LIGHT.has(id)) return 'light';
  return OLD_DARK.has(id) ? 'dark' : 'system';
}

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Black or white, whichever reads better on top of `hex`. @param {string} hex */
export function textOn(hex) {
  const l = luminance(hex);
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff';
}

/**
 * @typedef {object} ResolvedTheme
 * @property {string} id
 * @property {'dark' | 'light'} scheme
 * @property {Record<string, string>} vars  CSS custom properties, names without `--`.
 */

/** The text size of the browser's own UI, in px, by setting. */
export const TEXT_PX = /** @type {Record<string, number>} */ ({ small: 12, default: 13, large: 14, larger: 15, largest: 16 });
/** How much Keiroid's own pages and Settings are zoomed, by text size. */
export const TEXT_ZOOM = /** @type {Record<string, number>} */ ({ small: 0.9, default: 1, large: 1.15, larger: 1.3, largest: 1.5 });
const FONT_STACKS = /** @type {Record<string, string>} */ ({
  os: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
  sans: 'Arial, "Helvetica Neue", Helvetica, sans-serif',
  serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", serif',
  mono: '"JetBrains Mono", ui-monospace, Consolas, "SF Mono", Menlo, monospace',
});
/** Corner radii in px (small, normal, large, extra large) for each choice; normal is the stylesheet's own. */
const CORNERS = /** @type {Record<string, [number, number, number]>} */ ({ sharp: [0, 0, 0], round: [8, 12, 16] });

/**
 * @param {{ theme: string, accent?: string, textSize?: string, fontStyle?: string, fontCustom?: string, corners?: string }} settings
 * @param {boolean} osDark
 * @returns {ResolvedTheme}
 */
export function resolveTheme(settings, osDark) {
  const chosen = themeId(settings.theme);
  const id = chosen === 'system' ? (osDark ? 'dark' : 'light') : /** @type {'dark' | 'light'} */ (chosen);
  const { name: _name, scheme, ...colors } = THEMES[id];
  /** @type {Record<string, string>} */
  const vars = { ...colors, on: colors.fg };
  if (/^#[0-9a-f]{6}$/i.test(settings.accent ?? '')) {
    vars.accent = /** @type {string} */ (settings.accent);
    vars.good = vars.accent;
    vars.on = vars.accent;
  }
  vars['accent-fg'] = textOn(vars.accent);
  vars['on-fg'] = vars.on === colors.fg ? colors.bg : textOn(vars.on);
  const px = TEXT_PX[settings.textSize ?? 'default'];
  if (px && px !== TEXT_PX.default) vars.fs = `${px}px`;
  // A name you typed is quoted; the validated characters can't close the quote.
  const custom = settings.fontCustom?.replace(/["\\]/g, '');
  if (custom) vars.sans = `"${custom}", system-ui, sans-serif`;
  else if (settings.fontStyle && FONT_STACKS[settings.fontStyle]) vars.sans = FONT_STACKS[settings.fontStyle];
  // Your font is used for titles too.
  if (vars.sans) vars.display = vars.sans;
  const radii = CORNERS[settings.corners ?? ''];
  if (radii) {
    const [sm, lg, xl] = radii;
    Object.assign(vars, { 'r-sm': `${sm}px`, radius: `${sm}px`, 'r-lg': `${lg}px`, 'r-xl': `${xl}px` });
  }
  return { id, scheme, vars };
}

/** The `:root { --x: … }` block for pages that can't run scripts. @param {ResolvedTheme} theme */
export function cssVars(theme) {
  return `:root{color-scheme:${theme.scheme};${Object.entries(theme.vars).map(([k, v]) => `--${k}:${v}`).join(';')}}`;
}
