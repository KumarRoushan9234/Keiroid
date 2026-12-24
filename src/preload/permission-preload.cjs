// Pages look up a permission before asking for it. Chromium's answer inside Electron is only yes or no, so a site nobody has
// decided on yet looks refused, and many sites then never ask. This says "not decided yet" where that is the truth.
// Registered for your own and private tabs only (main.js); runs in the page, not in pages embedded in it.
const { contextBridge, ipcRenderer } = require('electron');

/** Runs in the page's own world. @param {(name: string) => 'granted' | 'denied' | 'prompt'} stateOf */
function honest(stateOf) {
  const OURS = ['camera', 'microphone', 'geolocation', 'notifications'];
  if (window.Permissions) {
    const query = Permissions.prototype.query;
    Permissions.prototype.query = async function (/** @type {any} */ wanted) {
      const status = await query.call(this, wanted);
      const name = String(wanted?.name);
      if (OURS.includes(name)) Object.defineProperty(status, 'state', { get: () => stateOf(name), configurable: true });
      return status;
    };
  }
  if (window.Notification) {
    Object.defineProperty(Notification, 'permission', { get: () => { const state = stateOf('notifications'); return state === 'prompt' ? 'default' : state; }, configurable: true });
  }
}

if (/^https?:$/.test(location.protocol)) {
  contextBridge.executeInMainWorld({ func: honest, args: [(/** @type {string} */ name) => ipcRenderer.sendSync('keiroid:permission', String(name))] });
}
