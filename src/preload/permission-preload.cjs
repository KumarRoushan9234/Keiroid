// Pages look up a permission before asking for it. Chromium's answer inside Electron is only yes or no, so a site nobody has
// decided on yet looks refused, and many sites then never ask. This says "not decided yet" where that is the truth.
// It also tells Keiroid when a page stops using them. Registered for your own and private tabs only (main.js); runs in the page, not in pages embedded in it.
const { contextBridge, ipcRenderer } = require('electron');

/** Runs in the page's own world. @param {(name: string) => 'granted' | 'denied' | 'prompt'} stateOf */
function honest(stateOf) {
  const OURS = ['camera', 'microphone', 'geolocation', 'notifications'];
  if (window.Permissions) {
    const query = Permissions.prototype.query;
    Permissions.prototype.query = async function (/** @type {any} */ wanted) {
      const status = await query.call(this, wanted);
      const name = String(wanted?.name);
      if (OURS.includes(name)) Object.defineProperty(status, 'state', { get: () => stateOf(name), configurable: true });
      return status;
    };
  }
  if (window.Notification) {
    Object.defineProperty(Notification, 'permission', { get: () => { const state = stateOf('notifications'); return state === 'prompt' ? 'default' : state; }, configurable: true });
  }
}

/**
 * Says what the page is using right now, for the lights in the toolbar. Runs in the page's own world: main lights a camera or
 * microphone itself when it lets the page have one, and this only says when the page let go of it again.
 * The built-ins it relies on are taken before the page's own scripts run, so replacing them later doesn't put a light out.
 * @param {(kinds: string[]) => void} report
 */
function tellUse(report) {
  const CHECK_MS = 1000;
  const LOCATION_SHOWN_MS = 4000;
  const { call } = Function.prototype;
  /** A method or getter as a plain function, taking its object first. @param {Function | undefined} fn @returns {(...args: any[]) => any} */
  const plain = (fn) => call.bind(/** @type {Function} */ (fn));
  const getter = (/** @type {object} */ proto, /** @type {string} */ name) => plain(Object.getOwnPropertyDescriptor(proto, name)?.get);
  const Ref = WeakRef;
  const deref = plain(WeakRef.prototype.deref);
  const every = window.setInterval.bind(window);
  /** Held weakly: a stream the page forgets must still be cleaned up, which turns its camera off. @type {Record<number, WeakRef<MediaStreamTrack>>} */
  let refs = Object.create(null);
  let count = 0;
  let locating = 0;
  let told = '';
  let timer = 0;
  /** @type {(track: MediaStreamTrack) => string} */
  let stateOf = () => 'ended';
  /** @type {(track: MediaStreamTrack) => string} */
  let kindOf = () => '';
  const add = (/** @type {MediaStreamTrack} */ track) => { refs[count++] = new Ref(track); };
  const holds = (/** @type {MediaStreamTrack} */ track) => {
    for (let i = 0; i < count; i++) if (deref(refs[i]) === track) return true;
    return false;
  };
  const tell = () => {
    /** @type {typeof refs} */
    const live = Object.create(null);
    let n = 0;
    let camera = false;
    let microphone = false;
    for (let i = 0; i < count; i++) {
      const track = deref(refs[i]);
      if (!track || stateOf(track) !== 'live') continue;
      live[n++] = refs[i];
      if (kindOf(track) === 'video') camera = true;
      else microphone = true;
    }
    refs = live;
    count = n;
    const now = `${camera}${microphone}${locating > 0}`;
    if (now !== told) report([camera ? 'camera' : '', microphone ? 'microphone' : '', locating > 0 ? 'location' : '']);
    told = now;
    // Nothing says when a page stops a track, so it is looked at while there is one.
    if (count && !timer) timer = every(tell, CHECK_MS);
    if (!count && timer) { clearInterval(timer); timer = 0; }
  };
  if (window.MediaDevices) {
    stateOf = getter(MediaStreamTrack.prototype, 'readyState');
    kindOf = getter(MediaStreamTrack.prototype, 'kind');
    const tracksOf = plain(MediaStream.prototype.getTracks);
    const addAll = (/** @type {MediaStream} */ stream) => { const all = tracksOf(stream); for (let i = 0; i < all.length; i++) add(all[i]); };
    /** The page's request is answered: from here on what it says counts, also when that is "nothing". */
    const answered = () => { told = ''; tell(); };
    const get = plain(MediaDevices.prototype.getUserMedia);
    MediaDevices.prototype.getUserMedia = async function (constraints) {
      try {
        const stream = await get(this, constraints);
        addAll(stream);
        return stream;
      } finally {
        answered();
      }
    };
    // The old form, still there.
    const old = /** @type {any} */ (Navigator.prototype).getUserMedia;
    if (old) {
      /** @type {any} */ (Navigator.prototype).getUserMedia = function (/** @type {any} */ constraints, /** @type {any} */ ok, /** @type {any} */ failed) {
        old.call(this, constraints, (/** @type {MediaStream} */ stream) => { addAll(stream); answered(); ok(stream); }, (/** @type {any} */ error) => { answered(); failed(error); });
      };
    }
    // A copy keeps the camera on after the first is stopped.
    const cloneTrack = plain(MediaStreamTrack.prototype.clone);
    MediaStreamTrack.prototype.clone = function () {
      const copy = cloneTrack(this);
      if (holds(this)) add(copy);
      return copy;
    };
    const cloneStream = plain(MediaStream.prototype.clone);
    MediaStream.prototype.clone = function () {
      const copy = cloneStream(this);
      const all = tracksOf(this);
      for (let i = 0; i < all.length; i++) if (holds(all[i])) { addAll(copy); break; }
      return copy;
    };
  }
  if (window.Geolocation) {
    const { getCurrentPosition, watchPosition, clearWatch } = Geolocation.prototype;
    const start = () => { locating++; tell(); };
    const end = () => { setTimeout(() => { locating--; tell(); }, LOCATION_SHOWN_MS); };
    Geolocation.prototype.getCurrentPosition = function (ok, failed, options) {
      getCurrentPosition.call(this, (at) => { end(); ok(at); }, (error) => { end(); failed?.(error); }, options);
      start();
    };
    /** @type {Set<number>} */
    const watches = new Set();
    Geolocation.prototype.watchPosition = function (ok, failed, options) {
      const id = watchPosition.call(this, ok, failed, options);
      watches.add(id);
      start();
      return id;
    };
    Geolocation.prototype.clearWatch = function (id) {
      clearWatch.call(this, id);
      if (watches.delete(id)) end();
    };
  }
}

if (/^https?:$/.test(location.protocol)) {
  contextBridge.executeInMainWorld({ func: tellUse, args: [(/** @type {string[]} */ kinds) => ipcRenderer.send('keiroid:using', kinds)] });
  contextBridge.executeInMainWorld({ func: honest, args: [(/** @type {string} */ name) => ipcRenderer.sendSync('keiroid:permission', String(name))] });
}
