// Sign-in pages (Google, LinkedIn, GitHub) ask for passkeys quietly, to list them under the name box. Electron can't do that
// and opens the full Windows passkey window over the page instead, so this says it isn't available. A button like "Sign in
// with a passkey" still opens that window. Registered for every session by shields.js; runs in the page.
const { contextBridge } = require('electron');

function noQuietPasskeys() {
  const Passkey = /** @type {any} */ (window).PublicKeyCredential;
  if (!Passkey) return;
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

if (/^https?:$/.test(location.protocol)) contextBridge.executeInMainWorld({ func: noQuietPasskeys });
