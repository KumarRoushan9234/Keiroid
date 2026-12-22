// Draws the app icons from the KeiroLabs logo (src/ui/assets/logo.svg), so every size is sharp and centred:
//   npx electron scripts/make-icon.mjs
// build/icon.png (512, installers on macOS and Linux), build/icon.ico and src/ui/assets/icon.ico (Windows: taskbar, tray,
// Alt+Tab), src/ui/assets/icon.png (256). The logo's own canvas has wide, uneven margins; here it fills the square.
// build/icon.png is locked: put its new hash in scripts/check-brand.mjs.
import { BrowserWindow, app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The drawing itself is x 15.5 to 112.5, y 7 to 113: this square is centred on it with a hair of room. */
const VIEW = '9 5 110 110';
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** One icon image as a 32-bit bitmap (what every Windows version and NSIS read at small sizes). @param {number} size @param {Buffer} rgba */
function bitmap(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8);
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  // Rows go bottom up, blue first; the mask stays zero because alpha does the work.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = 40 + (y * size + x) * 4;
      out[to] = rgba[from + 2];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from];
      out[to + 3] = rgba[from + 3];
    }
  }
  return out;
}

/** @param {{ size: number, data: Buffer }[]} images */
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    head[at] = size % 256;
    head[at + 1] = size % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

/** @type {BrowserWindow} */
let win;
const svg = fs.readFileSync(path.join(root, 'src/ui/assets/logo.svg'), 'utf8').replace(/viewBox="[^"]*"/, `viewBox="${VIEW}" width="1024" height="1024"`);
/** @param {number} size @returns {Promise<{ png: Buffer, rgba: Buffer }>} */
async function draw(size) {
  const { png, rgba } = await win.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, 0, 0, ${size}, ${size});
    return { png: canvas.toDataURL('image/png').split(',')[1], rgba: Array.from(c.getImageData(0, 0, ${size}, ${size}).data) };
  })()`);
  return { png: Buffer.from(png, 'base64'), rgba: Buffer.from(rgba) };
}
/** @param {string} file @param {Buffer} data */
const save = (file, data) => fs.writeFileSync(path.join(root, file), data);
async function main() {
  win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  save('build/icon.png', (await draw(512)).png);
  save('src/ui/assets/icon.png', (await draw(256)).png);
  const images = [];
  for (const size of ICO_SIZES) {
    const { png, rgba } = await draw(size);
    images.push({ size, data: size === 256 ? png : bitmap(size, rgba) });
  }
  save('build/icon.ico', ico(images));
  save('src/ui/assets/icon.ico', ico(images));
}
// Not a top-level await: Electron is only ready once this file has finished loading.
app.whenReady().then(main).then(() => app.quit(), (error) => { console.error(error); app.exit(1); });
