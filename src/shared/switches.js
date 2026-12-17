// Chromium command-line switches, from settings. Pure, so it is tested directly; main applies them before the app is ready.

// Keep the HTTP cache small; pages reload fast enough and disk stays tidy.
export const CACHE_BYTES = 128 * 1024 * 1024;

/**
 * @param {{ memorySaver: boolean, cdpPort: number }} settings
 * @returns {[string, string][]}
 */
export function chromiumSwitches({ memorySaver, cdpPort }) {
  // Keep painting when other windows cover Keiro (or it runs hidden): agents read, click and screenshot pages
  // even while you work in another app. Chromium would otherwise stop drawing an occluded window.
  const disabled = ['CalculateNativeWinOcclusion'];
  /** @type {[string, string][]} */
  const switches = [['disk-cache-size', String(CACHE_BYTES)]];
  if (memorySaver) {
    // No idle page process kept ready for the next tab, and audio inside the main process instead of its own.
    disabled.push('SpareRendererForSitePerProcess', 'AudioServiceOutOfProcess');
    // Tabs on the same site share one page process instead of one each.
    switches.push(['process-per-site', '']);
  }
  switches.push(['disable-features', disabled.join(',')]);
  if (cdpPort) switches.push(['remote-debugging-port', String(cdpPort)]);
  return switches;
}
