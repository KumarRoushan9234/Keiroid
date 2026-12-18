// Agent input and screenshots through the DevTools protocol, which reaches tabs that are not on screen
// (Electron's sendInputEvent and capturePage only work for the tab you are looking at).
import { pageCall } from './reader.js';

const SCREENSHOT_TIMEOUT_MS = 10_000;
const SHOT_MAX_WIDTH = 1280;
const SHOT_MAX_FULL_HEIGHT = 8000;
const SHOT_QUALITY = 60;

/** @param {Electron.WebContents} wc @param {string} method @param {Record<string, unknown>} [params] */
export async function send(wc, method, params = {}) {
  if (!wc.debugger.isAttached()) {
    wc.debugger.attach('1.3');
    // A background tab is not focused; without this its first click is dropped and focus styles never apply.
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  }
  return wc.debugger.sendCommand(method, params);
}

const frame = () => new Promise((resolve) => setTimeout(resolve, 50));

/**
 * Send an input event that may open an alert/confirm/prompt. Chromium answers such an event only once the dialog
 * closes, so this returns as soon as one opens instead (watchDialogs then reports it to the agent).
 * @param {Electron.WebContents} wc @param {string} method @param {Record<string, unknown>} params
 */
async function input(wc, method, params) {
  /** @type {(value?: unknown) => void} */
  let opened = () => {};
  const dialog = new Promise((resolve) => { opened = resolve; });
  const listen = (/** @type {unknown} */ _e, /** @type {string} */ name) => { if (name === 'Page.javascriptDialogOpening') opened(); };
  wc.debugger.on('message', listen);
  try {
    await Promise.race([send(wc, method, params), dialog]);
  } finally {
    wc.debugger.off('message', listen);
  }
}

/** A real left click at viewport coordinates (CSS pixels). @param {Electron.WebContents} wc @param {number} x @param {number} y */
export async function click(wc, x, y) {
  const zoom = wc.getZoomFactor();
  const at = { x: x * zoom, y: y * zoom };
  await send(wc, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  await frame();
  await input(wc, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1 });
  await input(wc, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1 });
}

/** Move the mouse over a point, for menus and tooltips that open on hover. @param {Electron.WebContents} wc @param {number} x @param {number} y */
export async function hover(wc, x, y) {
  const zoom = wc.getZoomFactor();
  await send(wc, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: x * zoom, y: y * zoom });
  await frame();
}

const DRAG_STEPS = 12;

/**
 * Drag with the left button from one point to another. Works for pointer-based dragging (sliders, sortable lists) and,
 * through Chromium's drag interception, for HTML5 drag and drop.
 * @param {Electron.WebContents} wc @param {{ x: number, y: number }} from @param {{ x: number, y: number }} to
 */
export async function drag(wc, from, to) {
  const zoom = wc.getZoomFactor();
  const at = (/** @type {{ x: number, y: number }} */ p) => ({ x: p.x * zoom, y: p.y * zoom });
  /** @type {any} */
  let intercepted = null;
  const listen = (/** @type {unknown} */ _e, /** @type {string} */ method, /** @type {any} */ params) => { if (method === 'Input.dragIntercepted') intercepted = params.data; };
  await send(wc, 'Input.setInterceptDrags', { enabled: true });
  wc.debugger.on('message', listen);
  try {
    await send(wc, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(from) });
    await send(wc, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...at(from), button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= DRAG_STEPS; i++) {
      const p = { x: from.x + ((to.x - from.x) * i) / DRAG_STEPS, y: from.y + ((to.y - from.y) * i) / DRAG_STEPS };
      await send(wc, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(p), button: 'left', buttons: 1 });
      await frame();
      if (intercepted) break;
    }
    if (intercepted) {
      for (const type of ['dragEnter', 'dragOver', 'drop']) await input(wc, 'Input.dispatchDragEvent', { type, ...at(to), data: intercepted });
    }
    await input(wc, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...at(to), button: 'left', buttons: 0, clickCount: 1 });
    return intercepted ? 'html5' : 'pointer';
  } finally {
    wc.debugger.off('message', listen);
    await send(wc, 'Input.setInterceptDrags', { enabled: false }).catch(() => {});
  }
}

/**
 * The DevTools node for an agent ref, or 0. Refs live in Keiroid's own script world, so the element gets a one-use random
 * mark for the lookup, and a page that copied the mark onto other elements makes the lookup fail instead of misdirect it.
 * @param {Electron.WebContents} wc @param {string} ref
 */
