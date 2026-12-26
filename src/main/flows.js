// Flows: keeps what agents did as steps, repeats them without an AI, and writes down how each run went.
// A step goes through the same tool as when the agent did it, so every rule and question holds here too.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { MAX_STEPS, answerOf, cleanPlan, isStep, nextRun, sayStep, stepOf, trimSteps } from '../shared/flows.js';
import { homeOf } from '../shared/privacy.js';

/** @typedef {import('../shared/flows.js').Step} Step */
/** @typedef {{ id: string, name: string, agent: string, at: number, steps: Step[], sites: string[], plan: import('../shared/flows.js').Plan, next: number }} Flow  sites: the ones it was on when it was made; it stops anywhere else. */
/** @typedef {{ id: number, flow: string, by: string, at: number, ms: number, result: 'running' | 'ok' | 'failed' | 'stopped', note: string, output: string, done: number, of: number }} Run */
/** @typedef {{ n: number, says: string, result: 'ok' | 'failed', note: string, ms: number, shot: string }} RunStep */
/** What one connection did so far. @typedef {{ conn: string, agent: string, at: number, steps: Step[], tabs: Map<number, number>, sites: Set<string> }} Recording */
/** A run that stopped at a step, left with the agent that asked for it. @typedef {{ flow: string, n: number, tabs: Map<number, number> }} Broken */

const RUNS_KEPT = 30;
const RECORDINGS_KEPT = 10;
/** How long a control may take to show up. */
const FIND_MS = 10_000;
const FIND_EVERY_MS = 250;
const MAX_OUTPUT = 20_000;
const MAX_NAME = 60;
const TICK_MS = 20_000;
const WATCH_MS = 1000;
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

export class Flows extends EventEmitter {
  /** @param {{ db: import('node:sqlite').DatabaseSync, agents: import('./agents.js').Agents, tabs: import('./tabs.js').Tabs, memoryOf?: (tabs: number[]) => number }} deps  memoryOf: MB these tabs use. */
  constructor({ db, agents, tabs, memoryOf = () => 0 }) {
    super();
    this.db = db;
    this.agents = agents;
    this.tabs = tabs;
    this.memoryOf = memoryOf;
    /** @type {Map<string, Broken>} by connection */
    this.broken = new Map();
    /** @type {Map<string, Recording>} */
    this.recordings = new Map();
    /** Runs going on now, by flow. @type {Map<string, ReturnType<Flows['controls']>>} */
    this.active = new Map();
    /** Goes up on every change, so a page showing flows knows to look again. */
    this.rev = 0;
    db.exec(`
      CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, agent TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, steps TEXT NOT NULL,
        sites TEXT NOT NULL DEFAULT '[]', plan TEXT NOT NULL DEFAULT '{}', next INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS flow_runs (id INTEGER PRIMARY KEY, flow TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER NOT NULL DEFAULT 0, result TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '', output TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS flow_runs_flow ON flow_runs(flow, id);
      CREATE TABLE IF NOT EXISTS flow_steps (run INTEGER NOT NULL, n INTEGER NOT NULL, says TEXT NOT NULL, result TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', ms INTEGER NOT NULL, shot TEXT NOT NULL DEFAULT '', PRIMARY KEY (run, n));
    `);
    // Keiroid closed in the middle of these.
    db.prepare("UPDATE flow_runs SET result = 'stopped', note = 'Keiroid was closed' WHERE result = 'running'").run();
    agents.on('did', (/** @type {any} */ did) => this.note(did));
  }

  changed() {
    this.rev++;
    this.emit('change');
  }

  // ---------- recording ----------

