// Menus drawn by Keiroid itself (not the OS): the item model sent to the menu view, and where a menu fits.
// Items use the same shape as Electron's menu templates, so callers build them the same way.

/**
 * @typedef {object} MenuItem
 * @property {string} [label]
 * @property {'separator' | 'normal' | 'checkbox'} [type]
 * @property {() => unknown} [click]
 * @property {boolean} [enabled]
 * @property {boolean} [checked]
 * @property {string} [accelerator]  Shown only; shortcuts are registered elsewhere.
 * @property {string} [icon]  Icon name from src/ui/icons.js.
 * @property {boolean} [danger]
 * @property {MenuItem[]} [submenu]
 */

/**
 * What the menu view gets: no functions, just ids.
 * @typedef {{ sep: true } | { id: number, label: string, icon: string, accel: string, enabled: boolean, checked: boolean, danger: boolean, submenu: MenuModel[] | null }} MenuModel
 */

/** Show a shortcut the way the platform writes it. @param {string} accelerator @param {string} platform */
export function formatAccel(accelerator, platform) {
  if (!accelerator) return '';
  const mac = platform === 'darwin';
  const names = /** @type {Record<string, string>} */ (mac
    ? { CmdOrCtrl: '⌘', CommandOrControl: '⌘', Cmd: '⌘', Command: '⌘', Ctrl: '⌃', Control: '⌃', Shift: '⇧', Alt: '⌥', Option: '⌥', Escape: 'Esc', Plus: '+' }
    : { CmdOrCtrl: 'Ctrl', CommandOrControl: 'Ctrl', Cmd: 'Ctrl', Command: 'Ctrl', Control: 'Ctrl', Escape: 'Esc', Plus: '+' });
  const parts = accelerator.split('+').map((p) => names[p] ?? p);
  return parts.join(mac ? '' : '+');
}

/**
 * Turn template items into the model, collecting each clickable item's function under its id.
 * Drops hidden-useless separators (leading, trailing, doubled).
 * @param {MenuItem[]} items
 * @param {string} platform
 * @param {Map<number, () => unknown>} [runs]
 * @returns {{ model: MenuModel[], runs: Map<number, () => unknown> }}
 */
export function toModel(items, platform, runs = new Map()) {
  /** @type {MenuModel[]} */
  const model = [];
  for (const item of items) {
    if (item.type === 'separator') {
      if (model.length && !('sep' in model[model.length - 1])) model.push({ sep: true });
      continue;
    }
    const id = runs.size + 1;
    // Claim the id before the submenu takes the next ones.
    runs.set(id, item.click && !item.submenu ? item.click : () => {});
    const submenu = item.submenu ? toModel(item.submenu, platform, runs).model : null;
    model.push({
      id,
      label: String(item.label ?? ''),
      icon: item.icon ?? '',
      accel: formatAccel(item.accelerator ?? '', platform),
      enabled: item.enabled !== false && (Boolean(item.click) || Boolean(submenu?.length)),
      checked: Boolean(item.checked),
      danger: Boolean(item.danger),
      submenu,
    });
  }
  while (model.length && 'sep' in model[model.length - 1]) model.pop();
  return { model, runs };
}

/**
 * Where a menu of size w×h goes so it stays inside the area. A context menu opens down-right of the point and flips
 * up or left at the edges; align 'right' puts the menu's right edge at x (a menu under a button on the right).
 * @param {{ x: number, y: number, align?: 'left' | 'right' }} at
 * @param {number} w @param {number} h @param {number} W @param {number} H
 * @param {number} [margin]
 */
export function fit(at, w, h, W, H, margin = 8) {
  let x = at.align === 'right' ? at.x - w : at.x;
  let y = at.y;
  if (x + w > W - margin) x = at.align === 'right' ? W - margin - w : at.x - w;
  if (y + h > H - margin) y = Math.max(margin, at.y - h);
  return { x: Math.max(margin, Math.min(x, W - margin - w)), y: Math.max(margin, Math.min(y, H - margin - h)) };
}
