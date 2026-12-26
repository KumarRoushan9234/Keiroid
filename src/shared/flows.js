// Flows: what an agent did once, kept as steps Keiroid repeats without an AI. Pure and tested directly: which steps are kept,
// how one reads, and the same steps as a Playwright test. Running and storing them is in main/flows.js.

/**
 * How a step finds its control again: what it is and says, which one when several say the same, and where it sits.
 * @typedef {{ role: string, name: string, nth: number, of: number, css: string, row?: string }} Spot  row: what the row or card around it says, when others are called the same.
 */
/**
 * @typedef {object} Step
 * @property {string} do       The agent tool it repeats.
 * @property {number} tab      Which of the flow's tabs, counted from 1.
 * @property {Record<string, unknown>} args  The tool's other arguments, without tab and control refs.
 * @property {Record<string, Spot>} [spots]  The control behind each ref argument.
 * @property {number} [opens]  The tab a click opened.
 */

/** Tools a flow can repeat. Anything else an agent called was for the agent: finding out, not doing. */
const STEPS = new Set(['open', 'navigate', 'click', 'type', 'choose', 'press', 'hover', 'drag', 'scroll', 'wait', 'dialog', 'account', 'handoff', 'read', 'run_js', 'upload']);
/** Steps that hand something back: only the last one of a flow is worth keeping. */
const ANSWERS = new Set(['read', 'run_js']);
const REF_ARGS = ['ref', 'from', 'to'];
export const MAX_STEPS = 200;

/** @param {string} tool */
export const isStep = (tool) => STEPS.has(tool);
/** The arguments of a call that name a control. @param {Record<string, unknown>} args @returns {string[]} */
export const refArgs = (args) => REF_ARGS.filter((k) => /^e\d+$/.test(String(args[k] ?? '')));

/** A call as a step. @param {{ tool: string, tab: number, args: Record<string, unknown>, spots?: Record<string, Spot> }} call @returns {Step} */
export function stepOf({ tool, tab, args, spots = {} }) {
  const refs = refArgs(args);
  const kept = Object.fromEntries(Object.entries(args).filter(([k, v]) => v !== undefined && !refs.includes(k) && !['tab', 'name', 'max_chars', 'background'].includes(k)));
  return { do: tool, tab, args: kept, ...(refs.length ? { spots } : {}) };
}

/** Steps worth repeating: looks in between go, the last answer stays. @param {Step[]} steps */
export function trimSteps(steps) {
  const last = steps.findLastIndex((s) => ANSWERS.has(s.do));
  return steps.filter((s, i) => !ANSWERS.has(s.do) || (i === last && i === steps.length - 1)).slice(0, MAX_STEPS);
}

const short = (/** @type {unknown} */ v, n = 60) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const named = (/** @type {Spot | undefined} */ spot) => (spot?.name ? `“${short(spot.name)}”` : spot?.role ?? 'a control');

/** A step in plain words. @param {Step} step */
export function sayStep({ do: tool, args, spots = {} }) {
  const at = named(spots.ref);
  switch (tool) {
    case 'open': return `Open ${short(args.url, 80)}`;
    case 'navigate': return ['back', 'forward', 'reload'].includes(String(args.to)) ? `Go: ${args.to}` : `Go to ${short(args.to, 80)}`;
    case 'click': return `Click ${at}`;
    case 'type': return `Type “${short(args.text)}” in ${at}${args.submit ? ' and press Enter' : ''}`;
    case 'choose': return `Choose “${short(args.option)}” in ${at}`;
    case 'press': return `Press ${args.key}`;
    case 'hover': return `Point at ${at}`;
    case 'drag': return `Drag ${named(spots.from)} to ${named(spots.to)}`;
    case 'scroll': return `Scroll ${args.direction}`;
    case 'wait': return args.text || args.selector ? `Wait ${args.gone ? 'until it is gone: ' : 'for '}“${short(args.text ?? args.selector)}”` : 'Wait for the page';
    case 'dialog': return args.accept ? 'Accept the message' : 'Dismiss the message';
    case 'account': return { login: 'Sign in', signup: 'Make an account', fill: 'Fill in your details', google: 'Sign in with Google', code: 'Fill in the code', confirm: 'Confirm the address' }[String(args.do)] ?? 'Sign in';
    case 'handoff': return `You: ${short(args.task, 80)}`;
    case 'read': return 'Read the page';
    case 'run_js': return 'Run a script';
    case 'upload': return `Choose ${short(/** @type {string[]} */ (args.files ?? []).join(', '), 80)}`;
    default: return tool;
  }
}

