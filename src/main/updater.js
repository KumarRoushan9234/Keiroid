// Updates from GitHub Releases, for installed builds only. New versions download in the background
// and install when the browser restarts (or right away from the Update button).
import { app } from 'electron';
import updaterPackage from 'electron-updater';
import { EventEmitter } from 'node:events';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export class Updater extends EventEmitter {
  constructor() {
    super();
    /** Version downloaded and waiting for a restart ('' when none). */
    this.ready = '';
    /** @type {NodeJS.Timeout | undefined} */
    this.timer = undefined;
  }

  /** @param {boolean} enabled */
  setEnabled(enabled) {
    if (!app.isPackaged) return;
    clearInterval(this.timer);
    this.timer = undefined;
    if (!enabled) return;
    const { autoUpdater } = updaterPackage;
    if (!this.wired) {
      this.wired = true;
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.logger = null;
      autoUpdater.on('update-downloaded', (info) => {
        this.ready = info.version;
        this.emit('change');
      });
      autoUpdater.on('error', (error) => console.error('Update check failed:', String(error.message).split('\n')[0]));
    }
    const check = () => void autoUpdater.checkForUpdates().catch(() => {});
    check();
    this.timer = setInterval(check, CHECK_EVERY_MS);
  }

  /**
   * Look for a newer version now, and download it if there is one (also when automatic updates are off).
   * @returns {Promise<string>} what to tell the user
   */
  async check() {
    if (!app.isPackaged) return 'Updates work in the installed app';
    const { autoUpdater } = updaterPackage;
    if (!this.wired) {
      this.wired = true;
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.logger = null;
      autoUpdater.on('update-downloaded', (info) => {
        this.ready = info.version;
        this.emit('change');
      });
      autoUpdater.on('error', (error) => console.error('Update check failed:', String(error.message).split('\n')[0]));
    }
    try {
      const result = await autoUpdater.checkForUpdates();
      const version = result?.updateInfo.version;
      if (this.ready) return `Version ${this.ready} is ready. Restart to install it`;
      return version && version !== app.getVersion() ? `Downloading version ${version}` : 'You have the latest version';
    } catch {
      return 'Could not reach GitHub. Try again later';
    }
  }

  install() {
    if (this.ready) updaterPackage.autoUpdater.quitAndInstall();
  }
}
