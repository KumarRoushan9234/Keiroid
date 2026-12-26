// The browser UI's only bridge to the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const EVENTS = new Set(['state', 'ai:event', 'ai:changed', 'focus-address', 'notices', 'menu', 'open-section', 'find-open', 'find-result', 'palette', 'group-rename', 'space-rename', 'split-drag', 'small']);

contextBridge.exposeInMainWorld('keiroid', {
  /** The path of a file the user dropped. @param {File} file */
  pathOf: (file) => webUtils.getPathForFile(file),
  /** @param {string} channel @param {...unknown} args */
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  /** @param {string} event @param {(...args: unknown[]) => void} listener */
  on: (event, listener) => {
    if (EVENTS.has(event)) ipcRenderer.on(event, (_e, ...args) => listener(...args));
  },
});
