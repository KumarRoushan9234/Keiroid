// What an agent waits for, drawn the same in the window's bar, the Agents panel and the small window.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from ui-preload.cjs.
import { call, h } from './dom.js';

const LOW_MS = 30_000;
const HANDOFF_MAX_MS = 15 * 60_000;
let clock = 0;

/** "sign in to GitHub" → "Sign in to GitHub". @param {string} text */
export const sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Minutes and seconds left: "2:41". @param {number} ms */
export const timeLeft = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** The line along the bottom of the bar: the share of the time still left. */
export function runDown(bar, ms, request) {
  const whole = request.until - (request.started ?? request.until - 1);
  bar.style.setProperty('--left', String(Math.min(1, Math.max(0, ms / whole))));
  bar.classList.toggle('low', ms < LOW_MS);
}

/** Allow, Always and Deny for a question. @param {any} request @param {(text: string) => void} toast */
export const answers = (request, toast) => [
  h('button', { class: 'btn primary', onclick: () => call('agents:answer', request.id, true) }, 'Allow'),
  request.site && !request.once ? h('button', { class: 'btn', title: `Always allow on ${request.site}`, onclick: () => call('agents:always', request.id).then((site) => site && toast(`Always allowed on ${site}`)) }, 'Always') : null,
  h('button', { class: 'btn', onclick: () => call('agents:answer', request.id, false) }, 'Deny'),
].filter(Boolean);

/** The bar no longer holds a handoff. @param {HTMLElement} bar */
export function stopHandoff(bar) {
  clearInterval(clock);
  delete bar.dataset.id;
}

/**
 * The handoff bar: what the agent needs, time left, a note back to it, More time, Can't, Done.
 * A sign-in code is typed in the same bar, whatever tab is open. Built once per request, then only its parts change, so what
 * is being typed survives updates.
 * @param {HTMLElement} bar @param {any} request @param {{ here: boolean, more?: HTMLElement | null }} options  here: its tab is on screen. more: a link to the others.
 */
export function drawHandoff(bar, request, { here, more = null }) {
  const code = request.kind === 'code';
  const note = () => bar.querySelector('.note');
  if (bar.dataset.id !== request.id) {
    bar.dataset.id = request.id;
    const label = code ? request.asks ?? 'Code' : 'Note for the agent';
    bar.replaceChildren(
      h('span', { class: 'hand', icon: 'handWave' }),
      h('span', { class: 'what' }, h('span', { class: 'task', title: request.action }, sentence(request.action)),
        h('span', { class: 'from' }, h('span', { class: 'who' }, request.agent), h('span', { class: 'where' }))),
      h('span', { class: 'left', role: 'timer', title: 'Time left' }),
      h('input', { class: code && !request.asks ? 'note code' : 'note', maxlength: request.asks ? 200 : code ? 20 : 500, spellcheck: false, autocomplete: 'off', placeholder: label, 'aria-label': label,
        onkeydown: (e) => { if (e.key === 'Enter' && (!code || note().value.trim())) call('agents:answer', request.id, true, note().value); } }),
      h('button', { class: 'btn more', title: 'Three more minutes', onclick: () => call('agents:extend', request.id) }, 'More time'),
      h('button', { class: 'btn', onclick: () => call('agents:answer', request.id, false, note().value) }, 'Can’t'),
      h('button', { class: 'btn primary go' }),
    );
    if (here) note().focus({ preventScroll: true });
  }
  bar.querySelector('.where').replaceChildren([request.site, request.auto ? 'continues by itself when done' : ''].filter(Boolean).map((x) => ` · ${x}`).join(''), ...(more ? [' · ', more] : []));
  const go = bar.querySelector('.go');
  go.textContent = code ? 'Fill in' : here ? 'Done' : 'Show tab';
  go.onclick = () => {
    if (!code && !here) return call('tab:activate', request.tabId);
    if (!code || note().value.trim()) call('agents:answer', request.id, true, note().value);
  };
  bar.querySelector('.more').hidden = !request.until;
  bar.querySelector('.more').disabled = request.until - request.started >= HANDOFF_MAX_MS;
  const tick = () => {
    const ms = request.until - Date.now();
    bar.querySelector('.left').textContent = request.until ? timeLeft(ms) : '';
    if (request.until) runDown(bar, ms, request);
  };
  tick();
  clearInterval(clock);
  clock = setInterval(tick, 1000);
}
