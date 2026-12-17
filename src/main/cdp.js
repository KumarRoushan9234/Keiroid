// Agent input and screenshots through the DevTools protocol, which reaches tabs that are not on screen
// (Electron's sendInputEvent and capturePage only work for the tab you are looking at).

const SCREENSHOT_TIMEOUT_MS = 10_000;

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

/** A real left click at viewport coordinates (CSS pixels). @param {Electron.WebContents} wc @param {number} x @param {number} y */
export async function click(wc, x, y) {
  const zoom = wc.getZoomFactor();
  const at = { x: x * zoom, y: y * zoom };
  await send(wc, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  await frame();
  await send(wc, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1 });
  await send(wc, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1 });
}

/** @param {Electron.WebContents} wc @param {import('../shared/agent-rules.js').KeyPress} press */
export async function key(wc, press) {
  const base = { key: press.key, windowsVirtualKeyCode: press.keyCode, modifiers: press.modifiers };
  await send(wc, 'Input.dispatchKeyEvent', { type: press.text ? 'keyDown' : 'rawKeyDown', ...base, text: press.text || undefined });
  await send(wc, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/** @param {Electron.WebContents} wc @param {string} text */
export function insertText(wc, text) {
  return send(wc, 'Input.insertText', { text });
}

/** JPEG of the visible viewport, base64. @param {Electron.WebContents} wc */
export async function screenshot(wc) {
  const shot = send(wc, 'Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('The tab did not paint in time. Try again.')), SCREENSHOT_TIMEOUT_MS));
  const { data } = /** @type {{ data: string }} */ (await Promise.race([shot, timeout]));
  return data;
}
