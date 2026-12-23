// The Ask sidebar: a chat with the picked agent, its history, and the tools around the question box.
// The main process owns the chats (they keep running when this is closed); this only draws them.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { applyEvent, tabOf, turns } from '../shared/chat.js';
import { call, h } from './dom.js';
import { markdown } from './markdown.js';

let ai = null;
let view = 'chat';
let withPage = true;
let parts = null;
let pending = false;
let toast = () => {};
/** Which "steps" blocks the user opened, as `chat:turn`: they stay open across redraws. */
const opened = new Set();
const cleanError = (error) => String(error.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const at = (event) => {
  const r = event.currentTarget.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.bottom + 4) };
};
const iconButton = (icon, title, onclick, extra = '') => h('button', { class: `icon${extra}`, title, 'aria-label': title, icon, onclick });

function stepRow(item) {
  if (item.kind !== 'tool') return h('div', { class: 'step-note' }, item.text);
  const tab = tabOf(item.detail);
  return h('div', { class: `step-row${item.ok === undefined ? '' : item.ok ? ' ok' : ' failed'}` },
    h('b', {}, item.name), h('span', { title: item.detail }, item.detail),
    tab ? h('button', { class: 'step-show', onclick: () => call('tab:activate', tab) }, 'Show') : null);
}

/** One question and what came of it: the working steps folded away, the answer in full. */
function turnBlock(turn, index, running) {
  const key = `${ai.chat.id}:${index}`;
  const tools = turn.steps.filter((i) => i.kind === 'tool');
  const last = tools[tools.length - 1];
  const tab = tools.map((i) => tabOf(i.detail)).findLast((n) => n);
  const steps = tools.length
    ? h('details', { class: 'steps', open: opened.has(key), ontoggle: (e) => (e.target.open ? opened.add(key) : opened.delete(key)) },
      h('summary', {}, h('span', { icon: 'chevron' }), running && !turn.answer ? `Working: ${last.name}` : `${tools.length} step${tools.length === 1 ? '' : 's'}`),
      ...turn.steps.map(stepRow))
    : null;
  return [
    turn.user ? h('div', { class: 'msg user' }, turn.user) : null,
    steps,
    turn.answer ? h('div', { class: 'msg assistant' }, ...markdown(turn.answer)) : null,
    ...turn.errors.map((text) => h('div', { class: 'msg error' }, text)),
    running && !turn.answer && !tools.length ? h('div', { class: 'step-note' }, 'Thinking…') : null,
    turn.answer && !running
      ? h('div', { class: 'after' },
        iconButton('copy', 'Copy answer', () => navigator.clipboard.writeText(turn.answer).then(() => toast('Copied'))),
        tab ? h('button', { class: 'btn', onclick: () => call('tab:activate', tab) }, 'Show page') : null)
      : null,
  ];
}

function historyList() {
  if (!ai.chats.length) return [h('div', { class: 'step-note' }, 'No chats yet')];
  return ai.chats.map((c) => h('div', { class: `item${c.id === ai.chat.id ? ' on' : ''}` },
    h('button', { class: 'text', onclick: () => { view = 'chat'; call('ai:open', c.id); } },
      h('div', { class: 'name' }, c.title),
      h('div', { class: 'small muted' }, c.running ? 'Working…' : new Date(c.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))),
    iconButton('trash', 'Delete chat', () => call('ai:delete', c.id))));
}

function draw() {
  pending = false;
  if (!parts || !ai) return;
  const { list, agent, history, go, chatButton } = parts;
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  agent.textContent = ai.agent;
  chatButton.hidden = view !== 'history';
  history.classList.toggle('active', view === 'history');
  list.className = view === 'history' ? 'list' : '';
  list.replaceChildren(...(view === 'history'
    ? historyList()
    : turns(ai.chat.items).flatMap((turn, i, all) => turnBlock(turn, i, ai.chat.running && i === all.length - 1)).filter(Boolean)));
  go.textContent = ai.chat.running ? 'Stop' : 'Send';
  go.classList.toggle('primary', !ai.chat.running);
  if (view === 'chat' && atEnd) list.scrollTop = list.scrollHeight;
}

