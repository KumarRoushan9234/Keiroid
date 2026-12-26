// Agent input and screenshots through the DevTools protocol, which reaches tabs that are not on screen
// (Electron's sendInputEvent and capturePage only work for the tab you are looking at).
import { pageCall } from './reader.js';
import { nativeImage } from 'electron';
import { withCover } from './secrets.js';
import { Inflight } from '../shared/readiness.js';
import { SHOT, shotPlan } from '../shared/screenshot.js';

const SCREENSHOT_TIMEOUT_MS = 10_000;
const SCROLLBAR_MOST = 20;

/** Requests in flight per tab, fed by the Network domain, so readiness can wait for the network to go quiet. @type {WeakMap<Electron.WebContents, Inflight>} */
const traffic = new WeakMap();
/** Tabs whose debugger listener is installed. @type {WeakSet<Electron.WebContents>} */
const listening = new WeakSet();
/** @param {Electron.WebContents} wc */
function trafficOf(wc) {
  let t = traffic.get(wc);
  if (!t) {
    t = new Inflight();
    traffic.set(wc, t);
  }
  return t;
}

/** @param {Electron.WebContents} wc */
function watchTraffic(wc) {
  if (listening.has(wc)) return;
  listening.add(wc);
  wc.debugger.on('message', (_e, method, params) => {
    if (method.startsWith('Network.')) trafficOf(wc).event(method, params);
  });
  // The old page's requests never report an end once it is gone.
  wc.on('did-navigate', () => trafficOf(wc).reset());
  wc.on('render-process-gone', () => trafficOf(wc).reset());
  // Closing a page (by Keiroid or by itself, as sign-in popups do) while a screenshot is being taken crashes the whole
  // browser, so whatever is in progress ends first. (Electron sends 'close' but leaves it out of its types.)
  /** @type {NodeJS.EventEmitter} */ (wc).on('close', () => { if (wc.debugger.isAttached()) wc.debugger.detach(); });
}

/** @param {Electron.WebContents} wc @param {string} method @param {Record<string, unknown>} [params] */
export async function send(wc, method, params = {}) {
  if (!wc.debugger.isAttached()) {
    wc.debugger.attach('1.3');
    watchTraffic(wc);
    // A background tab is not focused; without this its first click is dropped and focus styles never apply.
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  }
  return wc.debugger.sendCommand(method, params);
}

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wait until no request is in flight for idleMs, or give up after capMs.
 * @param {Electron.WebContents} wc @param {number} [idleMs] @param {number} [capMs]
 * @returns {Promise<boolean>} Whether the network went quiet.
 */