  /** An agent did something: keep it as a step. @param {{ conn: string, agent: string, tool: string, tab?: number, url: string, mine: boolean, args: Record<string, unknown>, spots: Record<string, import('../shared/flows.js').Spot> }} did */
  note({ conn, agent, tool, tab, url, mine, args, spots }) {
    if (!isStep(tool) || tab === undefined) return;
    let rec = this.recordings.get(conn);
    if (!rec) {
      rec = { conn, agent, at: Date.now(), steps: [], tabs: new Map(), sites: new Set() };
      this.recordings.set(conn, rec);
      if (this.recordings.size > RECORDINGS_KEPT) this.recordings.delete(/** @type {string} */ (this.recordings.keys().next().value));
    }
    if (rec.steps.length >= MAX_STEPS) return;
    if (tool !== 'open' && !rec.tabs.has(tab)) {
      // A tab the user had open: a run opens that page itself, with their sign-in when it was their own tab.
      rec.steps.push({ do: 'open', tab: rec.tabs.size + 1, args: { url, ...(mine ? { signed_in: true } : {}) } });
      rec.tabs.set(tab, rec.tabs.size + 1);
    }
    if (tool === 'open' && !rec.tabs.has(tab)) rec.tabs.set(tab, rec.tabs.size + 1);
    const step = stepOf({ tool, tab: /** @type {number} */ (rec.tabs.get(tab)), args, spots });
    const opened = this.newTabs(conn, rec.tabs)[0];
    if (opened !== undefined) {
      rec.tabs.set(opened, rec.tabs.size + 1);
      step.opens = rec.tabs.size;
    }
    rec.steps.push(step);
    for (const id of rec.tabs.keys()) { const t = this.tabs.get(id); if (t && !t.wc.isDestroyed()) rec.sites.add(homeOf(t.wc.getURL())); }
    rec.sites.add(homeOf(url));
    rec.at = Date.now();
    this.changed();
  }

  /** Tabs of a connection that aren't in the map yet: a click opened them. @param {string} conn @param {Map<number, number>} known */
  newTabs(conn, known) {
    return [...this.tabs.all.values()].filter((t) => t.agentId === conn && t.opener !== null && known.has(t.opener) && !known.has(t.id)).map((t) => t.id);
  }

  /** What agents did lately and nobody has saved, newest first. */
  recent() {
    return [...this.recordings.values()].map((r) => ({ conn: r.conn, agent: r.agent, at: r.at, steps: trimSteps(r.steps).map(sayStep) })).filter((r) => r.steps.length > 1).sort((a, b) => b.at - a.at);
  }

  // ---------- flows ----------

  /** @param {Record<string, unknown>} r @returns {Flow} */
  flowOf(r) {
    return { id: String(r.id), name: String(r.name), agent: String(r.agent), at: Number(r.at), steps: JSON.parse(String(r.steps)), sites: JSON.parse(String(r.sites)), plan: cleanPlan(JSON.parse(String(r.plan))), next: Number(r.next) };
  }

  /** @returns {Flow[]} */
  list() {
    return this.db.prepare('SELECT * FROM flows ORDER BY name COLLATE NOCASE').all().map((r) => this.flowOf(r));
  }

  /** By id or by name. @param {string} id @returns {Flow} */
  get(id) {
    const r = this.db.prepare('SELECT * FROM flows WHERE id = ? OR name = ? COLLATE NOCASE').get(id, id);
    if (!r) throw new Error(`No flow called "${id}".`);
    return this.flowOf(r);
  }

  /**
   * Save what a connection did as a flow; the same name again replaces its steps.
   * @param {{ conn: string, name: string, keep?: number[] }} what  keep: only these steps, counted from 1.
   */
  save({ conn, name, keep }) {
    const rec = this.recordings.get(conn);
    const steps = rec ? trimSteps(rec.steps) : [];
    const kept = keep?.length ? steps.filter((_, i) => keep.includes(i + 1)) : steps;
    if (!rec || !kept.length) throw new Error('Nothing to save yet: no steps were taken.');
    if (kept[0].do !== 'open') throw new Error('A flow starts by opening a page: keep the first step.');
    const label = this.cleanName(name);
    const same = this.db.prepare('SELECT id FROM flows WHERE name = ? COLLATE NOCASE').get(label);
    const id = same ? String(same.id) : crypto.randomUUID();
    this.db.prepare('INSERT INTO flows (id, name, agent, at, steps, sites) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET steps = excluded.steps, sites = excluded.sites, agent = excluded.agent, at = excluded.at')
      .run(id, label, rec.agent, Date.now(), JSON.stringify(kept), JSON.stringify([...rec.sites].filter(Boolean)));
    this.recordings.delete(conn);
    this.changed();
    return this.get(id);
  }

  /** @param {string} name */
  cleanName(name) {
    const label = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (!label) throw new Error('Give the flow a name.');
    return label;
  }

  /** @param {string} id @param {string} name */
  rename(id, name) {
    const label = this.cleanName(name);
    if (this.db.prepare('SELECT 1 FROM flows WHERE name = ? COLLATE NOCASE AND id <> ?').get(label, id)) throw new Error(`There is already a flow called "${label}".`);
    this.db.prepare('UPDATE flows SET name = ? WHERE id = ?').run(label, id);
    this.changed();
  }

