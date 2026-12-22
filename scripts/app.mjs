// Runs Keiroid from source under its own name and logo:   npm start   (or: node scripts/app.mjs -- --headless)
// Windows takes the name and icon in the taskbar, Task Manager and notifications from the program file, and a clicked
// notification starts that file with no arguments. So on Windows the engine is copied once per version (links, not a
// second download) with Keiroid's details and icon in it, and with Keiroid as the app it opens by itself.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MAKER, NAME } from '../src/shared/brand.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ICON = path.join(root, 'src', 'ui', 'assets', 'icon.ico');
/** Its own name, so the Start menu entry Windows needs for notifications never replaces the installed Keiroid's. */
const PRODUCT = `${NAME} Dev`;

/** Every file of one folder in another, as links where the disk allows it. @param {string} from @param {string} to @param {Set<string>} skip */
function linkAll(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const [a, b] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) linkAll(a, b, skip);
    else try { fs.linkSync(a, b); } catch { fs.copyFileSync(a, b); }
  }
}

/** The program with our name and icon. @param {string} from @param {string} to @param {string} version */
async function brand(from, to, version) {
  const { NtExecutable, NtExecutableResource } = await import('pe-library');
  const { Data, Resource } = await import('resedit');
  const exe = NtExecutable.from(fs.readFileSync(from), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);
  const icons = Data.IconFile.from(fs.readFileSync(ICON)).icons.map((i) => i.data);
  for (const group of Resource.IconGroupEntry.fromEntries(res.entries)) Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons);
  const [info] = Resource.VersionInfo.fromEntries(res.entries);
  info.setFileVersion(version);
  info.setProductVersion(version);
  for (const lang of info.getAllLanguagesForStringValues()) {
    info.setStringValues(lang, { FileDescription: NAME, ProductName: PRODUCT, CompanyName: MAKER, InternalName: NAME, OriginalFilename: `${NAME}.exe`, LegalCopyright: `Copyright © ${MAKER}` });
  }
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(to, Buffer.from(exe.generate()));
}

/** The program that runs Keiroid from source; made the first time. @returns {Promise<string>} */
export async function appExe() {
  const plain = /** @type {string} */ (/** @type {unknown} */ (require('electron')));
  if (process.platform !== 'win32') return plain;
  const { version } = require('../package.json');
  const engine = require('electron/package.json').version;
  const dir = path.join(root, 'node_modules', '.cache', 'keiroid', `${version}-${engine}-${Math.round(fs.statSync(ICON).mtimeMs)}`);
  // The engine only counts as running from source under its own file name; people see the details inside it instead.
  const exe = path.join(dir, path.basename(plain));
  if (fs.existsSync(exe)) return exe;
  linkAll(path.dirname(plain), dir, new Set([path.basename(plain), 'default_app.asar']));
  const app = path.join(dir, 'resources', 'app');
  fs.mkdirSync(app, { recursive: true });
  const main = require('../package.json').main;
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'keiroid', productName: NAME, version, type: 'module', main: 'main.js' }));
  fs.writeFileSync(path.join(app, 'path.js'), `import { app } from 'electron';\napp.setAppPath(${JSON.stringify(root)});\n`);
  fs.writeFileSync(path.join(app, 'main.js'), `import './path.js';\nimport ${JSON.stringify(pathToFileURL(path.join(root, main)).href)};\n`);
  await brand(plain, `${exe}.new`, version);
  fs.renameSync(`${exe}.new`, exe); // last, so a copy that was cut short is made again
  return exe;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const child = spawn(await appExe(), [root, ...args], { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
  for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) process.on(signal, () => child.kill());
}
