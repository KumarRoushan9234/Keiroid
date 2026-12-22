// Deterministic screenshot geometry. Screenshots are sized in CSS pixels (never device pixels), so a 2x screen
// doesn't make the image bigger for no more to read. Pure: cdp.js and tests share it.
export const SHOT = { maxWidth: 1280, maxFullHeight: 8000, quality: 60 };

/**
 * Where to clip and how much to scale so the output is `width` CSS pixels wide (shrunk to fit `maxWidth`, and
 * further by `scale`). Chromium applies the display's device pixel ratio on top of the clip scale, so the clip scale
 * is divided by `dpr`: the output width is exactly `min(width, maxWidth) * scale` CSS pixels on any screen.
 * @param {{ width: number, height: number, contentHeight?: number, full?: boolean, scale?: number, dpr?: number, maxWidth?: number, maxFullHeight?: number }} options
 */
export function shotPlan({ width, height, contentHeight = 0, full = false, scale = 1, dpr = 1, maxWidth = SHOT.maxWidth, maxFullHeight = SHOT.maxFullHeight }) {
  const w = Math.max(1, Math.round(width));
  const tall = full ? Math.min(Math.max(contentHeight || height, height), maxFullHeight) : height;
  const h = Math.max(1, Math.round(tall));
  const ratio = Math.min(4, Math.max(0.5, Number(dpr) || 1));
  const shrink = Math.min(1, Math.max(0.1, Number(scale) || 1));
  const fit = Math.min(1, maxWidth / w) * shrink;
  return {
    width: w,
    height: h,
    scale: fit / ratio,
    dpr: ratio,
    outWidth: Math.max(1, Math.round(w * fit)),
    outHeight: Math.max(1, Math.round(h * fit)),
  };
}

/**
 * A CSS viewport for a screenshot: a named device preset, or explicit width and height, with mobile emulation.
 * Null when neither is given (capture the tab as it is).
 * @param {{ width?: number, height?: number, mobile?: boolean, dpr?: number } | undefined} viewport
 * @param {{ id: string, width: number, height: number, dpr: number, mobile: boolean, ua?: string } | undefined} preset
 */
export function viewportFor(viewport, preset) {
  if (preset) return { width: preset.width, height: preset.height, dpr: preset.dpr, mobile: preset.mobile, ua: preset.ua };
  if (!viewport) return null;
  const width = Math.round(Number(viewport.width) || 0);
  const height = Math.round(Number(viewport.height) || 0);
  if (width < 200 || height < 200 || width > 4096 || height > 4096) return null;
  const mobile = Boolean(viewport.mobile);
  const dpr = Math.min(4, Math.max(1, Number(viewport.dpr) || (mobile ? 2 : 1)));
  return { width, height, dpr, mobile };
}