export async function refNode(wc, ref) {
  const nonce = await pageCall(wc, 'mark', ref);
  if (!nonce) return 0;
  try {
    const { root } = /** @type {{ root: { nodeId: number } }} */ (await send(wc, 'DOM.getDocument', { depth: 0 }));
    const { nodeIds } = /** @type {{ nodeIds: number[] }} */ (await send(wc, 'DOM.querySelectorAll', { nodeId: root.nodeId, selector: `[data-keiroid-mark="${nonce}"]` }));
    return nodeIds.length === 1 ? nodeIds[0] : 0;
  } finally {
    await pageCall(wc, 'unmark').catch(() => {});
  }
}

/** Put files on a file input found by its agent ref. @param {Electron.WebContents} wc @param {string} ref @param {string[]} files */
export async function setFiles(wc, ref, files) {
  const nodeId = await refNode(wc, ref);
  if (!nodeId) throw new Error(`No control ${ref} on this page. Call read again.`);
  await send(wc, 'DOM.setFileInputFiles', { nodeId, files });
}

/** @typedef {{ type: string, message: string, defaultPrompt: string }} OpenDialog */
/** @type {WeakMap<Electron.WebContents, OpenDialog | null>} */
const dialogs = new WeakMap();

/**
 * Track alert/confirm/prompt dialogs in a tab. A page waiting on one can't run scripts, so agents answer it first.
 * @param {Electron.WebContents} wc
 */
export async function watchDialogs(wc) {
  if (dialogs.has(wc)) return;
  dialogs.set(wc, null);
  wc.debugger.on('message', (_e, method, params) => {
    if (method === 'Page.javascriptDialogOpening') dialogs.set(wc, { type: params.type, message: String(params.message ?? '').slice(0, 2000), defaultPrompt: String(params.defaultPrompt ?? '') });
    else if (method === 'Page.javascriptDialogClosed') dialogs.set(wc, null);
  });
  await send(wc, 'Page.enable');
}

/** @param {Electron.WebContents} wc */
export const openDialog = (wc) => dialogs.get(wc) ?? null;

/** @param {Electron.WebContents} wc @param {boolean} accept @param {string} [promptText] */
export async function answerDialog(wc, accept, promptText) {
  await send(wc, 'Page.handleJavaScriptDialog', { accept, ...(promptText === undefined ? {} : { promptText }) });
  dialogs.set(wc, null);
}

/** @param {Electron.WebContents} wc @param {import('../shared/agent-rules.js').KeyPress} press */
export async function key(wc, press) {
  const base = { key: press.key, windowsVirtualKeyCode: press.keyCode, modifiers: press.modifiers };
  await input(wc, 'Input.dispatchKeyEvent', { type: press.text ? 'keyDown' : 'rawKeyDown', ...base, text: press.text || undefined });
  await input(wc, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/** @param {Electron.WebContents} wc @param {string} text */
export function insertText(wc, text) {
  return send(wc, 'Input.insertText', { text });
}

/** JPEG of the visible viewport, base64. @param {Electron.WebContents} wc */
/** @param {Electron.WebContents} wc @param {{ scale?: number, full?: boolean }} [options]  scale 0.1 to 1 shrinks it further; full takes the whole page, up to 8000 px tall. */
export async function screenshot(wc, { scale = 1, full = false } = {}) {
  const attempt = async () => {
    // Sized in CSS pixels, never device pixels: a 2x screen would otherwise send four times the image for no more to read.
    const { cssVisualViewport: view, cssContentSize: content } = /** @type {any} */ (await send(wc, 'Page.getLayoutMetrics'));
    const width = view.clientWidth;
    const height = full ? Math.min(content.height, SHOT_MAX_FULL_HEIGHT) : view.clientHeight;
    const dpr = Number(/** @type {any} */ (await send(wc, 'Runtime.evaluate', { expression: 'devicePixelRatio', returnByValue: true })).result?.value) || 1;
    const fit = Math.min(1, SHOT_MAX_WIDTH / width) * Math.min(1, Math.max(0.1, scale));
    const shot = send(wc, 'Page.captureScreenshot', {
      format: 'jpeg', quality: SHOT_QUALITY, captureBeyondViewport: full,
      clip: { x: full ? 0 : view.pageX, y: full ? 0 : view.pageY, width, height, scale: fit / dpr },
    });
    // The capture waits for the next frame; a minimized window or a tab just drawn again only makes one when asked.
    setTimeout(() => { if (!wc.isDestroyed()) wc.invalidate(); }, 50);
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('The tab did not paint in time. Try again.')), SCREENSHOT_TIMEOUT_MS));
    return /** @type {Promise<{ data: string }>} */ (Promise.race([shot, timeout]));
  };
  const { data } = await attempt().catch(attempt);
  return data;
}
