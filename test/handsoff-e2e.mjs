// Hands-off for real, against a fake shop, bank and Google over HTTPS: signing up, signing in and "Continue with Google"
// without a question, codes from the mail and from the user, what still asks (paying, banks, more Google access), passwords that never reach the agent, and the things
// around it: a question never opens a tab, nothing touches a tab that is with the user, pictures never resize a page,
// passkeys and camera buttons. Starts Keiroid from the project on throwaway folders: npm run e2e:handsoff
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launch, root, wait } from '../scripts/demo/drive.mjs';

const keys = fs.mkdtempSync(path.join(os.tmpdir(), 'keiroid-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', path.join(keys, 'k.pem'), '-out', path.join(keys, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });

/** Accounts the fake shop holds: email to password. @type {Map<string, string>} */
const people = new Map();
/** What each form sent. @type {{ host: string, path: string, form: Record<string, string> }[]} */
const sent = [];
/** @type {Record<string, string>} */
const SHOP = {
  '/join': `<title>Join</title><h1>Join</h1><form method="post" action="/join">
    <label>First name <input name="first"></label><label>Last name <input name="last"></label><label>Email <input name="email" type="email"></label>
    <label>Country <select name="country"><option value="">Pick</option><option value="GB">United Kingdom</option></select></label>
    <div style="position:absolute;left:-4000px"><label>Phone <input name="phone"></label></div>
    <label>Password <input name="pw" type="password" autocomplete="new-password"></label><label>Confirm password <input name="pw2" type="password"></label>
    <label>Company <input name="company"></label><button>Create account</button></form>`,
  '/ship': `<title>Ship</title><h1>Ship</h1><form method="post" action="/ship"><label>City * <input name="city" required></label><label>Postcode <input name="zip" required></label><label>Company <input name="company"></label><button>Ship it</button></form>`,
  '/keys': `<title>Keys</title><h1>Keys</h1><form method="post" action="/code"><label>Your secret key <input name="k" type="password"></label><label>Note <input name="note"></label><button>Connect</button></form>`,
  '/login': `<title>Login</title><h1>Login</h1><form method="post" action="/login"><label>Email <input name="email" type="email"></label><label>Password <input id="pw" name="pw" type="password"></label><button>Sign in</button></form>
    <button onclick="window.open('https://accounts.google.com/o/oauth2/v2/auth?scope=openid%20email%20profile&client_id=1')">Continue with Google</button>
    <button onclick="window.open('https://accounts.google.com/o/oauth2/v2/auth?scope=email%20https://www.googleapis.com/auth/gmail.readonly&client_id=1')">Import my mail</button>`,
  '/code': `<title>Code</title><h1>Check your mail</h1><form method="post" action="/code">${Array.from({ length: 6 }, (_, i) => `<input name="d${i}" maxlength="1" inputmode="numeric" aria-label="Digit ${i + 1}">`).join('')}<button>Verify</button></form>`,
  '/text': `<title>Text</title><h1>Check your phone</h1><form method="post" action="/code"><label>Enter the code <input name="d0"></label><button>Verify</button></form>`,
  '/pay': `<title>Pay</title><h1>Checkout</h1><p id="out">nothing sent</p><form onsubmit="out.textContent = 'money sent'; return false"><label>Coupon <input name="coupon"></label><button>Pay $20.00</button></form><button onclick="out.textContent = 'saved'">Save for later</button>`,
  '/check': `<title>Apply</title><h1>Apply</h1><p>${'A long job description. '.repeat(90)}</p><label>Skills <input name="skills"></label><label>Captcha <input id="cap" name="captcha"></label>`,
  '/tall': '<title>Tall</title><body style="margin:0"><script>window.sizes = []; addEventListener("resize", () => sizes.push([innerWidth, innerHeight]))</script><div style="height:4000px;background:#c00">Tall page</div>',
  '/media': '<title>Media</title><usermedia id="native" type="camera microphone"></usermedia><p id="kind"></p>',
};
/** The user's unread mail, newest last. @type {{ title: string, email: string, name?: string }[]} */
const mails = [];
let feedReads = 0;
const feed = () => `<?xml version="1.0"?><feed><title>Inbox</title>${mails.map((m, i) => `<entry><title>${m.title}</title><summary></summary><issued>${new Date().toISOString()}</issued><id>mail-${i}</id>${m.link ? `<link rel="alternate" href="${m.link}" type="text/html" />` : ''}<author><name>${m.name ?? 'Shop'}</name><email>${m.email}</email></author></entry>`).join('')}</feed>`;
const server = https.createServer({ key: fs.readFileSync(path.join(keys, 'k.pem')), cert: fs.readFileSync(path.join(keys, 'c.pem')) }, (req, res) => {
  const host = String(req.headers.host).replace(/:\d+$/, '');
  const at = new URL(req.url ?? '/', 'https://x').pathname;
  const page = (/** @type {string} */ html, headers = {}) => res.writeHead(200, { 'Content-Type': 'text/html', ...headers }).end(`<!doctype html><meta charset="utf-8">${html}`);
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const form = Object.fromEntries(new URLSearchParams(body));
    if (req.method === 'POST') sent.push({ host, path: at, form });
    const google = /SID=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
    if (host === 'accounts.google.com') {
      if (at === '/signin') return page('<title>Google</title>Signed in', { 'Set-Cookie': 'SID=ada; Domain=google.com; Path=/; Secure' });
      return page(google ? `<title>Google</title><h1>Choose an account</h1><button onclick="document.title = 'Allowed'">Continue as ${google}</button>` : '<title>Google</title>Sign in first');
    }
    if (host === 'mail.google.com' && at === '/mail/feed/atom') {
      feedReads++;
      return google ? res.writeHead(200, { 'Content-Type': 'text/xml' }).end(feed()) : res.writeHead(401).end();
    }
    if (host === 'mail.google.com') return page(`<title>Mail</title>${google ? 'Private letters of ada' : 'Signed out'}`);
    if (req.method === 'POST' && at === '/join') {
      people.set(form.email, form.pw);
      return page(`<title>Welcome</title><h1>Welcome ${form.first}</h1><p>Your password is ${form.pw}</p>`, { 'Set-Cookie': 'who=ada; Path=/; Secure' });
    }
    if (req.method === 'POST' && at === '/code') return page('<title>Done</title><h1>Thank you</h1>');
    if (req.method === 'POST') return page(people.get(form.email) === form.pw && form.pw ? '<title>In</title><h1>Hello again</h1>' : '<title>Wrong</title><h1>Wrong password</h1>');
    return page(SHOP[at] ?? `<title>Home</title>${/who=ada/.test(req.headers.cookie ?? '') ? 'Signed in here' : 'Signed out here'}`);
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;

const app = await launch({ shields: false, httpsUpgrade: false, agentTools: 'all', agentControl: 'auto', systemNotifications: 'off' },
  [`--host-resolver-rules=MAP *.example:443 127.0.0.1:${port}, MAP *.google.com:443 127.0.0.1:${port}`, '--ignore-certificate-errors', '--use-fake-device-for-media-stream']);
const client = new Client({ name: 'handsoff-e2e', version: '1.0.0' });
let failed = 0;
const check = async (/** @type {string} */ name, /** @type {() => Promise<unknown>} */ fn) => {
  try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '\n', /** @type {Error} */ (e).message.slice(0, 900)); }
};
/** Everything the agent was ever told, to look for passwords in. */
let told = '';
const call = async (/** @type {string} */ name, args = {}) => {
  const r = /** @type {any} */ (await client.callTool({ name, arguments: args }));
  const text = r.content.map((/** @type {{ text?: string }} */ c) => c.text ?? '').join('\n');
  told += text;
  return { error: Boolean(r.isError), text };
};
const open = async (/** @type {string} */ url) => {
  const { text } = await call('open', { url });
  return { tab: Number(/Tab (\d+)/i.exec(text)?.[1]), text };
};
const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => app.ui.evaluate(`window.keiroid.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})`);
const refOf = (/** @type {string} */ text, /** @type {string} */ label) => new RegExp(`\\[(e\\d+)\\][^\\n]*${label}`).exec(text)?.[1] ?? '';
const click = async (/** @type {number} */ tab, /** @type {string} */ label) => {
  const { text } = await call('read', { tab });
  const ref = refOf(text, label);
  assert.ok(ref, `no "${label}" in: ${text.slice(0, 600)}`);
  return call('click', { tab, ref });
};
/** Clicks a button in one of Keiroid's bars once it is there. */
const press = async (/** @type {string} */ bar, /** @type {string} */ button) => {
  for (let i = 0; i < 50; i++, await wait(100)) if (await app.ui.evaluate(`(() => { const b = [...document.querySelectorAll('#${bar}:not([hidden]) button')].find((x) => x.textContent === '${button}'); b?.click(); return Boolean(b); })()`)) return;
  throw new Error(`no ${button} in ${bar}: ${await app.ui.evaluate(`document.getElementById('${bar}').innerText`)}`);
};
/** The question in the bar: its words and buttons, or null. */
const question = () => app.ui.evaluate(`(() => { const bar = document.getElementById('agent-bar'); return bar.hidden ? null : { text: bar.querySelector('.what')?.innerText.replace(/\\s+/g, ' ') ?? '', buttons: [...bar.querySelectorAll('button')].map((b) => b.textContent) }; })()`);
/** The tab the user is looking at, by what the address bar says. */
const shownTab = () => app.ui.evaluate(`document.querySelector('input')?.value + '|' + document.title`);
/** Waits for a question, checks no tab opened for it, and answers. */
const asked = async (/** @type {string} */ button, /** @type {Promise<{ error: boolean, text: string }>} */ working) => {
  const before = await shownTab();
  let q = null;
  for (let i = 0; i < 60 && !q; i++) { q = await question(); if (!q) await wait(100); }
  assert.ok(q, `nothing was asked: ${JSON.stringify(await Promise.race([working, wait(500)]))}`);
  assert.equal(await shownTab(), before, 'asking switched the tab');
  await press('agent-bar', button);
  return { q, result: await working };
};

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'bin', 'keiroid-mcp.js')], env: app.env }));
  const tools = async () => (await client.listTools()).tools.map((t) => t.name);

  await check('the account tool is hidden until the user turns hands-off on in Settings', async () => {
    assert.ok(!(await tools()).includes('account'));
    await invoke('settings:open', 'agents');
    const settings = await app.connect((t) => t.url.includes('settings.html'));
    await wait(800);
    await settings.evaluate(`[...document.querySelectorAll('.row')].find((r) => r.textContent.startsWith('Sign in, sign up')).querySelector('button').click()`);
    await wait(700);
    await settings.evaluate(`(() => { const fill = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@mail.example', phone: '5550100', country: 'United Kingdom' }; for (const [k, v] of Object.entries(fill)) { const el = document.querySelector('[data-detail=' + k + ']'); el.value = v; el.dispatchEvent(new Event('change')); } })()`);
    await wait(300);
    assert.ok((await tools()).includes('account'));
  });

  await check('sign-up on a new site: no question, details and a new password filled, the hidden field left alone', async () => {
    const { tab } = await open('https://shop.example/join');
    const r = await call('account', { tab, do: 'signup' });
    assert.ok(!r.error, r.text);
    assert.equal(await question(), null);
    assert.match(r.text, /has not given: "Company"/);
    await click(tab, 'Create account');
    const form = sent.at(-1)?.form ?? {};
    assert.deepEqual([form.first, form.last, form.email, form.country, form.phone], ['Ada', 'Lovelace', 'ada@mail.example', 'GB', '']);
    assert.equal(form.pw.length, 20);
    assert.equal(form.pw2, form.pw);
    const page = await call('read', { tab });
    assert.match(page.text, /Welcome Ada/);
    assert.match(page.text, /Your password is/);
  });
  await check('a detail the form must have is asked once and kept; Can’t is not asked again; what is optional is left', async () => {
    const answer = async (/** @type {string} */ about, /** @type {boolean} */ ok, /** @type {string} */ value) => {
      let p;
      for (let i = 0; i < 60 && !p; i++) { p = (await app.ui.evaluate('window.__asked?.() ?? []')).find((/** @type {any} */ x) => x.asks === about); if (!p) await wait(100); }
      assert.ok(p, `${about} was not asked`);
      await invoke('agents:answer', p.id, ok, value);
    };
    await app.ui.evaluate(`(() => { let s; keiroid.on('state', (x) => { s = x; }); window.__asked = () => s?.agents.pending ?? []; })()`);
    const { tab } = await open('https://shop.example/ship');
    const working = call('account', { tab, do: 'fill' });
    await answer('City', true, 'London');
    await answer('Postcode', false, '');
    const r = await working;
    assert.ok(!r.error, r.text);
    assert.match(r.text, /has not given: "Postcode", "Company"/);
    assert.equal((await invoke('details:get')).find((/** @type {any} */ d) => d.key === 'city').value, 'London');
    const again = await open('https://other.example/ship');
    const second = await call('account', { tab: again.tab, do: 'fill' });
    assert.match(second.text, /Filled in: "City/);
    assert.ok(!told.includes('London'), 'the agent was told what the user typed');
  });
  const password = () => people.get('ada@mail.example') ?? 'missing';

  await check('signing in later works without a question, and scripts can not read what was filled', async () => {
    const { tab } = await open('https://shop.example/login');
    const r = await call('account', { tab, do: 'login' });
    assert.ok(!r.error, r.text);
    assert.equal(await question(), null);
    const look = await call('run_js', { tab, code: "return document.getElementById('pw').value" });
    assert.ok(!look.text.includes(password()));
    assert.match((await click(tab, 'Sign in')).text, /Now: In/);
  });
  await check('another site gets nothing: no login is filled where it does not belong', async () => {
    const { tab } = await open('https://shop.evil.example/login');
    const r = await call('account', { tab, do: 'login' });
    assert.ok(r.error);
    assert.match(r.text, /No saved login/);
  });

  await check('a bank still asks without opening its tab, and No means no', async () => {
    const { tab } = await open('https://mybank.example/join');
    const { q, result } = await asked('Deny', call('account', { tab, do: 'signup' }));
    assert.match(q.text, /mybank\.example/);
    assert.deepEqual(q.buttons, ['Allow', 'Always', 'Deny']);
    assert.ok(result.error);
  });
  await check('paying asks every time, by click and by Enter, with no Always', async () => {
    const { tab } = await open('https://shop.example/pay');
    const no = await asked('Deny', click(tab, 'Pay \\$20'));
    assert.deepEqual(no.q.buttons, ['Allow', 'Deny']);
    assert.ok(no.result.error);
    const enter = await asked('Deny', call('type', { tab, ref: refOf((await call('read', { tab, mode: 'full' })).text, 'Coupon'), text: 'X', submit: true }));
    assert.ok(enter.result.error);
    assert.match((await call('read', { tab, mode: 'full' })).text, /nothing sent/);
    await asked('Allow', click(tab, 'Pay \\$20'));
    assert.match((await call('read', { tab, mode: 'full' })).text, /money sent/);
    assert.ok(!(await click(tab, 'Save for later')).error);
  });

  await check('Google: says when the user is not signed in, then signs in without a question', async () => {
    const { tab } = await open('https://shop.example/login');
    assert.match((await call('account', { tab, do: 'google' })).text, /not signed in to Google/);
    await invoke('tab:new');
    await invoke('nav:go', 'https://accounts.google.com/signin');
    await wait(1200);
    const r = await call('account', { tab, do: 'google' });
    assert.ok(!r.error, r.text);
    const clicked = (await click(tab, 'Continue with Google')).text;
    const popup = Number(/tab (\d+), accounts\.google\.com/.exec(clicked)?.[1]);
    assert.ok(popup, clicked);
    const go = await click(popup, 'Continue as ada');
    assert.ok(!go.error, go.text);
    assert.match(go.text, /Allowed/);
    assert.equal(await question(), null);
  });
  await check('Google: an app that wants the mailbox asks, scripts are off there, and Gmail itself stays closed', async () => {
    const { tab } = await open('https://shop.example/login');
    const popup = Number(/tab (\d+), accounts\.google\.com/.exec((await click(tab, 'Import my mail')).text)?.[1]);
    const { q, result } = await asked('Deny', click(popup, 'Continue as ada'));
    assert.match(q.text, /gmail\.readonly/);
    assert.deepEqual(q.buttons, ['Allow', 'Deny']);
    assert.ok(result.error);
    assert.ok((await call('run_js', { tab: popup, code: "document.querySelector('button').click()" })).error);
    assert.doesNotMatch((await call('open', { url: 'https://mail.google.com/' })).text, /Private letters/);
  });

  /** Types in the bar's code box, once it is there. @param {string} code */
  const typeCode = async (code) => {
    for (let i = 0; i < 100 && !(await app.ui.evaluate(`Boolean(document.querySelector('#agent-bar:not([hidden]) .code'))`)); i++) await wait(100);
    const said = await app.ui.evaluate(`(() => { const box = document.querySelector('#agent-bar .code'); box.value = '${code}'; return document.querySelector('#agent-bar .what').innerText; })()`);
    await press('agent-bar', 'Fill in');
    return said;
  };
  /** The code the last form sent. */
  const sentCode = () => Object.values(sent.at(-1)?.form ?? {}).join('');
  await check('a texted code: typed in the bar, filled in, and never told to the agent', async () => {
    const { tab } = await open('https://shop.example/text');
    const working = call('account', { tab, do: 'code', from: 'phone' });
    assert.match(await typeCode('no'), /shop\.example sent to your phone/i);
    await wait(500);
    await typeCode('739 184'); // "no" is not a code, so it asks again
    const r = await working;
    assert.ok(!r.error, r.text);
    await call('read', { tab, mode: 'full' });
    assert.ok((await call('run_js', { tab, code: 'return document.querySelector("input").value' })).error, 'a script could read the code');
    await click(tab, 'Verify');
    assert.equal(sentCode(), '739184');
    assert.ok(!/739 ?184/.test(told), 'the agent saw it');
  });
  await check('an emailed code: the mail stays closed until the user allows it, then it goes in without a question', async () => {
    mails.push({ title: 'Your shop code is 604817', email: 'no-reply@shop.example' });
    let { tab } = await open('https://shop.example/code');
    const asks = call('account', { tab, do: 'code' });
    await typeCode('604817');
    assert.ok(!(await asks).error);
    assert.equal(feedReads, 0, 'the mail was read');
    await invoke('settings:set', { mailCodes: true });
    ({ tab } = await open('https://shop.example/code'));
    const r = await call('account', { tab, do: 'code' });
    assert.ok(!r.error, r.text);
    assert.equal(await question(), null);
    assert.ok(feedReads > 0);
    const { text } = await call('read', { tab, mode: 'full' });
    assert.ok(!/"[0-9]"/.test(text), `a box shows its digit: ${text.slice(0, 700)}`);
    await click(tab, 'Verify');
    assert.equal(sentCode(), '604817');
    assert.ok(!told.includes('604817'), 'the agent saw it');
  });
  await check('a code another address mailed is only used after a yes, and one for another site never', async () => {
    mails.push({ title: 'Your bigsite code is 555555', email: 'no-reply@bigsite.example', name: 'Bigsite' }, { title: 'Your shop code is 818283', email: 'shop@mailer.example' });
    const { tab } = await open('https://shop.example/code');
    const { q, result } = await asked('Allow', call('account', { tab, do: 'code' }));
    assert.match(q.text, /shop@mailer\.example/);
    assert.deepEqual(q.buttons, ['Allow', 'Deny']);
    assert.ok(!result.error, result.text);
    await click(tab, 'Verify');
    assert.equal(sentCode(), '818283');
  });
  await check('a mailed link: the mail opens for the user, who clicks it, and the agent never sees it', async () => {
    mails.push({ title: 'Confirm your email address', email: 'no-reply@shop.example', link: 'https://mail.google.com/mail?message_id=1&amp;view=conv' });
    const { tab } = await open('https://shop.example/code');
    const working = call('account', { tab, do: 'confirm' });
    for (let i = 0; i < 100 && !(await question()); i++) await wait(100);
    assert.match((await question())?.text ?? '', /click the link in this mail from shop\.example/i);
    assert.ok((await app.targets()).some((/** @type {{ url: string }} */ t) => t.url === 'https://mail.google.com/mail?message_id=1&view=conv'));
    assert.doesNotMatch((await call('tabs')).text, /mail\.google/);
    await press('agent-bar', 'Done');
    assert.match((await working).text, /clicked the link/);
    assert.ok(!(await app.targets()).some((/** @type {{ url: string }} */ t) => t.url.includes('message_id=1')), 'the mail stayed open');
  });
  await check('a key by its name: into its own site only, a plain field asks, and the agent never sees it', async () => {
    const value = `kv_${'z9Q'.repeat(9)}`;
    await invoke('keys:save', 'Shop key', 'shop.example', value);
    const other = await open('https://other.example/keys');
    const refused = await call('type', { tab: other.tab, ref: refOf(other.text, 'secret key'), key: 'Shop key' });
    assert.ok(refused.error, refused.text);
    const { tab, text } = await open('https://shop.example/keys');
    assert.match((await call('type', { tab, ref: refOf(text, 'secret key'), text: 'x' })).text, /keys for this site: Shop key/);
    const r = await call('type', { tab, ref: refOf(text, 'secret key'), key: 'shop key' });
    assert.ok(!r.error, r.text);
    const asks = call('type', { tab, ref: refOf(text, 'Note'), key: 'Shop key' });
    await press('agent-bar', 'Deny');
    assert.ok((await asks).error, 'a plain field took the key without a yes');
    assert.ok((await call('run_js', { tab, code: 'return document.forms[0].k.value' })).error, 'a script could read the key');
    await call('read', { tab, mode: 'full' });
    await click(tab, 'Connect');
    assert.deepEqual([sent.at(-1)?.form.k, sent.at(-1)?.form.note], [value, '']);
    assert.ok(!told.includes(value), 'the agent saw it');
  });
  await check('an agent left out of hands-off is refused, and asked for nothing', async () => {
    const { tab } = await open('https://shop.example/code');
    await invoke('settings:set', { handsOffNot: ['Handsoff E2e'] });
    const r = await call('account', { tab, do: 'fill' });
    await invoke('settings:set', { handsOffNot: [] });
    assert.ok(r.error);
    assert.match(r.text, /turned off for you/);
    assert.equal(await question(), null);
  });
  await check('a bank’s code is never looked up, and a page without a code field gets none', async () => {
    const before = feedReads;
    const { tab } = await open('https://mybank.example/code');
    const working = call('account', { tab, do: 'code' });
    for (let i = 0; i < 100 && !(await question()); i++) await wait(100);
    await press('agent-bar', 'Can’t');
    assert.ok((await working).error);
    assert.equal(feedReads, before);
    const none = await call('account', { tab: (await open('https://shop.example/pay')).tab, do: 'code' });
    assert.ok(none.error);
    assert.match(none.text, /no field for a code/);
  });

  await check('a tab with the user: nothing reads, moves or photographs it until they are done', async () => {
    const { tab, text } = await open('https://shop.example/check');
    const cap = await call('type', { tab, ref: refOf(text, 'Captcha'), text: 'NEWS1' });
    assert.ok(cap.error);
    assert.match(cap.text, /only the user/);
    assert.ok(!(await call('type', { tab, ref: refOf(text, 'Skills'), text: 'Rust' })).error);
    await call('handoff', { tab, task: 'answer the captcha', background: true });
    for (const [name, args] of /** @type {[string, object][]} */ ([['read', {}], ['screenshot', {}], ['click', { ref: refOf(text, 'Skills') }], ['run_js', { code: 'return 1' }], ['press', { key: 'End' }], ['navigate', { to: 'reload' }]])) {
      const r = await call(name, { tab, ...args });
      assert.ok(r.error && /busy in tab/.test(r.text), `${name}: ${r.text.slice(0, 200)}`);
    }
    await press('agent-bar', 'Done');
    await wait(300);
    assert.ok(!(await call('read', { tab })).error);
  });
  await check('pictures never resize the page, also when they overlap', async () => {
    const { tab } = await open('https://shop.example/tall');
    const page = await app.connect((t) => t.url === 'https://shop.example/tall');
    await page.evaluate('sizes.length = 0; 1');
    const width = await page.evaluate('innerWidth');
    const shots = /** @type {any[]} */ (await Promise.all([1, 0.3, 1].map((scale) => client.callTool({ name: 'screenshot', arguments: { tab, scale } }))));
    await call('scroll', { tab, to: 'bottom' });
    await wait(800);
    assert.deepEqual(await page.evaluate('sizes'), []);
    assert.equal(await page.evaluate('innerWidth'), width);
    assert.ok(Buffer.from(shots[1].content[0].data, 'base64').length > 500);
    const phone = /** @type {any} */ (await client.callTool({ name: 'screenshot', arguments: { tab, viewport: { width: 375, height: 600 } } }));
    assert.match(phone.content[1].text, /Screenshot 3\d\d×600/);
    assert.equal(await page.evaluate('innerWidth'), width);
  });
  await check('quiet passkey requests wait silently, and camera and microphone work the ordinary way', async () => {
    await invoke('tab:new');
    await invoke('nav:go', 'https://shop.example/media');
    const page = await app.connect((t) => t.url === 'https://shop.example/media');
    await wait(500);
    assert.equal(await page.evaluate('PublicKeyCredential.isConditionalMediationAvailable()'), false);
    assert.equal(await page.evaluate(`(() => { const ac = new AbortController(); const p = navigator.credentials.get({ mediation: 'conditional', signal: ac.signal, publicKey: { challenge: new Uint8Array(32) } }).catch((e) => e.name); setTimeout(() => ac.abort(), 200); return p; })()`), 'AbortError');
    assert.equal(await page.evaluate('typeof HTMLUserMediaElement'), 'undefined');
    await page.evaluate(`navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => { kind.textContent = 'live'; }, (e) => { kind.textContent = e.name; }); 1`);
    await wait(1500); // an Allow within half a second counts as a misclick
    await press('permission-bar', 'This time');
    for (let i = 0; i < 50 && !(await page.evaluate('kind.textContent')); i++) await wait(100);
    assert.equal(await page.evaluate('kind.textContent'), 'live');
  });

  await check('the agent was never told a password, in any answer or log', async () => {
    assert.equal(password().length, 20);
    assert.ok(!told.includes(password()));
    for (const f of fs.readdirSync(app.dir, { recursive: true }).map(String).filter((name) => /agent-log|settings\.json|session\.json/.test(name))) assert.ok(!fs.readFileSync(path.join(app.dir, f), 'utf8').includes(password()), f);
  });
  await check('accounts agents made are listed; turning hands-off off signs agents out and hides the tool', async () => {
    assert.deepEqual((await invoke('accounts:made')).map((/** @type {{ origin: string, username: string }} */ a) => [a.origin, a.username]), [['https://shop.example', 'ada@mail.example']]);
    assert.match((await open('https://shop.example/')).text, /Signed in here/);
    await invoke('settings:set', { handsOff: false });
    await wait(1500);
    assert.ok(!(await tools()).includes('account'));
    assert.match((await open('https://shop.example/')).text, /Signed out here/);
    assert.match((await open('https://accounts.google.com/o/x')).text, /Sign in first/);
  });
} finally {
  await client.close().catch(() => {});
  await app.stop();
  server.close();
  fs.rmSync(keys, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