export async function networkIdle(wc, idleMs = 250, capMs = 2500) {
  const t = trafficOf(wc);
  await send(wc, 'Network.enable').catch(() => {});
  const until = Date.now() + capMs;
  while (Date.now() < until) {
    if (t.idle(Date.now(), idleMs)) return true;
    await sleep(50);
  }
  return t.idle(Date.now(), idleMs);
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
/** Tabs whose page events are on right now. @type {WeakSet<Electron.WebContents>} */
const watchingPage = new WeakSet();
/** Who wants to know the moment a tab's dialog opens. @type {WeakMap<Electron.WebContents, Set<() => void>>} */
const dialogWaiters = new WeakMap();

/**
 * Track alert/confirm/prompt dialogs in a tab. A page waiting on one can't run scripts, so agents answer it first.
 * @param {Electron.WebContents} wc
 */
export async function watchDialogs(wc) {
  if (!dialogs.has(wc)) {
    dialogs.set(wc, null);
    // A dialog goes with its page, and the protocol forgets what it was watching when it lets go (a tab put to sleep).
    const gone = () => { dialogs.set(wc, null); };
    wc.on('did-navigate', gone);
    wc.on('render-process-gone', gone);
    wc.debugger.on('detach', () => { gone(); watchingPage.delete(wc); });
    wc.debugger.on('message', (_e, method, params) => {
      if (method === 'Page.javascriptDialogOpening') {
        dialogs.set(wc, { type: params.type, message: String(params.message ?? '').slice(0, 2000), defaultPrompt: String(params.defaultPrompt ?? '') });
        for (const tell of dialogWaiters.get(wc) ?? []) tell();
      }
      else if (method === 'Page.javascriptDialogClosed') dialogs.set(wc, null);
    });
  }
  if (watchingPage.has(wc)) return;
  await send(wc, 'Page.enable');
  watchingPage.add(wc);
}

/** Call `tell` each time a dialog opens in a tab. Returns how to stop. @param {Electron.WebContents} wc @param {() => void} tell */
export function onDialog(wc, tell) {
  const waiters = dialogWaiters.get(wc) ?? new Set();
  dialogWaiters.set(wc, waiters.add(tell));
  return () => { waiters.delete(tell); };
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

/**
 * JPEG of the visible viewport, base64, in CSS pixels: width is the page's CSS width (shrunk to fit maxWidth, and
 * further by scale), never divided by the display's DPR. Full captures the whole page, up to maxFullHeight.
 * @typedef {{ data: string, outWidth: number, outHeight: number, width: number, height: number }} Shot
 * @param {Electron.WebContents} wc
 * @param {{ scale?: number, full?: boolean, maxWidth?: number, maxFullHeight?: number, quality?: number }} [options]
 * @returns {Promise<Shot>}
 */
export function screenshot(wc, options = {}) {
  return pictureOf(wc, () => capture(wc, options));
}

/** Before it is made smaller, a picture is kept close to what the page shows. */
const RAW_QUALITY = 90;
/** The last picture Chromium was asked for in each tab. @type {WeakMap<Electron.WebContents, Promise<unknown>>} */
const unfinished = new WeakMap();

/** The last picture asked for in each tab. @type {WeakMap<Electron.WebContents, Promise<unknown>>} */
const pictures = new WeakMap();

/**
 * Take a picture of a tab (screenshot, PDF) with its secret fields blank, after any other picture of it. Two at once spoil
 * each other: Chromium puts the page back to its old size when one ends, and the fields are shown again.
 * @template T @param {Electron.WebContents} wc @param {() => Promise<T>} take @returns {Promise<T>}
 */
export function pictureOf(wc, take) {
  const mine = (pictures.get(wc) ?? Promise.resolve()).then(() => withCover(wc, take));
  pictures.set(wc, mine.catch(() => {}));
  return mine;
}

/** @param {Electron.WebContents} wc @param {{ scale?: number, full?: boolean, maxWidth?: number, maxFullHeight?: number, quality?: number, wanted?: number }} [options]  wanted: the width asked for. @returns {Promise<Shot>} */
async function capture(wc, { scale = 1, full = false, maxWidth = SHOT.maxWidth, maxFullHeight = SHOT.maxFullHeight, quality = SHOT.quality, wanted = 0 } = {}) {
  const attempt = async () => {
    await unfinished.get(wc);
    const { cssVisualViewport: view, cssContentSize: content } = /** @type {any} */ (await send(wc, 'Page.getLayoutMetrics'));
    // Chromium multiplies the clip scale by the device pixel ratio; the plan divides it out so output stays CSS pixels.
    const sizes = /** @type {any} */ (await send(wc, 'Runtime.evaluate', { expression: '[devicePixelRatio, innerWidth, innerHeight]', returnByValue: true })).result?.value ?? [];
    const [dpr, innerWidth, innerHeight] = sizes.map((/** @type {unknown} */ n) => Number(n) || 0);
    // The page's scrollbar is part of the width asked for, but not of clientWidth.
    const width = wanted - view.clientWidth > 0 && wanted - view.clientWidth <= SCROLLBAR_MOST ? wanted : view.clientWidth;
    const plan = shotPlan({ width, height: view.clientHeight, contentHeight: content.height, full, scale, dpr, maxWidth, maxFullHeight });
    // Asked for a part or a size, Chromium shrinks the page itself while it takes the picture, and someone looking at the tab
    // sees that. So the page is taken as it stands and sized here; only a full-page picture needs the other way.
    const shot = send(wc, 'Page.captureScreenshot', full
      ? { format: 'jpeg', quality, captureBeyondViewport: true, clip: { x: 0, y: 0, width: plan.width, height: plan.height, scale: plan.scale } }
      : { format: 'jpeg', quality: RAW_QUALITY });
    // One that comes late must end before the next starts: two at once leave the page small for good.
    unfinished.set(wc, Promise.race([shot.catch(() => {}), new Promise((resolve) => setTimeout(resolve, SCREENSHOT_TIMEOUT_MS))]));
    // The capture waits for the next frame; a minimized window or a tab just drawn again only makes one when asked.
    setTimeout(() => { if (!wc.isDestroyed()) wc.invalidate(); }, 50);
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('The tab did not paint in time. Try again.')), SCREENSHOT_TIMEOUT_MS));
    const { data } = /** @type {{ data: string }} */ (await Promise.race([shot, timeout]));
    const size = { outWidth: plan.outWidth, outHeight: plan.outHeight, width: plan.width, height: plan.height };
    if (full) return { data, ...size };
    const taken = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    const raw = taken.getSize();
    // The page's scrollbars are in the picture but not in its CSS size.
    const part = { x: 0, y: 0, width: Math.min(raw.width, Math.round(raw.width * plan.width / Math.max(innerWidth, plan.width))), height: Math.min(raw.height, Math.round(raw.height * plan.height / Math.max(innerHeight, plan.height))) };
    return { data: taken.crop(part).resize({ width: plan.outWidth, height: plan.outHeight, quality: 'good' }).toJPEG(quality).toString('base64'), ...size };
  };
  return attempt().catch(attempt);
}

