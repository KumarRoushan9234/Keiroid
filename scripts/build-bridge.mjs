// Builds the native bridge (native/bridge) into native/bridge/dist, where electron-builder picks it up: npm run bridge
// Needs Rust (rustup.rs). On a Mac it is one file for both kinds of processor, since both installers are built there.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'native', 'bridge');
const run = (/** @type {string} */ command, /** @type {string[]} */ args) => execFileSync(command, args, { cwd: dir, stdio: 'inherit' });
const name = process.platform === 'win32' ? 'keiroid-mcp.exe' : 'keiroid-mcp';
const out = path.join(dir, 'dist', name);

fs.mkdirSync(path.dirname(out), { recursive: true });
if (process.platform === 'darwin') {
  const targets = ['aarch64-apple-darwin', 'x86_64-apple-darwin'];
  run('rustup', ['target', 'add', ...targets]);
  for (const target of targets) run('cargo', ['build', '--release', '--locked', '--target', target]);
  run('lipo', ['-create', '-output', out, ...targets.map((t) => path.join('target', t, 'release', name))]);
} else {
  run('cargo', ['build', '--release', '--locked']);
  fs.copyFileSync(path.join(dir, 'target', 'release', name), out);
}
console.log(`Native bridge: ${Math.round(fs.statSync(out).size / 1024)} KB`);
