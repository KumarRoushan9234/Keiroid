// Draws the installer's pictures (build/*.bmp) from the logo. Run it when the logo or theme colours change:
//
//   npx electron scripts/installer-art.mjs
//
// Uses Electron to render, since it already has a browser engine; no extra dependency.
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '../src/shared/themes.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const logo = fs.readFileSync(path.join(root, 'src/ui/assets/logo.svg'), 'utf8');
const logoUrl = `data:image/svg+xml;base64,${Buffer.from(logo).toString('base64')}`;

/** The three pictures NSIS shows: file name, size, and the page that draws it. */
const PICTURES = [
  { file: 'installerSidebar.bmp', width: 164, height: 314, theme: THEMES.dark, layout: 'side' },
  { file: 'uninstallerSidebar.bmp', width: 164, height: 314, theme: THEMES.dark, layout: 'side' },
  { file: 'installerHeader.bmp', width: 150, height: 57, theme: THEMES.light, layout: 'head' },
];

/** @param {typeof PICTURES[number]} p */
function page(p) {
  const { bg, fg, muted } = p.theme;
  const side = p.layout === 'side';
  return `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:${p.width}px;height:${p.height}px;background:${bg};color:${fg};font:600 15px "Segoe UI",system-ui,sans-serif;overflow:hidden}
.box{display:flex;${side ? 'flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100%' : 'align-items:center;justify-content:flex-end;gap:8px;height:100%;padding-right:12px;box-sizing:border-box'}}
img{width:${side ? 84 : 32}px;height:${side ? 84 : 32}px}
small{display:block;font-weight:400;font-size:11px;color:${muted};margin-top:2px}
.t{${side ? 'text-align:center' : ''}}
</style><div class="box"><img src="${logoUrl}"><div class="t">Keiroid<small>by KeiroLabs</small></div></div>`;
}

/** 24-bit BMP (what NSIS reads) from Electron's top-down BGRA bitmap. @param {Buffer} bgra @param {number} w @param {number} h */
function toBmp(bgra, w, h) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * h);
  out.write('BM', 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(w, 18);
  out.writeInt32LE(h, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const src = (y * w + x) * 4;
      const dst = 54 + (h - 1 - y) * row + x * 3;
      out[dst] = bgra[src];
      out[dst + 1] = bgra[src + 1];
      out[dst + 2] = bgra[src + 2];
    }
  }
  return out;
}

/** Draws every picture, then quits. Not a top-level await: Electron starts its ES module main before it is ready. */
async function draw() {
  const win = new BrowserWindow({ show: false, width: 164, height: 314, useContentSize: true, frame: false });
  for (const p of PICTURES) {
    win.setContentSize(p.width, p.height);
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(p))}`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: p.width, height: p.height });
    const { width, height } = image.getSize();
    if (width !== p.width || height !== p.height) throw new Error(`${p.file} came out ${width}x${height}, not ${p.width}x${p.height}`);
    fs.writeFileSync(path.join(root, 'build', p.file), toBmp(image.toBitmap(), width, height));
    console.log(`build/${p.file} ${width}x${height}`);
  }
  win.destroy();
}

// One pixel per CSS pixel and no GPU: the pictures must come out at exactly the size NSIS expects.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();
app.whenReady().then(draw).catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => app.quit());
