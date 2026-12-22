// Records the real browser window for a video: pictures of the window chrome and of whichever page is showing,
// about 15 a second, plus where the cursor went and clicked and the captions. scripts/demo/make-landing.py edits
// the result. Nothing is staged: pages are loaded live and clicked through the debugging port.
import fs from 'node:fs';
import path from 'node:path';
import { wait } from './drive.mjs';

/** @param {Awaited<ReturnType<import('./drive.mjs').launch>>} app @param {string} out folder for the raw frames and timeline.json */
export function createRecorder(app, out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
  const { ui } = app;
  const frames = [], cursor = [], clicks = [], captions = [];
  const latest = { ui: /** @type {Buffer | null} */ (null), page: /** @type {Buffer | null} */ (null) };
  const watching = new Map();
  let t0 = 0, recording = false, here = { x: 0, y: 0 }, loop = Promise.resolve(), poll = Promise.resolve(), ignoreNew = false;
  const now = () => Date.now() - t0;
  const contentRect = () => ui.evaluate("(() => { const r = document.getElementById('content').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, iw: innerWidth, ih: innerHeight }; })()");

  /** A page that is showing sends pictures; one that is hidden sends none, so the newest picture is the visible tab. */
  async function watch(target) {
    if (watching.has(target.id)) return;
    watching.set(target.id, null);
    try {
      const session = await app.connect((t) => t.id === target.id, 5000);
      watching.set(target.id, session);
      session.on('Page.screencastFrame', (frame) => { latest.page = Buffer.from(frame.data, 'base64'); session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {}); });
      await session.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1600, maxHeight: 1200, everyNthFrame: 1 });
    } catch { watching.delete(target.id); }
  }
  async function pollTargets() {
    while (recording) {
      if (!ignoreNew) for (const t of await app.targets()) if (t.type === 'page' && !/\/src\/ui\/(index|overlay)\.html/.test(t.url) && !t.url.startsWith('devtools:')) await watch(t);
      await wait(400);
    }
  }
  async function capture() {
    ui.on('Page.screencastFrame', (frame) => { latest.ui = Buffer.from(frame.data, 'base64'); ui.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {}); });
    await ui.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1600, maxHeight: 1200, everyNthFrame: 1 });
    let n = 0;
    while (recording) {
      const started = Date.now();
      if (latest.ui && latest.page) {
        const name = String(n++).padStart(4, '0');
        fs.writeFileSync(path.join(out, 'frames', `${name}-ui.jpg`), latest.ui);
        fs.writeFileSync(path.join(out, 'frames', `${name}-page.jpg`), latest.page);
        frames.push({ t: now(), name, rect: await contentRect() });
      }
      await wait(Math.max(0, 66 - (Date.now() - started)));
    }
  }

  const api = {
    now, ui,
    contentRect,
    /** Starts recording; `rect` is the page area, and the cursor begins inside it. */
    async start() {
      recording = true; t0 = Date.now();
      loop = capture(); poll = pollTargets();
      const rect = await contentRect();
      here = { x: rect.x + rect.w * 0.6, y: rect.y + rect.h * 0.7 };
      cursor.push({ t: 0, ...here });
      for (let i = 0; i < 50 && !frames.length; i++) await wait(100);
      return rect;
    },
    /** From now on, new tabs (an agent's) are not filmed. */
    ignoreNewTabs() { ignoreNew = true; },
    /** The session of the page showing now: the newest one to have sent a picture. */
    async activePage() {
      const visible = await Promise.all([...watching.values()].filter(Boolean).map(async (s) => [s, await s.evaluate('document.visibilityState').catch(() => 'hidden')]));
      return visible.find(([, state]) => state === 'visible')?.[0] ?? null;
    },
    /** Moves the drawn cursor to a spot in the window (CSS pixels) over `ms`. */
    async glide(x, y, ms = 700) {
      cursor.push({ t: now(), x: here.x, y: here.y });
      await wait(ms);
      here = { x, y };
      cursor.push({ t: now(), x, y });
    },
    caption(text, ms) { captions.push({ t0: now(), t1: now() + ms, text }); },
    ripple() { clicks.push(now()); },
    /** Glides to an element of the browser's own chrome and clicks it. */
    async clickUi(selector, ms = 800) {
      const c = await ui.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!c) return false;
      await api.glide(c.x, c.y, ms);
      clicks.push(now());
      await ui.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
      await wait(350);
      return true;
    },
    /** Same, for the button or link in the chrome with this text. */
    async clickUiText(text, ms = 800) {
      const mark = `data-demo-${Date.now()}`;
      const found = await ui.evaluate(`(() => { const e = [...document.querySelectorAll('button, a')].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && b.offsetParent); if (!e) return false; e.setAttribute(${JSON.stringify(mark)}, ''); return true; })()`);
      return found && api.clickUi(`[${mark}]`, ms);
    },
    /** Glides to an element of the showing page and clicks it with real mouse events. */
    async clickPage(selector, tries = 40) {
      const rect = await contentRect();
      for (let i = 0; i < tries; i++) {
        const page = await api.activePage();
        const r = page && await page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }; })()`).catch(() => null);
        if (r && r.w > 0) {
          await api.glide(rect.x + r.x, rect.y + r.y, 800);
          clicks.push(now());
          for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
          await wait(350);
          return true;
        }
        await wait(250);
      }
      console.log('missing', selector);
      return false;
    },
    /** Types like a person, one letter at a time, into the focused field of `target`. */
    async type(target, text, gap = 85, refocus = '') {
      for (const ch of text) {
        if (refocus) await ui.evaluate(refocus);
        await target.send('Input.insertText', { text: ch });
        await wait(gap + Math.random() * 40);
      }
    },
    async enter(target) {
      await target.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await target.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    },
    /** Types an address into the real address bar and presses Enter. */
    async go(address) {
      await api.clickUi('#address', 900);
      await wait(900);
      const focus = "document.getElementById('address').focus()";
      await ui.evaluate(focus);
      await api.type(ui, address, 80, focus);
      // Someone using the window while it films changes what was typed: that take is no good.
      const typed = await ui.evaluate("document.getElementById('address').value");
      if (typed !== address) throw new Error(`the address bar says "${typed}", not "${address}": film again without touching the window`);
      await wait(300);
      await api.enter(ui);
    },
    async scroll(distance, steps = 60) {
      const rect = await contentRect();
      const page = await api.activePage();
      if (!page) return;
      const at = { x: rect.w / 2, y: rect.h / 2 };
      await api.glide(rect.x + at.x, rect.y + at.y, 500);
      for (let i = 0; i < steps; i++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: distance / steps }); await wait(30); }
    },
    async finish() {
      recording = false;
      await Promise.allSettled([loop, poll]);
      const total = now();
      fs.writeFileSync(path.join(out, 'timeline.json'), JSON.stringify({ total, frames, cursor, clicks, captions }, null, 1));
      console.log(`saved ${frames.length} frames over ${(total / 1000).toFixed(1)} s in ${out}`);
    },
  };
  return api;
}
