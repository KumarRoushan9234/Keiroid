// Fingerprinting shield. Registered by shields.js only while it is on; when main says it is on for this site,
// adds tiny per-site noise to canvas and audio reads. (No fake hardware values: workers report the real ones, and the
// mismatch makes the browser stand out and fail human checks.) The seed is stable for a site
// during a browser run, so pages behave consistently, but differs between sites and runs, so they can't be linked.
const { ipcRenderer, webFrame } = require('electron');

/** Runs in the page's own world. @param {number} seed */
function farble(seed) {
  /** mulberry32: a small seeded generator. @param {number} start */
  const generator = (start) => {
    let state = start >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const random = generator(seed);
  // Same seed for every read, so the same drawing always gives the same (noisy) result on this site.
  const noisePixels = (/** @type {ImageData} */ image) => {
    const random = generator(seed);
    const d = image.data;
    const step = Math.max(4, Math.floor(d.length / 4 / 256) * 4);
    for (let i = Math.floor(random() * step); i < d.length; i += step) d[i] ^= 1;
    return image;
  };
  const getImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function (...args) {
    return noisePixels(getImageData.apply(this, args));
  };
  const copyWithNoise = (/** @type {HTMLCanvasElement} */ canvas) => {
    if (!canvas.width || !canvas.height) return canvas;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext('2d');
    if (!ctx) return canvas;
    ctx.drawImage(canvas, 0, 0);
    ctx.putImageData(noisePixels(getImageData.call(ctx, 0, 0, copy.width, copy.height)), 0, 0);
    return copy;
  };
  const toDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...args) {
    return toDataURL.apply(copyWithNoise(this), args);
  };
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (...args) {
    return toBlob.apply(copyWithNoise(this), args);
  };
  const noisy = new WeakSet();
  const getChannelData = AudioBuffer.prototype.getChannelData;
  AudioBuffer.prototype.getChannelData = function (...args) {
    const data = getChannelData.apply(this, args);
    if (!noisy.has(data)) {
      for (let i = 0; i < data.length; i += 100) data[i] += (random() - 0.5) * 1e-7;
      noisy.add(data);
    }
    return data;
  };
  const freq = AnalyserNode.prototype.getFloatFrequencyData;
  AnalyserNode.prototype.getFloatFrequencyData = function (array) {
    freq.call(this, array);
    for (let i = 0; i < array.length; i += 10) array[i] += (random() - 0.5) * 1e-4;
  };
}


try {
  const seed = ipcRenderer.sendSync('keiroid:fp-seed', location.href);
  if (typeof seed === 'number' && seed > 0) void webFrame.executeJavaScript(`(${farble})(${seed});`);
} catch {
  // Never break a page over this.
}
