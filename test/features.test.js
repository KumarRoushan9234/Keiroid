import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { displayUrl, searchFor } from '../src/shared/address.js';
import { Downloads, safeName, uniquePath } from '../src/shared/downloads.js';
import { markdownToHtml, readingMinutes } from '../src/shared/reader-view.js';
import { cleanTab } from '../src/main/session.js';
import { DEFAULTS, cleanSettings } from '../src/shared/settings.js';
import { BACKGROUND_IDS, backgroundLayer } from '../src/shared/backgrounds.js';

test('backgrounds: every design draws, none draws nothing, settings only take known ids', () => {
  for (const id of BACKGROUND_IDS.filter((b) => !['off', 'custom', 'image'].includes(b))) {
    const { css, html } = backgroundLayer(id);
    assert.match(html, /class="bg"/, id);
    assert.match(css, /prefers-reduced-motion/, id);
    assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i, `${id} uses theme colours only`);
  }
  assert.deepEqual(backgroundLayer('off'), { css: '', html: '' });
  assert.deepEqual(backgroundLayer('nope'), { css: '', html: '' });
  assert.equal(cleanSettings({ background: 'mist' }).background, 'mist');
  assert.match(backgroundLayer('custom', '', { colors: ['#112233', '#445566'] }).html, /class="bg"/);
  assert.deepEqual(backgroundLayer('custom'), { css: '', html: '' });
  assert.equal(cleanSettings({ background: 'javascript:alert(1)' }).background, DEFAULTS.background);
});

test('downloads: file names are safe on every OS and never overwrite', () => {
  assert.equal(safeName('../../etc/passwd'), 'passwd');
  assert.equal(safeName('C:\\Windows\\evil.exe'), 'evil.exe');
  assert.equal(safeName('a<b>c:d|e?.txt'), 'a_b_c_d_e_.txt');
  assert.equal(safeName('CON.txt'), '_CON.txt');
  assert.equal(safeName('...'), 'download');
  assert.equal(safeName(''), 'download');
  const long = safeName(`${'x'.repeat(400)}.pdf`);
  assert.ok(long.length <= 180 && long.endsWith('.pdf'));
  const taken = new Set([path.join('d', 'r.pdf'), path.join('d', 'r (1).pdf')]);
  assert.equal(uniquePath('d', 'r.pdf', (p) => taken.has(p)), path.join('d', 'r (2).pdf'));
  assert.equal(uniquePath('d', 'new.zip', () => false), path.join('d', 'new.zip'));
});

test('reader: markdown becomes plain HTML, scripts and unsafe links never survive', () => {
  const html = markdownToHtml([
    '# Title', '', 'Some **bold**, *em* and `code <b>`.', '',
    '[ok](https://a.com/x_y_z) [bad](javascript:alert(1)) ![img](https://a.com/i.png)', '',
    '<script>alert(1)</script>', '', '- one', '- two', '', '1. first', '', '> quote', '', '```', '<img src=x onerror=alert(1)>', '```',
  ].join('\n'));
  assert.match(html, /<h2>Title<\/h2>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>em<\/em>/);
  assert.match(html, /<code>code &lt;b&gt;<\/code>/);
  assert.match(html, /<a href="https:\/\/a.com\/x_y_z">ok<\/a>/);
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /<script|<img|onerror=alert[^)]*\)>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<ul>\n<li>one<\/li>\n<li>two<\/li>\n<\/ul>/);
  assert.match(html, /<ol>/);
  assert.match(html, /<blockquote>quote<\/blockquote>/);
  assert.match(html, /<pre><code>&lt;img src=x onerror=alert\(1\)&gt;<\/code><\/pre>/);
  assert.equal(readingMinutes('word '.repeat(460)), 2);
});

test('session: pinned tabs stay pinned; searchFor always searches', () => {
  assert.equal(cleanTab({ entries: [{ url: 'https://a.com', title: '' }], index: 0, pinned: true })?.pinned, true);
  assert.equal(cleanTab({ entries: [{ url: 'https://a.com', title: '' }], index: 0, pinned: 'yes' })?.pinned, undefined);
  assert.equal(searchFor('example.com', { engine: 'duckduckgo' }), 'https://duckduckgo.com/?q=example.com');
  assert.equal(displayUrl('keiroid://reader/?t=abc123'), 'keiroid://reader');
  assert.deepEqual(cleanTab({ entries: [{ url: 'https://a.com', title: 'A' }, { url: 'keiroid://reader/?t=abc', title: 'A' }], index: 1 }), { entries: [{ url: 'https://a.com', title: 'A' }], index: 0 });
});

test('new tab: every engine is offered, and the form may redirect to engines on https', async () => {
  const { handle } = await import('../src/main/pages.js');
  const { resolveTheme } = await import('../src/shared/themes.js');
  const { ENGINES } = await import('../src/shared/engines.js');
  const res = await handle(new Request('keiroid://newtab'), { keiroKey: () => 'key', theme: () => resolveTheme(DEFAULTS, true), background: () => 'silk' });
  // form-action also covers the redirect from keiroid://search to the engine; without https: the chips do nothing.
  assert.match(res.headers.get('Content-Security-Policy') ?? '', /form-action keiroid: https:/);
  const html = await res.text();
  for (const e of ENGINES) assert.ok(html.includes(`value="${e.id}"`), e.id);
  assert.match(html, /class="bg"/);
  assert.doesNotMatch(html, /<script/);
});