  /** @param {string} id */
  remove(id) {
    this.stop(id);
    this.db.prepare('DELETE FROM flow_steps WHERE run IN (SELECT id FROM flow_runs WHERE flow = ?)').run(id);
    this.db.prepare('DELETE FROM flow_runs WHERE flow = ?').run(id);
    this.db.prepare('DELETE FROM flows WHERE id = ?').run(id);
    this.changed();
  }

  // ---------- schedules ----------

  /** @param {string} id @param {unknown} changes */
  plan(id, changes) {
    const flow = this.get(id);
    const plan = cleanPlan(changes, flow.plan);
    const same = plan.every === flow.plan.every && plan.at === flow.plan.at && plan.day === flow.plan.day;
    this.db.prepare('UPDATE flows SET plan = ?, next = ? WHERE id = ?').run(JSON.stringify(plan), same ? flow.next : nextRun(plan, Date.now()), flow.id);
    this.changed();
  }

  /** Whether any flow runs by itself: Keiroid then stays in the tray when its window closes. */
  get scheduled() {
    return Boolean(this.db.prepare('SELECT 1 FROM flows WHERE next > 0').get());
  }

  /** Look for flows that are due, from now on. */
  start() {
    const timer = setInterval(() => void this.tick(), TICK_MS);
    return () => clearInterval(timer);
  }

  /** Run what is due, one at a time. One that was missed while Keiroid was closed runs once now, not once per time missed. */
  async tick(now = Date.now()) {
    if (this.ticking || this.agents.paused) return;
    this.ticking = true;
    try {
      const due = this.db.prepare('SELECT * FROM flows WHERE next > 0 AND next <= ? ORDER BY next').all(now).map((r) => this.flowOf(r));
      for (const flow of due) {
        // Next time first: a run that brings Keiroid down must not start again and again.
        this.db.prepare('UPDATE flows SET next = ? WHERE id = ?').run(nextRun(flow.plan, now), flow.id);
        if (this.active.has(flow.id)) continue;
        const before = this.runs(flow.id).find((r) => r.result === 'ok');
        const run = await this.run(flow.id, { by: 'Schedule' });
        const changed = run.result === 'ok' && Boolean(before) && answerOf(before?.output ?? '') !== answerOf(run.output);
        this.emit('scheduled', flow, run, changed);
      }
    } catch (error) {
      console.error('A scheduled flow failed:', error);
    } finally {
      this.ticking = false;
    }
  }

  // ---------- runs ----------

  /** @param {Record<string, unknown>} r @returns {Run} */
  runOf(r) {
    return { id: Number(r.id), flow: String(r.flow), by: String(r.by), at: Number(r.at), ms: Number(r.ms), result: /** @type {Run['result']} */ (r.result), note: String(r.note), output: String(r.output), done: Number(r.done), of: Number(r.steps) };
  }

  /** A flow's runs, newest first. @param {string} flow @param {number} [limit] */
  runs(flow, limit = RUNS_KEPT) {
    return this.db.prepare('SELECT * FROM flow_runs WHERE flow = ? ORDER BY id DESC LIMIT ?').all(flow, limit).map((r) => this.runOf(r));
  }

  /** How each step of a run went. @param {number} run @returns {RunStep[]} */
  steps(run) {
    return this.db.prepare('SELECT * FROM flow_steps WHERE run = ? ORDER BY n').all(run)
      .map((r) => ({ n: Number(r.n), says: String(r.says), result: /** @type {RunStep['result']} */ (r.result), note: String(r.note), ms: Number(r.ms), shot: String(r.shot) }));
  }

  /** @param {string} flow */
  stop(flow) {
    const now = this.active.get(flow);
    now?.end('');
  }

  /** What stops a run: the user, or a limit (`why`). @param {number} run */
  controls(run) {
    /** @type {(said: { error: boolean, text: string }) => void} */
    let tell = () => {};
    /** @type {Promise<{ error: boolean, text: string }>} */
    const stopped = new Promise((resolve) => { tell = resolve; });
    const control = { run, stop: false, why: '', stopped, end: (/** @type {string} */ why) => {
      if (control.stop) return;
      control.stop = true;
      control.why = why;
      tell({ error: true, text: why || 'You stopped it' });
    } };
    return control;
  }

