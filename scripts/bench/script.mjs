// A fixed, sensible agent: the same plan for every tool server, no model. It reads what the tool returns, finds the control by its
// label and acts, so what is measured is what each tool returns and how many calls the task takes.
// The cost is worked out from that: each call sends the tool definitions, the task and everything returned so far.

/** @typedef {{ ref: string, kind: string, label: string }} Control */

const CONTROL = {
  keiroid: /^\[(e\d+)\] (\S+(?: \S+)?) "([^"]*)"/gm,
  playwright: /^\s*- (\w+) "([^"]*)"[^\n]*?\[ref=(e\d+)\]/gm,
};

/** @returns {Control[]} */
export function controls(server, text) {
  const out = [];
  for (const m of text.matchAll(CONTROL[server])) out.push(server === 'keiroid' ? { ref: m[1], kind: m[2], label: m[3] } : { ref: m[3], kind: m[1], label: m[2] });
  return out;
}

/** What a server's tools are called and how they take their arguments. */
const TOOLS = {
  keiroid: {
    open: (url) => ['open', { url }],
    read: () => ['read', {}],
    wait: () => ['wait', {}],
    find: (text) => ['read', { find: text }],
    click: (ref) => ['click', { ref }],
    type: (ref, text) => ['type', { ref, text }],
    choose: (ref, option) => ['choose', { ref, option }],
  },
  playwright: {
    open: (url) => ['browser_navigate', { url }],
    read: () => ['browser_snapshot', {}],
    wait: () => ['browser_wait_for', { time: 1 }],
    find: () => ['browser_snapshot', {}],
    click: (ref) => ['browser_click', { target: ref, element: 'control' }],
    type: (ref, text) => ['browser_type', { target: ref, element: 'field', text }],
    choose: (ref, option) => ['browser_select_option', { target: ref, element: 'list', values: [option] }],
  },
};

/** Runs a task's plan. `call(name, args)` returns the tool's text. Returns the calls made and what each returned. */
export async function runScript(server, taskId, base, call, log = []) {
  const t = TOOLS[server];
  let seen = '';
  let screen = ''; // the last result that listed controls: refs stay valid after an action, so a person would keep using them
  let tab;
  const run = async ([name, args]) => {
    const text = await call(name, tab === undefined || name === 'open' ? args : { ...args, tab });
    const opened = /^Tab (\d+)/.exec(text);
    if (name === 'open' && opened) tab = Number(opened[1]);
    log.push({ name, chars: text.length }); seen = text; if (controls(server, text).length) screen = text; return text; };
  const open = async (url) => {
    let text = await run(t.open(url));
    // Playwright opens a page without showing it; the snapshot is the next call.
    if (server === 'playwright') text = await run(t.read());
    return text;
  };
  /** Finds a control in what is on screen now; reads again once if it isn't there yet (a page still drawing). */
  const need = async (kind, label) => {
    for (let tries = 0; tries < 3; tries++) {
      const hit = controls(server, screen).find((c) => kind.test(c.kind) && label.test(c.label));
      if (hit) return hit;
      if (tries > 0) await run(t.wait());
      await run(t.read());
    }
    throw new Error(`no control ${label} in: ${screen.slice(0, 300).replace(/\s+/g, ' ')}`);
  };
  const clickOn = async (kind, label) => run(t.click((await need(kind, label)).ref));

  if (taskId === 'form') {
    await open(`${base}/form`);
    await run(t.type((await need(/input|textbox/, /name/i)).ref, 'Ada Lovelace'));
    await run(t.type((await need(/input|textbox/, /mail/i)).ref, 'ada@example.test'));
    await run(t.choose((await need(/select|combobox/, /./)).ref, 'Large'));
    await clickOn(/checkbox/, /express/i);
    await clickOn(/button/, /place order/i);
  } else if (taskId === 'compare') {
    const page = await open(`${base}/shop`);
    const lamps = [...page.matchAll(/Desk lamp ([A-Z])\b[\s\S]{0,40}?\$(\d+)\s+rating\s+([\d.]+)/g)].map((m) => ({ index: m[1].charCodeAt(0) - 65, price: Number(m[2]), rating: Number(m[3]) }));
    const best = lamps.filter((l) => l.rating >= 4.5).sort((a, b) => a.price - b.price)[0];
    const buttons = controls(server, page).filter((c) => /button/.test(c.kind) && /add to cart/i.test(c.label));
    await run(t.click(buttons[best.index].ref));
  } else if (taskId === 'long-page') {
    let text = await open(`${base}/docs`);
    if (!/retry\.timeout/.test(text)) text = await run(t.find('retry.timeout'));
    if (process.env.BENCH_SHOW) console.log(text.slice(0, 1500));
    const m = /retry\.timeout[^\d]*(\d+)/.exec(text.replace(/\[ref=\w+\]/g, ''));
    return { log, answer: m ? m[1] : text.slice(0, 80) };
  } else if (taskId === 'app') {
    await open(`${base}/app`);
    await clickOn(/link/, /billing/i);
    await clickOn(/button/, /resolve/i);
  }
  return { log, answer: '' };
}
