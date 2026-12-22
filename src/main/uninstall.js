// Run by the uninstaller (build/installer.nsh) with the app as Node, before the files go: takes Keiroid out of the coding
// apps it was connected to, so none is left starting a program that is gone. Only entries that run this install.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { disconnectAll } from './connect.js';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'keiroid-mcp.js');
const done = await disconnectAll({ command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } });
console.log(done.length ? `Disconnected ${done.join(', ')}.` : 'Nothing to disconnect.');
