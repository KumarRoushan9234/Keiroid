// Runs after electron-builder packs the app, before the installer is made. It only checks: a build that is missing
// the program or its code must fail here, not after someone installs it.
import fs from 'node:fs';
import path from 'node:path';

/** @param {{ appOutDir: string, packager: { appInfo: { productFilename: string }, platform: { nodeName: string } } }} context */
export default async function afterPack({ appOutDir, packager }) {
  const platform = packager.platform.nodeName;
  const program = platform === 'darwin' ? path.join(`${packager.appInfo.productFilename}.app`, 'Contents', 'MacOS', packager.appInfo.productFilename) : platform === 'win32' ? `${packager.appInfo.productFilename}.exe` : packager.appInfo.productFilename.toLowerCase();
  const resources = platform === 'darwin' ? path.join(`${packager.appInfo.productFilename}.app`, 'Contents', 'Resources') : 'resources';
  const required = [program, path.join(resources, 'app.asar')];
  // A release must have the native bridge. A build on your own computer works without it (npm run bridge needs Rust).
  const bridge = path.join(resources, 'bridge', platform === 'win32' ? 'keiroid-mcp.exe' : 'keiroid-mcp');
  if (process.env.CI) required.push(bridge);
  else if (!fs.existsSync(path.join(appOutDir, bridge))) console.warn('  • no native bridge in this build: run npm run bridge first');
  const missing = required.filter((file) => !fs.existsSync(path.join(appOutDir, file)));
  if (missing.length) throw new Error(`The packed app is missing: ${missing.join(', ')}`);
  console.log(`  • packed app checked (${required.length} files)`);
}
