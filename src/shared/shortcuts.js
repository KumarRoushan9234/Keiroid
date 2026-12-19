// The browser shortcuts people carry over from every other browser, beyond the ones the menus show.
// Pure: main turns each entry into a hidden menu item, so the keys work whichever part of the window has focus.

/** Ctrl+1 to Ctrl+8 pick that tab, Ctrl+9 the last one, as everywhere else. @param {number[]} ids tab ids in strip order @param {number} n 1 to 9 */
export const tabForNumber = (ids, n) => (n === 9 ? ids[ids.length - 1] : ids[n - 1]);

/** @typedef {'reload' | 'hard-reload' | 'address' | 'next-tab' | 'previous-tab' | 'close-tab' | 'zoom-in' | 'clear-data' | 'home'} Action */

/** @type {{ accelerator: string, action: Action }[]} */
export const EXTRA_SHORTCUTS = [
  { accelerator: 'F5', action: 'reload' },
  { accelerator: 'CmdOrCtrl+F5', action: 'hard-reload' },
  { accelerator: 'CmdOrCtrl+Shift+R', action: 'hard-reload' },
  { accelerator: 'Alt+D', action: 'address' },
  { accelerator: 'F6', action: 'address' },
  { accelerator: 'CmdOrCtrl+E', action: 'address' },
  { accelerator: 'CmdOrCtrl+PageDown', action: 'next-tab' },
  { accelerator: 'CmdOrCtrl+PageUp', action: 'previous-tab' },
  { accelerator: 'CmdOrCtrl+F4', action: 'close-tab' },
  { accelerator: 'CmdOrCtrl+Shift+Plus', action: 'zoom-in' },
  { accelerator: 'CmdOrCtrl+numadd', action: 'zoom-in' },
  { accelerator: 'CmdOrCtrl+Shift+Delete', action: 'clear-data' },
  { accelerator: 'Alt+Home', action: 'home' },
];
