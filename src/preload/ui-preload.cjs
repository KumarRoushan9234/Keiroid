// The browser UI's only bridge to the main process.
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = new Set(['state', 'ai:text', 'focus-address', 'notices', 'menu', 'open-section', 'find-open', 'find-result', 'palette']);

contextBridge.exposeInMainWorld('keiro', {
  /** @param {string} channel @param {...unknown} args */
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  /** @param {string} event @param {(...args: unknown[]) => void} listener */
  on: (event, listener) => {
    if (EVENTS.has(event)) ipcRenderer.on(event, (_e, ...args) => listener(...args));
  },
});
