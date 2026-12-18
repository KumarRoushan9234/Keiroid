// Files only this user may read. On Windows the mode bits do nothing, so the file's access list is cut down to the user.
import { execFile } from 'node:child_process';
import os from 'node:os';

/**
 * Remove inherited access and leave the current user alone with the file. Best effort: the file is already inside the
 * user's own profile, this only closes the gap for other accounts and tools that inherit access there.
 * @param {string} file
 * @returns {Promise<boolean>} Whether the access list was changed.
 */
export function lockToUser(file) {
  if (process.platform !== 'win32') return Promise.resolve(false);
  const user = os.userInfo().username;
  return new Promise((resolve) => {
    execFile('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { windowsHide: true, timeout: 5000 }, (error) => resolve(!error));
  });
}
