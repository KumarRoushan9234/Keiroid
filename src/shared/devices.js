// DevTools screen modes: device sizes, colour scheme, network throttling, vision. Pure, for main, the UI and tests.

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';

/** @typedef {{ id: string, name: string, width?: number, height?: number, dpr?: number, mobile?: boolean, ua?: string }} Device */

/** @type {Device[]} */
export const DEVICES = [
  { id: 'responsive', name: 'Responsive' },
  { id: 'iphone-15', name: 'iPhone 15', width: 393, height: 852, dpr: 3, mobile: true, ua: IOS },
  { id: 'pixel-8', name: 'Pixel 8', width: 412, height: 915, dpr: 2.625, mobile: true, ua: ANDROID },
  { id: 'ipad', name: 'iPad Air', width: 820, height: 1180, dpr: 2, mobile: true, ua: IPAD },
  { id: 'laptop', name: 'Laptop', width: 1280, height: 800, dpr: 1 },
  { id: 'desktop', name: 'Desktop', width: 1920, height: 1080, dpr: 1 },
  { id: 'custom', name: 'Custom' },
];
export const DEVICE_IDS = DEVICES.map((d) => d.id);

/** Network presets, in the units Network.emulateNetworkConditions takes (ms, bytes per second). */
export const THROTTLE = /** @type {Record<string, { name: string, offline: boolean, latency: number, down: number, up: number }>} */ ({
  off: { name: 'No throttling', offline: false, latency: 0, down: -1, up: -1 },
  'fast-4g': { name: 'Fast 4G', offline: false, latency: 60, down: (9 * 1024 * 1024) / 8, up: (1.5 * 1024 * 1024) / 8 },
  'slow-4g': { name: 'Slow 4G', offline: false, latency: 150, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 },
  '3g': { name: '3G', offline: false, latency: 300, down: (780 * 1024) / 8, up: (330 * 1024) / 8 },
  offline: { name: 'Offline', offline: true, latency: 0, down: 0, up: 0 },
});
export const SCHEMES = /** @type {const} */ (['auto', 'light', 'dark']);
export const VISION = /** @type {const} */ (['none', 'blurredVision', 'reducedContrast', 'protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia']);
export const DOCKS = /** @type {const} */ (['auto', 'right', 'bottom', 'left']);

/**
 * @typedef {object} Screen
 * @property {string} device  One of DEVICE_IDS.
 * @property {number} width   For custom, CSS px.
 * @property {number} height
 * @property {boolean} rotate  Landscape.
 * @property {'auto' | 'light' | 'dark'} scheme
 * @property {string} throttle  A THROTTLE id.
 * @property {string} vision    One of VISION.
 * @property {'' | 'print'} media
 * @property {boolean} reducedMotion
 */

/** @type {Readonly<Screen>} */
export const DEFAULT_SCREEN = Object.freeze({ device: 'responsive', width: 0, height: 0, rotate: false, scheme: 'auto', throttle: 'off', vision: 'none', media: '', reducedMotion: false });

/** Merge changes into a screen, keeping only known values. @param {Record<string, unknown>} input @param {Screen} [current] @returns {Screen} */
export function cleanScreen(input, current = DEFAULT_SCREEN) {
  const s = { ...current };
  const size = (/** @type {unknown} */ v) => Math.min(4096, Math.max(200, Math.round(Number(v))));
  if (typeof input.device === 'string' && DEVICE_IDS.includes(input.device)) s.device = input.device;
  if (input.width !== undefined && Number.isFinite(Number(input.width))) { s.width = size(input.width); s.device = 'custom'; }
  if (input.height !== undefined && Number.isFinite(Number(input.height))) { s.height = size(input.height); s.device = 'custom'; }
  if (s.device === 'custom' && (!s.width || !s.height)) { s.width ||= 400; s.height ||= 800; }
  // A typed size is the size you see: it replaces the rotation.
  if (input.width !== undefined || input.height !== undefined) s.rotate = false;
  if (typeof input.rotate === 'boolean') s.rotate = input.rotate;
  if (typeof input.scheme === 'string' && SCHEMES.includes(/** @type {any} */ (input.scheme))) s.scheme = /** @type {Screen['scheme']} */ (input.scheme);
  if (typeof input.throttle === 'string' && Object.hasOwn(THROTTLE, input.throttle)) s.throttle = input.throttle;
  if (typeof input.vision === 'string' && VISION.includes(/** @type {any} */ (input.vision))) s.vision = input.vision;
  if (input.media === '' || input.media === 'print') s.media = input.media;
  if (typeof input.reducedMotion === 'boolean') s.reducedMotion = input.reducedMotion;
  return s;
}

/** The emulated viewport for a screen, or null when the page just fills its space. @param {Screen} s */
export function screenSize(s) {
  const d = DEVICES.find((x) => x.id === s.device);
  if (!d || d.id === 'responsive') return null;
  const w = d.id === 'custom' ? s.width : d.width ?? 0;
  const h = d.id === 'custom' ? s.height : d.height ?? 0;
  if (!w || !h) return null;
  return { width: s.rotate ? h : w, height: s.rotate ? w : h, dpr: d.dpr ?? 1, mobile: d.mobile === true, ua: d.ua ?? '' };
}

/** True when a screen changes nothing. @param {Screen} s */
export const isPlainScreen = (s) => JSON.stringify({ ...s, width: 0, height: 0 }) === JSON.stringify({ ...DEFAULT_SCREEN }) && s.device === 'responsive';