/** Redraw at most once a frame: answers arrive a few characters at a time. */
function redraw() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(draw);
}

window.keiroid.on('ai:event', (chat, event) => {
  if (!ai || chat !== ai.chat.id) return;
  ai.chat.items = applyEvent(ai.chat.items, event);
  redraw();
});
window.keiroid.on('ai:changed', (next) => {
  ai = next;
  redraw();
});

export function askPanel(notify) {
  toast = notify;
  const agent = h('span', { class: 'agent-name' });
  const picker = h('button', { class: 'picker', title: 'Agent and model', onclick: (e) => call('ai:picker', at(e)) }, agent, h('span', { icon: 'chevron' }));
  const history = iconButton('history', 'History', () => { view = view === 'history' ? 'chat' : 'history'; redraw(); });
  const chatButton = iconButton('back', 'Back to chat', () => { view = 'chat'; redraw(); });
  const list = h('div', { id: 'chat' });
  const input = h('textarea', { rows: 2, placeholder: 'Ask or give a task', 'aria-label': 'Question' });
  const send = async () => {
    const task = input.value.trim();
    if (!task || ai?.chat.running) return;
    input.value = '';
    view = 'chat';
    try {
      await call('ai:ask', task, withPage);
    } catch (error) {
      input.value = task;
      toast(cleanError(error), 'error');
    }
  };
  input.onkeydown = (e) => {
    // Enter also accepts a word in an input method (Hindi, Japanese…): that is not "send".
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  };
  const go = h('button', { class: 'btn send', onclick: () => (ai?.chat.running ? call('ai:stop') : send()) }, 'Send');
  const page = h('button', { class: `chip${withPage ? ' on' : ''}`, 'aria-pressed': String(withPage), title: 'Send the page you are on', onclick: () => {
    withPage = !withPage;
    page.classList.toggle('on', withPage);
    page.setAttribute('aria-pressed', String(withPage));
  } }, 'This page');
  const mic = iconButton('mic', 'Speak (Windows voice typing)', () => { input.focus(); call('ai:voice'); });
  parts = { list, agent, history, go, chatButton };
  const loadState = () => call('ai:state').then((state) => { ai = state; mic.hidden = !state.voice; redraw(); }).catch((error) => {
    list.replaceChildren(h('div', { class: 'msg error' }, cleanError(error),
      h('div', { class: 'after' }, h('button', { class: 'btn', onclick: () => { list.replaceChildren(h('div', { class: 'step-note' }, 'Loading…')); loadState(); } }, 'Try again'))));
  });
  loadState();
  const attempt = (run, failed) => async () => {
    try { toast(await run()); } catch (error) { toast(failed ?? cleanError(error), 'error'); }
  };
  setTimeout(() => input.focus(), 0);
  return h('div', { class: 'ask' },
    h('header', {}, chatButton, picker, h('span', { class: 'spacer' }),
      history,
      iconButton('plus', 'New chat', () => { view = 'chat'; call('ai:new'); input.focus(); }),
      iconButton('layout', 'Layout', (e) => call('ai:layout', at(e))),
      iconButton('x', 'Close (Ctrl+J)', () => call('panel', ''))),
    list,
    h('div', { class: 'composer' }, input,
      h('div', { class: 'row' }, page, mic,
        iconButton('copy', 'Copy page as Markdown', attempt(async () => { await call('context:copy', false); return 'Copied page as markdown'; }, 'This page can’t be copied')),
        iconButton('tabs', 'Copy all tabs', attempt(() => call('context:copy', true), 'Could not copy tabs')),
        iconButton('database', 'Save page to KeiroLake', attempt(async () => `Saved “${await call('lake:save')}” to KeiroLake`)),
        h('span', { class: 'spacer' }), go)));
}