  /** Holds a run to its time and memory. @param {Flow} flow @param {ReturnType<Flows['controls']>} control @param {Map<number, number>} tabs @param {number} started */
  watch(flow, control, tabs, started) {
    const { minutes, memory } = flow.plan;
    return setInterval(() => {
      if (Date.now() - started > minutes * 60_000) control.end(`It took longer than ${minutes} minutes.`);
      else if (memory && this.memoryOf([...tabs.values()]) > memory) control.end(`Its pages used more than ${memory} MB.`);
    }, WATCH_MS);
  }

  /** The site a run strayed to, or ''. @param {Flow} flow @param {Map<number, number>} tabs */
  away(flow, tabs) {
    for (const id of tabs.values()) {
      const t = this.tabs.get(id);
      const home = t && !t.wc.isDestroyed() ? homeOf(t.wc.getURL()) : '';
      if (home && !flow.sites.includes(home)) return home;
    }
    return '';
  }

  // ---------- fixing ----------

  /** After a run an agent asked for: a step that failed leaves it the tabs, to do that step itself and call fix(). @param {Flow} flow @param {string} conn @param {Broken | null} broken */
  leave(flow, conn, broken) {
    this.broken.delete(conn);
    if (!broken) return;
    for (const tab of broken.tabs.values()) this.agents.give(tab, conn);
    this.broken.set(conn, broken);
    this.recordings.set(conn, { conn, agent: flow.agent, at: Date.now(), steps: [], tabs: new Map([...broken.tabs].map(([n, id]) => [id, n])), sites: new Set() });
  }

  /** The agent did the failed step its own way: that takes the step's place, and the rest runs. @param {string} conn @param {{ by: string, restricted: boolean }} who */
  async fix(conn, who) {
    const broken = this.broken.get(conn);
    if (!broken) throw new Error('No flow is waiting for a fix. Run it first.');
    const flow = this.get(broken.flow);
    const rec = this.recordings.get(conn);
    const answers = ['read', 'run_js'].includes(flow.steps[broken.n]?.do);
    const did = (rec?.steps ?? []).filter((s) => answers || !['read', 'run_js'].includes(s.do));
    if (!rec || !did.length) throw new Error('Do the step first, in the tab the run left you.');
    const steps = [...flow.steps.slice(0, broken.n), ...did, ...flow.steps.slice(broken.n + 1)].slice(0, MAX_STEPS);
    this.db.prepare('UPDATE flows SET steps = ?, sites = ? WHERE id = ?').run(JSON.stringify(steps), JSON.stringify([...new Set([...flow.sites, ...rec.sites])].filter(Boolean)), flow.id);
    const tabs = new Map([...rec.tabs].map(([id, n]) => [n, id]));
    this.recordings.delete(conn);
    this.broken.delete(conn);
    return this.run(flow.id, { ...who, conn, after: { flow: flow.id, n: broken.n + did.length, tabs } });
  }

