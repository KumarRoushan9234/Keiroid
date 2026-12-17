// Builds the project page: site/ plus the logo into out/site, with the repository filled in.
// The repository comes from GITHUB_REPOSITORY (set in Actions) or package.json, so renaming the repo changes nothing here.
//
//   node scripts/site.mjs            build
//   node scripts/site.mjs --serve    build, then serve on http://localhost:5186
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'out', 'site');
const PORT = 5186;
const TEXT = new Set(['.html', '.js', '.css', '.svg', '.txt']);
const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png',
});

/** "owner/repo" of the repository this page is built in. */
function repository() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const match = /github\.com[/:]([^/]+\/[^/.]+)/.exec(String(pkg.repository?.url ?? ''));
  if (!match) throw new Error('No GitHub repository in package.json');
  return match[1];
}

function build() {
  const repo = repository();
  const [owner, name] = repo.split('/');
  const pages = `https://${owner.toLowerCase()}.github.io/${name}`;
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'site'), out, { recursive: true });
  fs.copyFileSync(path.join(root, 'src/ui/assets/logo.svg'), path.join(out, 'logo.svg'));
  // Without this GitHub Pages runs Jekyll over the files.
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  for (const entry of fs.readdirSync(out)) {
    const file = path.join(out, entry);
    if (!TEXT.has(path.extname(entry))) continue;
    const text = fs.readFileSync(file, 'utf8').replaceAll('__PAGES_URL__', pages).replaceAll('__REPO__', repo);
    fs.writeFileSync(file, text);
  }
  console.log(`Built ${path.relative(root, out)} for ${repo}`);
}

function serve() {
  http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    const file = path.normalize(path.join(out, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(out) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return void res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
}

build();
if (process.argv.includes('--serve')) serve();