/**
 * Capture at a temporary CSS viewport (exact width/height, mobile and DPR if given), then put the tab back as it was.
 * Used for responsive checks (375 phone, 768 tablet): the layout viewport really is that size while the shot is taken.
 * @param {Electron.WebContents} wc
 * @param {{ viewport: { width: number, height: number, dpr: number, mobile: boolean, ua?: string } | null, scale?: number, full?: boolean }} options
 * @returns {Promise<Shot & { viewport: { width: number, height: number, dpr: number, mobile: boolean } | null }>}
 */
export async function screenshotAt(wc, { viewport, scale = 1, full = false }) {
  if (!viewport) return { ...(await screenshot(wc, { scale, full })), viewport: null };
  return pictureOf(wc, () => captureAt(wc, viewport, { scale, full }));
}

/** @param {Electron.WebContents} wc @param {{ width: number, height: number, dpr: number, mobile: boolean, ua?: string }} viewport @param {{ scale: number, full: boolean }} options */
async function captureAt(wc, viewport, { scale, full }) {
  await send(wc, 'Emulation.setDeviceMetricsOverride', {
    width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: viewport.mobile,
    screenWidth: viewport.width, screenHeight: viewport.height,
    screenOrientation: { type: viewport.width > viewport.height ? 'landscapePrimary' : 'portraitPrimary', angle: viewport.width > viewport.height ? 90 : 0 },
  });
  if (viewport.mobile) await send(wc, 'Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }).catch(() => {});
  if (viewport.ua) await send(wc, 'Emulation.setUserAgentOverride', { userAgent: viewport.ua }).catch(() => {});
  try {
    // Two frames so the new layout is painted before the capture.
    await send(wc, 'Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))', awaitPromise: true, returnByValue: true }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 80));
    const shot = await capture(wc, { scale, full, wanted: viewport.width });
    return { ...shot, viewport: { width: viewport.width, height: viewport.height, dpr: viewport.dpr, mobile: viewport.mobile } };
  } finally {
    await send(wc, 'Emulation.clearDeviceMetricsOverride').catch(() => {});
    if (viewport.mobile) await send(wc, 'Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
    if (viewport.ua) await send(wc, 'Emulation.setUserAgentOverride', { userAgent: wc.session.getUserAgent() }).catch(() => {});
  }
}

/** Stop a page's timers and drawing, or let it go on. Pages an agent uses are told they are in front, and those never stop. @param {Electron.WebContents} wc @param {boolean} still */
export async function standStill(wc, still) {
  await send(wc, 'Emulation.setFocusEmulationEnabled', { enabled: !still });
  await send(wc, 'Page.setWebLifecycleState', { state: still ? 'frozen' : 'active' });
}
