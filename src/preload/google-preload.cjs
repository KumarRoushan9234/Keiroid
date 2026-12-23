// Google sign-in compatibility. Registered for every session by shields.js. On accounts.google.com only, and only
// while the Google sign-in setting is on, presents the page as Google Chrome so Google lets you sign in.
const { ipcRenderer, webFrame } = require('electron');

/**
 * On Google's sign-in pages, match what the requests say: Google Chrome's brands, and the window.chrome parts Chrome
 * has and Electron lacks. Runs in the page's own world. @param {string} major
 */
function chromeish(major) {
  const brands = [{ brand: 'Google Chrome', version: major }, { brand: 'Chromium', version: major }, { brand: 'Not_A Brand', version: '24' }];
  const data = navigator.userAgentData;
  if (data) {
    const proto = Object.getPrototypeOf(data);
    Object.defineProperty(proto, 'brands', { get: () => brands.map((b) => ({ ...b })), configurable: true });
    const high = proto.getHighEntropyValues;
    proto.getHighEntropyValues = async function (/** @type {string[]} */ hints) {
      const values = await high.call(this, hints);
      const full = values.uaFullVersion || `${major}.0.0.0`;
      return { ...values, brands: brands.map((b) => ({ ...b })), ...(hints.includes('fullVersionList') ? { fullVersionList: brands.map((b) => ({ brand: b.brand, version: b.brand === 'Not_A Brand' ? '24.0.0.0' : full })) } : {}) };
    };
  }
  // Google asks for passkeys quietly, to list them under the email box. Electron can't do that and opens the full Windows
  // passkey window over the page instead, so say it isn't available. "Use a passkey" still opens that window when chosen.
  const Passkey = /** @type {any} */ (window).PublicKeyCredential;
  if (Passkey) {
    Passkey.isConditionalMediationAvailable = async () => false;
    const capabilities = Passkey.getClientCapabilities?.bind(Passkey);
    if (capabilities) Passkey.getClientCapabilities = async () => ({ ...(await capabilities()), conditionalGet: false });
    const credentials = Object.getPrototypeOf(navigator.credentials);
    const get = credentials.get;
    credentials.get = function (/** @type {any} */ options) {
      if (options?.mediation !== 'conditional') return get.call(this, options);
      // What Chrome does while nobody picks a passkey: wait until the page gives up.
      return new Promise((_resolve, reject) => {
        const signal = options.signal;
        const stop = () => reject(signal.reason);
        if (signal?.aborted) stop();
        else signal?.addEventListener('abort', stop, { once: true });
      });
    };
  }
  const w = /** @type {any} */ (window);
  w.chrome ??= {};
  w.chrome.app ??= { isInstalled: false, InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' }, RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }, getDetails: () => null, getIsInstalled: () => false };
  const start = performance.timeOrigin / 1000;
  w.chrome.csi ??= () => ({ onloadT: Math.round(start * 1000 + performance.now()), pageT: performance.now(), startE: Math.round(start * 1000), tran: 15 });
  w.chrome.loadTimes ??= () => ({ commitLoadTime: start, connectionInfo: 'h2', finishDocumentLoadTime: 0, finishLoadTime: 0, firstPaintAfterLoadTime: 0, firstPaintTime: 0, navigationType: 'Other', npnNegotiatedProtocol: 'h2', requestTime: start, startLoadTime: start, wasAlternateProtocolAvailable: false, wasFetchedViaSpdy: true, wasNpnNegotiated: true });
}

try {
  if (location.hostname === 'accounts.google.com' && ipcRenderer.sendSync('keiroid:google-compat') === true) {
    void webFrame.executeJavaScript(`(${chromeish})(${JSON.stringify(process.versions.chrome.split('.')[0])});`);
  }
} catch {
  // Never break a page over this.
}
