// The text of a GitHub Release: what changed (from the commit subjects), where to get it, how to check it.
// GitHub's own "generate notes" lists merged pull requests only, and this project lands commits on main,
// so it came out as one link. CI runs this file: node scripts/release-notes.mjs <previous tag> <version> [last ref, default HEAD]

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = 'KumarRoushan9234/Keiroid';
const GROUPS = [
  ['feat', 'New'],
  ['fix', 'Fixed'],
  ['perf', 'Faster'],
  ['security', 'Safer'],
];
const QUIET = ['docs', 'ci', 'chore', 'refactor', 'test', 'build', 'style', 'deps'];

/**
 * @param {string} subject a commit subject such as "feat(tabs): open files"
 * @returns {{ type: string, text: string } | null}
 */
export function parseSubject(subject) {
  const match = /^([a-z]+)(?:\([^)]*\))?!?:\s*(.+)$/.exec(subject.trim());
  if (!match) return null;
  const text = match[2].trim();
  return { type: match[1], text: text.charAt(0).toUpperCase() + text.slice(1) };
}

/**
 * @param {{ subjects: string[], version: string, previous?: string }} input
 * @returns {string} markdown
 */
export function releaseNotes({ subjects, version, previous }) {
  /** @type {Record<string, string[]>} */
  const buckets = {};
  const quiet = [];
  for (const subject of subjects) {
    const parsed = parseSubject(subject);
    if (!parsed || /^merge /i.test(subject)) continue;
    if (QUIET.includes(parsed.type)) quiet.push(parsed.text);
    else (buckets[parsed.type] ??= []).push(parsed.text);
  }
  const lines = [];
  for (const [type, title] of GROUPS) {
    if (buckets[type]?.length) lines.push(`### ${title}`, ...buckets[type].map((t) => `- ${t}`), '');
  }
  for (const [type, items] of Object.entries(buckets)) {
    if (GROUPS.some(([known]) => known === type)) continue;
    lines.push(`### ${type.charAt(0).toUpperCase()}${type.slice(1)}`, ...items.map((t) => `- ${t}`), '');
  }
  if (!lines.length && !quiet.length) lines.push('Small fixes and polish.', '');
  if (quiet.length) {
    lines.push('<details><summary>Behind the scenes</summary>', '', ...quiet.map((t) => `- ${t}`), '', '</details>', '');
  }
  const base = `https://github.com/${REPO}`;
  const download = [
    '### Get it',
    '',
    '| You use | Download |',
    '| --- | --- |',
    `| Windows | \`Keiroid-Setup-${version}.exe\` |`,
    `| Linux | \`Keiroid-${version}-linux-x64.AppImage\` (or the \`.tar.gz\`) |`,
    '| macOS | \`.dmg\` when it is attached below; macOS builds are still being sorted out |',
    '',
    'Already running Keiroid? It updates itself. Check a download against `SHA256SUMS.txt` if you like.',
    '',
  ];
  const tail = previous ? [`**All changes:** ${base}/compare/${previous}...v${version}`] : [`**All changes:** ${base}/commits/v${version}`];
  return [...(lines.length ? ["## What's new", '', ...lines] : []), ...download, ...tail, ''].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [previous, version, last = 'HEAD', out] = process.argv.slice(2);
  if (!version) { console.error('usage: node scripts/release-notes.mjs <previous tag or ""> <version> [last ref] [output file]'); process.exit(2); }
  const range = previous ? `${previous}..${last}` : last;
  const log = execFileSync('git', ['log', '--no-merges', '--format=%s', range], { encoding: 'utf8' });
  const text = releaseNotes({ subjects: log.split('\n').filter(Boolean), version, previous: previous || undefined });
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
}
