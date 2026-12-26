// Chromium command-line switches, from settings. Pure, so it is tested directly; main applies them before the app is ready.

// Keep the HTTP cache small; pages reload fast enough and disk stays tidy.
export const CACHE_BYTES = 128 * 1024 * 1024;

/**
 * @param {{ memorySaver: boolean, lightMode?: boolean, cdpPort: number, agentsEnabled: boolean }} settings
 * @returns {[string, string][]}
 */
export function chromiumSwitches({ memorySaver, lightMode, cdpPort, agentsEnabled }) {
  // Handing camera frames to the graphics card crashes Chromium's camera process on Windows a few seconds in, and the page is then
  // told there is no camera. Frames go through memory instead.
  const disabled = ['MediaFoundationD3D11VideoCapture'];
  // Thin overlay scrollbars that fade out when the page is idle, on every page and in Keiroid's own screens.
  const enabled = ['OverlayScrollbar', 'FluentOverlayScrollbar'];
  // With agents on, keep painting when other windows cover Keiroid (or it runs hidden): agents read, click and screenshot
  // pages while you work in another app. Without them, a covered window stops drawing, as in Chrome.
  if (agentsEnabled) disabled.push('CalculateNativeWinOcclusion');
  /** @type {[string, string][]} */
  const switches = [['disk-cache-size', String(CACHE_BYTES)]];
  // Pages are drawn by the processor: the graphics process and its drivers hold about 200 MB.
  if (lightMode) switches.push(['disable-gpu', '']);
  if (memorySaver) {
    // No idle page process kept ready for the next tab, and audio inside the main process instead of its own.
    disabled.push('SpareRendererForSitePerProcess', 'AudioServiceOutOfProcess');
    // Tabs on the same site share one page process instead of one each.
    switches.push(['process-per-site', '']);
  }
  switches.push(['enable-features', enabled.join(',')]);
  switches.push(['disable-features', disabled.join(',')]);
  // Chromium's own camera, microphone and location buttons (Google Meet uses them) do nothing in Electron. Without them sites
  // ask the ordinary way, which works.
  switches.push(['disable-blink-features', 'UserMediaElement,GeolocationElement']);
  if (cdpPort) switches.push(['remote-debugging-port', String(cdpPort)]);
  return switches;
}