/** What a run found, without the wrapping agents get around page text. @param {string} output */
export const answerOf = (output) => (/<untrusted_page>\n([\s\S]*?)\n?<\/untrusted_page>/.exec(output)?.[1] ?? output).trim();

/** The sites a flow opens by address. @param {Step[]} steps @returns {string[]} */
export function sitesOf(steps) {
  const hosts = steps.flatMap((s) => {
    try { return [new URL(String(s.args.url ?? s.args.to ?? '')).host]; } catch { return []; }
  });
  return [...new Set(hosts.filter(Boolean))];
}

// ---------- Playwright ----------

const q = (/** @type {unknown} */ v) => JSON.stringify(String(v ?? ''));
const ARIA = /** @type {Record<string, string>} */ ({ link: 'link', button: 'button', checkbox: 'checkbox', radio: 'radio', textbox: 'textbox', searchbox: 'searchbox', combobox: 'combobox', tab: 'tab', menuitem: 'menuitem', option: 'option', switch: 'switch', spinbutton: 'spinbutton' });

/** @param {string} page @param {Spot | undefined} spot */
function locator(page, spot) {
  if (!spot) return `${page}.locator('body')`;
  if (!spot.name || !ARIA[spot.role]) return `${page}.locator(${q(spot.css)})`;
  return `${page}.getByRole(${q(ARIA[spot.role])}, { name: ${q(spot.name)}, exact: true })${spot.of > 1 ? `.nth(${spot.nth})` : ''}`;
}

/** @param {Step} step @returns {string[]} */
function playwrightLines(step) {
  const { args, spots = {} } = step;
  const page = step.tab === 1 ? 'page' : `page${step.tab}`;
  const at = locator(page, spots.ref);
  switch (step.do) {
    case 'open': return [...(step.tab === 1 ? [] : [`const ${page} = await page.context().newPage();`]), `await ${page}.goto(${q(args.url)});`];
    case 'navigate': return [args.to === 'back' ? `await ${page}.goBack();` : args.to === 'forward' ? `await ${page}.goForward();` : args.to === 'reload' ? `await ${page}.reload();` : `await ${page}.goto(${q(args.to)});`];
    case 'click': return step.opens
      ? [`const [page${step.opens}] = await Promise.all([${page}.waitForEvent('popup'), ${at}.click()]);`]
      : [`await ${at}.click();`];
    case 'type': return [`await ${at}.fill(${q(args.text)});`, ...(args.submit ? [`await ${at}.press('Enter');`] : [])];
    case 'choose': return [`await ${at}.selectOption({ label: ${q(args.option)} });`];
    case 'press': return [`await ${page}.keyboard.press(${q(args.key)});`];
    case 'hover': return [`await ${at}.hover();`];
    case 'drag': return [`await ${locator(page, spots.from)}.dragTo(${locator(page, spots.to)});`];
    case 'scroll': return [`await ${page}.mouse.wheel(0, ${(args.direction === 'up' ? -1 : 1) * Number(args.pixels ?? 600)});`];
    case 'wait': {
      const what = args.selector ? `${page}.locator(${q(args.selector)})` : args.text ? `${page}.getByText(${q(args.text)})` : '';
      return [what ? `await expect(${what}.first()).${args.gone ? 'toBeHidden' : 'toBeVisible'}();` : `await ${page}.waitForLoadState();`];
    }
    case 'upload': return [`await ${at}.setInputFiles(${JSON.stringify(args.files ?? [])});`];
    case 'run_js': return [`await ${page}.evaluate(${q(args.code)});`];
    case 'read': return [];
    // Playwright answers dialogs before the click that opens them, and never has your passwords.
    default: return [`// By hand: ${sayStep(step)}`];
  }
}

/** The flow as a Playwright test file. @param {string} name @param {Step[]} steps */
export function playwright(name, steps) {
  const body = steps.flatMap((s) => playwrightLines(s).map((l) => `  ${l.replace(/[\r\n]+/g, ' ')}`));
  return ["import { test, expect } from '@playwright/test';", '', `test(${q(name)}, async ({ page }) => {`, ...body, '});', ''].join('\n');
}
