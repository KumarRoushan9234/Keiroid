// Updates from GitHub Releases, for installed builds only. New versions download in the background and install when
// the browser closes (or right away from the Update button). A failed check is tried again sooner, and an update that
// didn't go in is noticed on the next start (`pending` in update.json) and said, instead of failing in silence.
// The default import: unit tests load this file without Electron, where the named ones don't exist.
import electron from 'electron';
import updaterPackage from 'electron-updater';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { nextCheckIn, updateOutcome } from '../shared/update-rules.js';

/** Let the window open first. */
const FIRST_CHECK_MS = 15_000;
/** A download with no progress for this long is given up, so the next check can start over. */
const STALLED_MS = 5 * 60_000;

/**
 * What of electron-updater is used here (tests pass a stand-in).
 * @typedef {EventEmitter & { autoDownload: boolean, autoInstallOnAppQuit: boolean, logger: unknown,
 *   checkForUpdates: () => Promise<any>, quitAndInstall: (silent?: boolean, runAfter?: boolean) => void }} AutoUpdater
 */

/** Whether this build can update itself: a tar.gz on Linux and an unpacked copy can't. */
const canUpdate = () => electron.app.isPackaged && (process.platform !== 'linux' || Boolean(process.env.APPIMAGE));

export class Updater extends EventEmitter {
  /** @param {{ dir?: string, version?: string, supported?: boolean, auto?: AutoUpdater }} [options] */
  constructor(options = {}) {
    super();
    this.file = path.join(options.dir ?? electron.app.getPath('userData'), 'update.json');
    this.version = options.version ?? electron.app.getVersion();
    this.supported = options.supported ?? canUpdate();
    /** @type {AutoUpdater | undefined} */
    this.given = options.auto;
    /** Version downloaded and waiting for a restart ('' when none). */
    this.ready = '';
    /** Version downloading now ('' when none), and how far, 0 to 100. */
    this.downloading = '';
    this.percent = 0;
    this.enabled = false;
    this.failures = 0;
    /** @type {NodeJS.Timeout | undefined} */
    this.timer = undefined;
    /** @type {NodeJS.Timeout | undefined} */
    this.stall = undefined;
    /** The check under way, shared by everyone who asks. @type {Promise<any> | null} */
    this.running = null;
    this.wired = false;
  }

  /** electron-updater, set up on first use. @returns {AutoUpdater} */
  auto() {
    const auto = this.given ?? /** @type {AutoUpdater} */ (/** @type {unknown} */ (updaterPackage.autoUpdater));
    if (this.wired) return auto;
    this.wired = true;
    auto.autoDownload = true;
    auto.autoInstallOnAppQuit = true;
    auto.logger = null;
    auto.on('update-available', (info) => this.progress(info.version, 0));
    auto.on('download-progress', (p) => this.progress(this.downloading, p.percent));
    auto.on('update-downloaded', (info) => {
      this.idle();
      this.ready = info.version;
      this.failures = 0;
      // Written now, not at quit: a crash or a shutdown installs nothing, and the next start should know.
      this.save({ version: info.version });
      this.emit('change');
      this.emit('ready', info.version);
    });
    auto.on('error', (error) => {
      this.idle();
      console.error('Update failed:', String(error?.message ?? error).split('\n')[0]);
      this.emit('change');
    });
    return auto;
  }

  /** @param {string} version @param {number} percent */
  progress(version, percent) {
    this.downloading = version;
    this.percent = Math.round(percent);
    clearTimeout(this.stall);
    this.stall = setTimeout(() => { this.idle(); this.schedule(nextCheckIn(++this.failures)); this.emit('change'); }, STALLED_MS);
    this.stall.unref?.();
    this.emit('change');
  }

  idle() {
    clearTimeout(this.stall);
    this.downloading = '';
    this.percent = 0;
  }

  /** @param {boolean} enabled */
  setEnabled(enabled) {
    this.enabled = enabled && this.supported;
    clearTimeout(this.timer);
    if (!this.enabled) return;
    this.schedule(FIRST_CHECK_MS);
    // A laptop asleep past its next check looks again as it wakes.
    if (!this.given && !this.watching) {
      this.watching = true;
      electron.powerMonitor.on('resume', () => this.enabled && this.schedule(FIRST_CHECK_MS));
    }
  }

  /** @param {number} ms */
  schedule(ms) {
    clearTimeout(this.timer);
    if (!this.enabled) return;
    this.timer = setTimeout(() => void this.look().catch(() => {}), ms);
    this.timer.unref?.();
  }

  /** One check at a time; the next one is planned from how this one went. */
  look() {
    // Something already downloaded or downloading: nothing to ask GitHub about.
    if (this.ready || this.downloading) { this.schedule(nextCheckIn(0)); return Promise.resolve(null); }
    this.running ??= this.auto().checkForUpdates()
      .then((result) => {
        this.failures = 0;
        // The download reports through its events; its promise would otherwise reject with nobody listening.
        result?.downloadPromise?.catch(() => this.schedule(nextCheckIn(++this.failures)));
        return result;
      }, (error) => { this.failures++; throw error; })
      .finally(() => { this.running = null; this.schedule(nextCheckIn(this.failures)); });
    return this.running;
  }

  /**
   * Look for a newer version now, and download it if there is one (also when automatic updates are off).
   * @returns {Promise<string>} what to tell the user
   */
  async check() {
    if (!this.supported) return electron.app.isPackaged ? 'This copy can’t update itself. Download the new version from the site' : 'Updates work in the installed app';
    if (this.ready) return `Version ${this.ready} is ready. Restart to install it`;
    if (this.downloading) return `Downloading version ${this.downloading} (${this.percent}%)`;
    try {
      const version = (await this.look())?.updateInfo?.version;
      if (this.ready) return `Version ${this.ready} is ready. Restart to install it`;
      return this.downloading ? `Downloading version ${version ?? this.downloading}` : 'You have the latest version';
    } catch {
      return 'Could not reach GitHub. Trying again later';
    }
  }

  /** Close, install without questions, and open again. @returns {boolean} whether it started */
  install() {
    if (!this.ready) return false;
    this.auto().quitAndInstall(true, true);
    return true;
  }

  /** On start: did the update waiting last time go in? Says it once. @returns {{ outcome: 'none' | 'installed' | 'failed', version: string }} */
  lastOutcome() {
    /** @type {{ version?: unknown } | null} */
    let pending = null;
    try { pending = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none waiting */ }
    const outcome = updateOutcome(pending, this.version);
    if (pending) fs.rmSync(this.file, { force: true });
    return { outcome, version: outcome === 'none' ? '' : String(pending?.version) };
  }

  /** @param {{ version: string }} pending */
  save(pending) {
    try { fs.writeFileSync(this.file, JSON.stringify(pending)); } catch (error) { console.error('Could not save update state:', error); }
  }
}
