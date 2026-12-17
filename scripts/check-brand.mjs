// Fails if the product name, maker or logo change. See TRADEMARKS.md: forks are welcome to the code, but ship under
// their own name, so a fork updates this file along with src/shared/brand.js. This guards against accidental edits here;
// the trademark policy, not this script, is what protects the name.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as brand from '../src/shared/brand.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const EXPECTED = {
  NAME: 'Keiroid',
  MAKER: 'KeiroLabs',
  FULL_NAME: 'Keiroid by KeiroLabs',
  SITE: 'https://keirolabs.cloud',
  REPO: 'https://github.com/KumarRoushan9234/keirol-br',
  SERVER: 'keiroid',
};
/** sha256 of each logo, with text files' line endings normalised so a Windows checkout gives the same hash. */
const LOGO_HASHES = {
  'src/ui/assets/logo.svg': '191dab755e1f6e752b3989b359fb841eacbcadbffd18940c89fdf8b4e4805229',
  'build/icon.png': '585c653ff1d02b0cd5b27ea5d395c23c960e81493a4a3e8ce6f7f92c5e78d42b',
};

/** @param {string} file */
function hash(file) {
  let bytes = fs.readFileSync(path.join(root, file));
  if (file.endsWith('.svg')) bytes = Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** @returns {string[]} what's wrong, empty if nothing */
export function problems() {
  /** @type {string[]} */
  const out = [];
  for (const [key, value] of Object.entries(EXPECTED)) {
    if (Reflect.get(brand, key) !== value) out.push(`brand.js ${key} changed`);
  }
  if (JSON.stringify(brand.LOGOS) !== JSON.stringify(Object.keys(LOGO_HASHES))) out.push('brand.js LOGOS changed');
  for (const [file, expected] of Object.entries(LOGO_HASHES)) {
    if (!fs.existsSync(path.join(root, file))) out.push(`${file} is missing`);
    else if (hash(file) !== expected) out.push(`${file} changed`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const names = { productName: pkg.productName, 'build.productName': pkg.build?.productName, 'nsis.shortcutName': pkg.build?.nsis?.shortcutName, 'nsis.uninstallDisplayName': pkg.build?.nsis?.uninstallDisplayName };
  for (const [where, value] of Object.entries(names)) if (value !== brand.NAME) out.push(`package.json ${where} is not ${brand.NAME}`);
  if (!String(pkg.build?.nsis?.artifactName ?? '').startsWith(`${brand.NAME}-`)) out.push('package.json nsis.artifactName must start with the name');
  if (pkg.license !== 'Apache-2.0') out.push('package.json license must stay Apache-2.0');
  for (const file of ['LICENSE', 'NOTICE', 'TRADEMARKS.md']) if (!fs.existsSync(path.join(root, file))) out.push(`${file} is missing`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = problems();
  if (found.length) {
    console.error(`Brand check failed:\n- ${found.join('\n- ')}\nSee TRADEMARKS.md.`);
    process.exit(1);
  }
  console.log('Brand check passed.');
}
