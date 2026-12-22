// Records the landing video's raw material from the real browser: a screenshot of the window chrome and of the
// page many times a second, where the cursor went and clicked, and the captions. Nothing is faked: the page
// is Amazon.in, loaded live, with delivery set to Bengaluru the way a person would. No sign-in, no orders.
// scripts/demo/make-landing.py turns the result into docs/demo/landing.mp4.
//
//   node scripts/demo/record-landing.mjs [output folder]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, wait } from './drive.mjs';

const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'keiroid-landing'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'frames'), { recursive: true });

const app = await launch({ savedLists: true });
await app.shieldsReady();
const { ui } = app;
const frames = [], cursor = [], clicks = [], captions = [];
let t0 = 0, recording = false, here = { x: 0, y: 0 }, scene = '';
const now = () => Date.now() - t0;

/** Amazon's header shows the pincode we set. */
const DELIVERED = "/560001|Bengaluru/.test(document.querySelector('#nav-global-location-popover-link')?.innerText ?? '')";
const contentRect = () => ui.evaluate("(() => { const r = document.getElementById('content').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, iw: innerWidth, ih: innerHeight }; })()");

/**
 * The browser pushes a picture whenever the window or the page changes (screencast); every 66 ms the latest
 * pair is saved, so the video runs at about 15 frames a second whatever the page costs to draw.
 */
async function capture(page) {
  const latest = { ui: null, page: null };
  for (const [name, target] of [['ui', ui], ['page', page]]) {
    target.on('Page.screencastFrame', (frame) => { latest[name] = Buffer.from(frame.data, 'base64'); target.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {}); });
    await target.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1600, maxHeight: 1200, everyNthFrame: 1 });
  }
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
  for (const target of [ui, page]) target.send('Page.stopScreencast').catch(() => {});
}

/** Moves the drawn cursor to a spot in the window (CSS pixels) over `ms`. */
async function glide(x, y, ms = 700) {
  cursor.push({ t: now(), x: here.x, y: here.y });
  await wait(ms);
  here = { x, y };
  cursor.push({ t: now(), x, y });
}
const caption = (text, ms) => { captions.push({ t0: now(), t1: now() + ms, text }); };

/** Types like a person: one letter at a time. */
async function type(target, text, gap = 85) {
  for (const ch of text) { await target.send('Input.insertText', { text: ch }); await wait(gap + Math.random() * 40); }
}
const enter = (target) => target.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }).then(() => target.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }));