test('reader: linked pictures leave nothing behind, and addresses may contain brackets', () => {
  assert.equal(markdownToHtml('[](https://en.wikipedia.org/wiki/File:UB_City_towers,_Bangalore\\(2025\\).jpg)'), '');
  assert.equal(markdownToHtml('[![](https://a.com/i.png)](https://a.com/p)'), '');
  assert.match(markdownToHtml('[Rust](https://en.wikipedia.org/wiki/Rust_(programming_language)) is'), /<a href="https:\/\/en.wikipedia.org\/wiki\/Rust_\(programming_language\)">Rust<\/a> is/);
  assert.equal(markdownToHtml('in 1947.[\\[40\\]](#cite_note-Raj-42) Then'), '<p>in 1947.[40] Then</p>');
  assert.equal(markdownToHtml('[\n\nWikimedia\n\n](#/map/0 "Show in full screen")'), '<p>Wikimedia</p>');
  assert.equal(markdownToHtml('a \\*b\\* \\<i> snake\\_case'), '<p>a *b* \\&lt;i&gt; snake_case</p>');
  assert.match(markdownToHtml('[Rust](https://a.org/Rust_\\(lang\\))'), /href="https:\/\/a.org\/Rust_\(lang\)"/);
});

test('task manager: memory and CPU add up, page processes are named by their tabs', async () => {
  const { summarize, formatMemory } = await import('../src/shared/stats.js');
  const s = summarize([
    { pid: 1, type: 'Browser', name: '', serviceName: '', cpu: { percentCPUUsage: 1.24 }, memory: { workingSetSize: 102400 } },
    { pid: 2, type: 'Tab', name: '', serviceName: '', cpu: { percentCPUUsage: 3 }, memory: { workingSetSize: 307200 } },
    { pid: 3, type: 'Tab', cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 1024 } },
    { pid: 4, type: 'Tab', cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 1024 } },
    { pid: 5, type: 'Utility', name: 'Audio Service', cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 1024 } },
  ], [{ id: 7, title: 'Docs', pid: 2 }, { id: 8, title: '', pid: 2 }], { 3: 'Toolbar and tabs' });
  assert.equal(s.memory, 403);
  assert.equal(s.cpu, 4);
  assert.deepEqual(s.processes[0], { pid: 2, type: 'Page', name: 'Docs, Untitled', memory: 300, cpu: 3, tabs: [7, 8] });
  const names = Object.fromEntries(s.processes.map((p) => [p.pid, p.name]));
  assert.deepEqual(names, { 1: 'Keiroid', 2: 'Docs, Untitled', 3: 'Toolbar and tabs', 4: 'Spare page process', 5: 'Audio' });
  assert.equal(formatMemory(2048), '2.0 GB');
  assert.equal(formatMemory(412), '412 MB');
});

test('chromiumSwitches: memory saver and DevTools port', async () => {
  const { chromiumSwitches } = await import('../src/shared/switches.js');
  const on = Object.fromEntries(chromiumSwitches({ memorySaver: true, cdpPort: 0, agentsEnabled: true }));
  assert.equal(on['process-per-site'], '');
  assert.deepEqual(on['disable-features'].split(','), ['MediaFoundationD3D11VideoCapture', 'CalculateNativeWinOcclusion', 'SpareRendererForSitePerProcess', 'AudioServiceOutOfProcess']);
  assert.equal(on['remote-debugging-port'], undefined);
  const off = Object.fromEntries(chromiumSwitches({ memorySaver: false, cdpPort: 9333, agentsEnabled: true }));
  assert.equal(off['process-per-site'], undefined);
  assert.equal(off['disable-features'], 'MediaFoundationD3D11VideoCapture,CalculateNativeWinOcclusion');
  assert.equal(off['remote-debugging-port'], '9333');
  assert.equal(off['disable-gpu'], undefined);
  assert.equal(Object.fromEntries(chromiumSwitches({ memorySaver: true, lightMode: true, cdpPort: 0, agentsEnabled: true }))['disable-gpu'], '');
});

/** A download as Electron hands it over. @param {string} name */
function item(name) {
  return Object.assign(new EventEmitter(), { getFilename: () => name, setSavePath() {}, getURL: () => 'https://a.example/f', getTotalBytes: () => 10, getReceivedBytes: () => 0, isPaused: () => false, cancel() {} });
}

test('downloads: two files with one name at once get two names, and a running download never leaves the list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-dl-'));
  const downloads = new Downloads({ file: path.join(dir, 'list.json'), folder: () => dir, ask: () => false, choose: () => undefined });
  const session = new EventEmitter();
  downloads.attach(/** @type {any} */ (session), 'user');
  const first = item('report.pdf');
  session.emit('will-download', {}, first);
  session.emit('will-download', {}, item('report.pdf'));
  assert.deepEqual(downloads.entries.map((e) => e.name), ['report.pdf', 'report (1).pdf']);
  for (let i = 0; i < 120; i++) {
    const small = item(`f${i}.txt`);
    session.emit('will-download', {}, small);
    small.emit('done', {}, 'completed');
  }
  assert.equal(downloads.entries.filter((e) => e.state === 'progressing').length, 2, 'both are still listed');
  assert.ok(downloads.entries.length <= 100);
  fs.rmSync(dir, { recursive: true, force: true });
});
