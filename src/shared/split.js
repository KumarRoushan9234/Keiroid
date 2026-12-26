// Split view geometry. Pure, for main and tests.

/** Corners of a preview shown over a page. */
export const PEEK_RADIUS = 10;

/** Where a preview goes over the page area, with the page still in sight around it. @param {{ x: number, y: number, width: number, height: number }} bounds */
export function peekRect(bounds) {
  const side = Math.round(Math.min(Math.max(bounds.width * 0.06, 12), 96));
  const top = Math.round(Math.min(Math.max(bounds.height * 0.04, 12), 32));
  return { x: bounds.x + side, y: bounds.y + top, width: Math.max(1, bounds.width - 2 * side), height: Math.max(1, bounds.height - 2 * top) };
}

/**
 * The left and right page rectangles inside the content area, with a gap between them for the divider.
 * The ratio is the left page's share, kept between 0.2 and 0.8.
 * @param {{ x: number, y: number, width: number, height: number }} bounds @param {number} ratio @param {number} gap
 */
export function splitRects(bounds, ratio, gap) {
  const { x, y, width, height } = bounds;
  const share = Math.min(0.8, Math.max(0.2, Number.isFinite(ratio) ? ratio : 0.5));
  const leftWidth = Math.max(0, Math.round((width - gap) * share));
  const rightWidth = Math.max(0, width - leftWidth - gap);
  return [{ x, y, width: leftWidth, height }, { x: x + leftWidth + gap, y, width: rightWidth, height }];
}

/**
 * The top and bottom rectangles inside an area, with a gap between them. The ratio is the top's share, kept between 0.2 and 0.8.
 * @param {{ x: number, y: number, width: number, height: number }} bounds @param {number} ratio @param {number} gap
 */
export function stackRects(bounds, ratio, gap) {
  const { x, y, width, height } = bounds;
  const share = Math.min(0.8, Math.max(0.2, Number.isFinite(ratio) ? ratio : 0.5));
  const topHeight = Math.max(0, Math.round((height - gap) * share));
  const bottomHeight = Math.max(0, height - topHeight - gap);
  return [{ x, y, width, height: topHeight }, { x, y: y + topHeight + gap, width, height: bottomHeight }];
}

/** DevTools take between a fifth and DEVTOOLS_MAX of a tab, so the page always keeps most of it. */
export const DEVTOOLS_MAX = 0.6;
/**
 * DevTools' share along one side of a tab: kept between 0.2 and DEVTOOLS_MAX, and never under minPx unless that would
 * pass DEVTOOLS_MAX. @param {number} length @param {number} share @param {number} minPx
 */
export function devtoolsShare(length, share, minPx) {
  const wanted = Math.min(DEVTOOLS_MAX, Math.max(0.2, Number.isFinite(share) ? share : 0.36));
  if (!(length > 0)) return wanted;
  return Math.max(wanted, Math.min(minPx / length, DEVTOOLS_MAX));
}

/** Below this width a tab's DevTools go under the page instead of beside it. */
export const DEVTOOLS_SIDE_MIN = 720;

/** Height of the screen bar above a page while its DevTools are open. */
export const SCREEN_BAR = 40;

/**
 * A tab's page and DevTools rectangles. dock 'auto' puts DevTools on the right like Chrome, or at the bottom when the area
 * is narrow; 'right', 'bottom' and 'left' pin it. share is DevTools' part of the area, kept between 0.2 and 0.8.
 * @param {{ x: number, y: number, width: number, height: number }} area @param {number} share @param {number} gap
 * @param {'auto' | 'right' | 'bottom' | 'left'} [dock]
 */
export function devtoolsRects(area, share, gap, dock = 'auto') {
  const side = dock === 'auto' ? (area.width >= DEVTOOLS_SIDE_MIN ? 'right' : 'bottom') : dock;
  const tools = devtoolsShare((side === 'bottom' ? area.height : area.width) - gap, share, side === 'bottom' ? 200 : 320);
  if (side === 'bottom') return stackRects(area, 1 - tools, gap);
  if (side === 'left') {
    const [left, right] = splitRects(area, tools, gap);
    return [right, left];
  }
  return splitRects(area, 1 - tools, gap);
}

/**
 * Inside a page's rectangle while DevTools are open: the screen bar on top, and where the page view goes. An emulated
 * device is scaled down to fit (never up) and centred, 16px in from the edges.
 * @param {{ x: number, y: number, width: number, height: number }} page @param {{ width: number, height: number } | null} device
 */
export function screenRects(page, device) {
  const bar = { x: page.x, y: page.y, width: page.width, height: Math.min(SCREEN_BAR, page.height) };
  const content = { x: page.x, y: page.y + bar.height, width: page.width, height: Math.max(0, page.height - bar.height) };
  if (!device) return { bar, view: content, scale: 1 };
  const pad = 16;
  const scale = Math.max(0.1, Math.min(1, (content.width - pad * 2) / device.width, (content.height - pad * 2) / device.height));
  const width = Math.round(device.width * scale);
  const height = Math.round(device.height * scale);
  return { bar, view: { x: content.x + Math.round((content.width - width) / 2), y: content.y + pad, width, height }, scale };
}