  /**
   * Repeat a flow, step by step, in new agent tabs.
   * @param {string} id @param {{ by: string, restricted?: boolean, conn?: string, after?: Broken }} who  by: You, Schedule, or the agent that asked;
   *   conn: its connection, which gets the tabs when a step fails. after: go on from a step it fixed.
   * @returns {Promise<Run>}
   */
  async run(id, { by, restricted = false, conn, after }) {
    const flow = this.get(id);
    if (this.active.has(flow.id)) throw new Error(`"${flow.name}" is already running.`);
    const started = Date.now();
    const run = Number(this.db.prepare("INSERT INTO flow_runs (flow, by, at, result, steps) VALUES (?, ?, ?, 'running', ?)").run(flow.id, by, started, flow.steps.length).lastInsertRowid);
    const control = this.controls(run);
    this.active.set(flow.id, control);
    this.changed();
    const hands = this.agents.hands(flow.name, { restricted });
    /** @type {Map<number, number>} the flow's tab number → tab id */
    const tabs = new Map(after?.tabs);
    for (const tab of tabs.values()) this.agents.give(tab, hands.conn);
    const watch = this.watch(flow, control, tabs, started);
    /** @type {Run['result']} */
    let result = 'ok';
    let note = '';
    let output = '';
    let done = after?.n ?? 0;
    try {
      for (const [i, step] of flow.steps.entries()) {
        if (i < (after?.n ?? 0)) continue;
        if (control.stop || this.agents.paused) { result = control.why ? 'failed' : 'stopped'; note = control.why || (control.stop ? 'You stopped it' : 'Agents are paused'); break; }
        const at = Date.now();
        const said = await Promise.race([control.stopped, this.step(hands, step, tabs).catch((error) => ({ error: true, text: error instanceof Error ? error.message : String(error) }))]);
        const away = said.error ? '' : this.away(flow, tabs);
        if (away) Object.assign(said, { error: true, text: `It went to ${away}, a site this flow was not made on.` });
        if (!said.error && (step.do === 'read' || step.do === 'run_js')) output = said.text.slice(0, MAX_OUTPUT);
        const why = said.error ? said.text.trim().split('\n')[0].slice(0, 300) : '';
        const tab = tabs.get(step.tab);
        const shot = tab === undefined ? '' : await this.agents.picture(tab);
        this.db.prepare('INSERT INTO flow_steps (run, n, says, result, note, ms, shot) VALUES (?, ?, ?, ?, ?, ?, ?)').run(run, i + 1, sayStep(step), said.error ? 'failed' : 'ok', why, Date.now() - at, shot);
        if (said.error) { result = control.stop && !control.why ? 'stopped' : 'failed'; note = why; break; }
        done = i + 1;
        this.db.prepare('UPDATE flow_runs SET done = ? WHERE id = ?').run(done, run);
        this.changed();
      }
    } finally {
      clearInterval(watch);
      this.db.prepare('UPDATE flow_runs SET result = ?, note = ?, output = ?, done = ?, ms = ? WHERE id = ?').run(result, note, output, done, Date.now() - started, run);
      this.active.delete(flow.id);
      hands.done();
      if (conn) this.leave(flow, conn, result === 'failed' && !control.why ? { flow: flow.id, n: done, tabs } : null);
      // Its tabs are no longer needed; after a failure they stay a moment, to look at.
      if (result === 'ok') for (const tab of tabs.values()) if (this.tabs.get(tab)?.agentId === hands.conn) this.tabs.close(tab);
      this.db.prepare('DELETE FROM flow_steps WHERE run IN (SELECT id FROM flow_runs WHERE flow = ? ORDER BY id DESC LIMIT -1 OFFSET ?)').run(flow.id, RUNS_KEPT);
      this.db.prepare('DELETE FROM flow_runs WHERE flow = ? AND id NOT IN (SELECT id FROM flow_runs WHERE flow = ? ORDER BY id DESC LIMIT ?)').run(flow.id, flow.id, RUNS_KEPT);
      this.changed();
    }
    const ended = this.runOf(/** @type {Record<string, unknown>} */ (this.db.prepare('SELECT * FROM flow_runs WHERE id = ?').get(run)));
    this.emit('ran', flow, ended);
    return ended;
  }

  /** @param {ReturnType<import('./agents.js').Agents['hands']>} hands @param {Step} step @param {Map<number, number>} tabs @returns {Promise<{ error: boolean, text: string }>} */
  async step(hands, step, tabs) {
    if (step.do === 'open') {
      const said = await hands.call('open', { ...step.args });
      const id = /^Tab (\d+)/.exec(said.text)?.[1];
      if (id) tabs.set(step.tab, Number(id));
      return said;
    }
    const tab = tabs.get(step.tab);
    if (tab === undefined) return { error: true, text: 'The tab this step works in did not open.' };
    /** @type {Record<string, string>} */
    const refs = {};
    for (const [arg, spot] of Object.entries(step.spots ?? {})) {
      let ref = '';
      for (const until = Date.now() + FIND_MS; !ref && Date.now() < until; ref || await sleep(FIND_EVERY_MS)) ref = await hands.find(tab, spot);
      if (!ref) return { error: true, text: `Could not find ${spot.name ? `“${spot.name}”` : 'the control'} on the page.` };
      refs[arg] = ref;
    }
    const said = await hands.call(step.do, { ...step.args, ...refs, tab });
    if (step.opens !== undefined) {
      const known = new Map([...tabs].map(([n, id]) => [id, n]));
      for (const until = Date.now() + FIND_MS; Date.now() < until; await sleep(FIND_EVERY_MS)) {
        const [opened] = this.newTabs(hands.conn, known);
        if (opened !== undefined) { tabs.set(step.opens, opened); break; }
      }
    }
    return said;
  }
}
