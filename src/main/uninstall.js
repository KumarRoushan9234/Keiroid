// Run by the uninstaller (build/installer.nsh) with the app as Node, before the files go: takes Keiroid out of the coding
// apps it was connected to, so none is left starting a program that is gone. Only entries that run this install.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeBridge, removeBridge } from './bridge.js';
import { disconnectAll } from './connect.js';
import { APP_NAME } from './identity.js';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'keiroid-mcp.js');
const dataDir = process.env.KEIRO_DATA_DIR || path.join(process.env.APPDATA ?? '', APP_NAME);
const done = [
  ...await disconnectAll(nativeBridge(dataDir)),
  ...await disconnectAll({ command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } }),
];
if (path.isAbsolute(dataDir)) removeBridge(dataDir);
console.log(done.length ? `Disconnected ${done.join(', ')}.` : 'Nothing to disconnect.');