try {
  const page = await app.connect((t) => t.type === 'page' && !t.url.startsWith('file:'));
  await page.send('Page.enable');
  // Real signals for a shopper in Bengaluru: the browser says so, the page is asked in English (India).
  await page.send('Emulation.setGeolocationOverride', { latitude: 12.9716, longitude: 77.5946, accuracy: 50 });
  await page.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Kolkata' });
  await page.send('Emulation.setLocaleOverride', { locale: 'en-IN' });

  const rect = await contentRect();
  const pageCenter = (r) => ({ x: rect.x + r.x + r.width / 2, y: rect.y + r.y + r.height / 2 });
  const elementRect = (target, selector) => target.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  /** Waits until the page says yes, up to `ms`. The page may be reloading, which counts as no. */
  async function until(expression, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if (await page.evaluate(expression).catch(() => false)) return true;
    return false;
  }
  async function clickPage(selector, label, tries = 40) {
    for (let i = 0; i < tries; i++) {
      const r = await elementRect(page, selector);
      if (r && r.width > 0) {
        const c = pageCenter(r);
        await glide(c.x, c.y, 800);
        clicks.push(now());
        // Popovers move while they load: click where it is now, not where it was before the glide.
        const n = (await elementRect(page, selector)) ?? r;
        const at = { x: n.x + n.width / 2, y: n.y + n.height / 2 };
        for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
        await wait(350);
        return true;
      }
      await wait(250);
    }
    console.log('missing', label ?? selector);
    return false;
  }

  recording = true; t0 = Date.now();
  const loop = capture(page);

  // 1. The browser, as it opens.
  scene = 'home'; here = { x: rect.x + rect.w * 0.6, y: rect.y + rect.h * 0.7 }; cursor.push({ t: 0, ...here });
  caption('Keiroid: a browser you and your agent share', 2600);
  await wait(2200);

  // 2. Type an address.
  scene = 'open';
  const bar = await ui.evaluate("(() => { const r = document.getElementById('address').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await glide(bar.x, bar.y, 900);
  clicks.push(now());
  await ui.evaluate("document.getElementById('address').focus()");
  caption('Open any site', 1800);
  await wait(1500); // the new tab page grabs focus when it finishes loading
  await ui.evaluate("document.getElementById('address').focus()");
  for (const ch of 'amazon.in') { await ui.evaluate("document.getElementById('address').focus()"); await ui.send('Input.insertText', { text: ch }); await wait(95); }
  await wait(300);
  await enter(ui);
  await wait(4500);

  // 3. Delivery to Bengaluru, like a shopper would set it.
  scene = 'pincode';
  caption('Set delivery to Bengaluru', 3600);
  if (await clickPage('#nav-global-location-popover-link', 'deliver to')) {
    // The first click can land before Amazon's scripts are ready.
    const open = "document.querySelector('#GLUXZipUpdateInput')?.getBoundingClientRect().width > 0";
    for (let i = 0; i < 4 && !(await until(open, 2500)); i++) await clickPage('#nav-global-location-popover-link', 'deliver to');
    if (await clickPage('#GLUXZipUpdateInput', 'pin code box')) {
      await type(page, '560001');
      await wait(400);
      await clickPage('#GLUXZipUpdate input, #GLUXZipUpdate .a-button-input', 'apply');
      await wait(1500);
      // Amazon shows Done, or reloads the page by itself.
      if (!(await until(DELIVERED, 1500))) await clickPage('#GLUXConfirmClose, .a-popover-footer .a-button-input, button[name="glowDoneButton"]', 'done', 12).catch(() => {});
      await until(DELIVERED, 15_000);
      await wait(1500);
    }
  }
  const place = await page.evaluate("(document.querySelector('#nav-global-location-popover-link') || {}).innerText || ''");
  console.log('delivery shows:', place);
  if (!/560001|Bengaluru/.test(place)) { console.log('Delivery was not set: film again.'); process.exitCode = 1; }

  // 4. Search.
  scene = 'search';
  caption('Search like normal', 2400);
  if (await clickPage('#twotabsearchtextbox', 'search box')) {
    await type(page, 'mechanical keyboard');
    await wait(300);
    await enter(page);
    await wait(4500);
  }

  // 5. Scroll the results.
  scene = 'scroll';
  const mid = pageCenter({ x: 0, y: 0, width: rect.w, height: rect.h });
  await glide(mid.x, mid.y, 600);
  caption('Prices and delivery for Bengaluru', 3600);
  for (let i = 0; i < 60; i++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid.x - rect.x, y: mid.y - rect.y, deltaX: 0, deltaY: 40 }); await wait(30); }
  await wait(1200);
  for (let i = 0; i < 60; i++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid.x - rect.x, y: mid.y - rect.y, deltaX: 0, deltaY: 40 }); await wait(30); }
  await wait(1500);
  caption('Your agent reads the same page as plain text', 3000);
  await wait(3200);

  recording = false;
  await loop;
  const total = now();
  fs.writeFileSync(path.join(out, 'timeline.json'), JSON.stringify({ total, frames, cursor, clicks, captions, scene }, null, 1));
  console.log(`saved ${frames.length} frames over ${(total / 1000).toFixed(1)} s in ${out}`);
} catch (error) {
  recording = false;
  console.error('failed:', error.message);
  process.exitCode = 1;
} finally {
  await app.stop();
}
