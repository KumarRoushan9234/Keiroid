// The longer tour: what Keiroid does besides browse, filmed in the real window. Shields, a page from your computer,
// view source, connecting coding apps, and an agent working in its own tab while you keep yours. Pages are live.
// No sign-in, no passwords, no orders. scripts/demo/make-landing.py edits the result.
//
//   node scripts/demo/record-tour.mjs [raw output folder]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, root, wait } from './drive.mjs';
import { createRecorder } from './recorder.mjs';

const out = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'keiroid-tour'));
const app = await launch({ savedLists: true, agentsEnabled: true, agentControl: 'full', agentLiberal: true });
await app.shieldsReady();
const rec = createRecorder(app, out);
// A folder without anyone's user name in it: the path is typed on screen. Removed again at the end.
const folder = path.join(process.env.PUBLIC ?? os.tmpdir(), 'keiroid-demo');
fs.mkdirSync(folder, { recursive: true });
const report = path.join(folder, 'weekly-report.html');
fs.writeFileSync(report, `<!doctype html><meta charset="utf-8"><title>Weekly report</title>
<body style="font:20px/1.6 system-ui;max-width:640px;margin:70px auto;color:#1c2430;background:#f4f6fa">
<h1>Weekly report</h1><p>A page that lives on this computer. Keiroid opens it from a typed or pasted path, the same way it opens a PDF or an image.</p>
<ul><li>Opens a typed or pasted path</li><li>Works for web pages, PDFs, images and text</li><li>Drop a file on the tab strip to open it too</li></ul></body>`);

let agent = null;
try {
  await rec.start();
  rec.caption('Keiroid: a browser you and your agent share', 2600);
  await wait(2600);

  // Shields: load a busy site, show what was blocked.
  rec.caption('Ads and trackers are blocked while the page loads', 3800);
  await rec.go('en.wikipedia.org/wiki/Bengaluru');
  await wait(5000);
  await rec.scroll(900, 45);
  await wait(900);
  if (await rec.clickUi('#shields-btn')) { rec.caption('Shields count what it stopped', 3000); await wait(3200); await rec.clickUi('#shields-btn'); }

  // A page from this computer.
  rec.caption('Open files from your computer: a path is enough', 3800);
  await rec.go(report);
  await wait(4200);

  // View source.
  rec.caption('View source with Ctrl+U, like any browser', 3600);
  await rec.go('example.com');
  await wait(2500);
  await app.ui.evaluate("window.keiroid.invoke('command', 'view-source')");
  await wait(3200);

  // Connect coding apps: the Agents panel, then Settings.
  rec.caption('Connect Claude Code, Cursor and others in a click', 4600);
  await rec.clickUi('#agents-btn');
  await wait(2200);
  await rec.clickUiText('Connect apps');
  await wait(3000);
  await rec.scroll(500, 40);
  await wait(2000);

  // An agent at work in its own tab.
  rec.caption('Your agent works in its own tab. Yours stay yours.', 5200);
  await rec.go('en.wikipedia.org/wiki/Karnataka');
  await wait(2500);
  rec.ignoreNewTabs(); // ours is being filmed by now; the agent's stays out of the picture
  agent = new Client({ name: 'Claude Code', version: '1.0.0' });
  await agent.connect(new StdioClientTransport({
    command: app.electron, args: [path.join(root, 'bin', 'keiroid-mcp.js')],
    env: { ...app.env, ELECTRON_RUN_AS_NODE: '1' },
  }));
  const call = (name, args) => agent.callTool({ name, arguments: args });
  const opened = await call('open', { url: 'https://en.wikipedia.org/wiki/Bengaluru' });
  if (await app.ui.evaluate("document.getElementById('panel').hidden")) await rec.clickUi('#agents-btn');
  await wait(1500);
  const read = await call('read', { tab: Number(/^Tab (\d+)/m.exec(opened.content[0].text)?.[1]) });
  rec.caption('It reads the page as clean text, no screenshots needed', 4200);
  console.log('agent read', read.content[0].text.length, 'chars');
  await wait(4500);
  await agent.close();
  agent = null;
  await wait(1500);
} catch (error) {
  console.error('failed:', error.message);
  process.exitCode = 1;
} finally {
  await agent?.close().catch(() => {});
  await rec.finish();
  await app.stop();
  fs.rmSync(folder, { recursive: true, force: true });
}
