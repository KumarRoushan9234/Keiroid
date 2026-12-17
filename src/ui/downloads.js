// The Downloads panel: progress, open, show in folder, pause, cancel. Main re-sends state as downloads move,
// and the panel redraws from the list main keeps.
// @ts-nocheck: runs in the sandboxed renderer with window.keiroid from preload.cjs.
import { bytes, call, cleanError, h } from './dom.js';

/** @param {(message: string) => void} toast @param {boolean} askWhereToSave */
export function downloadsPanel(toast, askWhereToSave) {
  const list = h('div', { class: 'downloads' });
  const act = (channel, id) => call(channel, id).catch((error) => toast(cleanError(error)));
  call('downloads:list').then((items) => list.replaceChildren(...(items.length ? items.map((d) => {
    const running = d.state === 'progressing';
    const pct = d.total ? Math.min(100, Math.round((d.received / d.total) * 100)) : 0;
    const status = running
      ? `${bytes(d.received)}${d.total ? ` of ${bytes(d.total)}` : ''}${d.paused ? ' · Paused' : ''}`
      : d.state === 'completed' ? (d.exists ? bytes(d.total || d.received) : 'Deleted') : d.state === 'cancelled' ? 'Cancelled' : 'Failed';
    return h('div', { class: `download ${d.state}${d.exists ? '' : ' gone'}` },
      h('div', { class: 'name', title: d.file, onclick: () => d.state === 'completed' && d.exists && act('downloads:open', d.id) }, d.name),
      h('div', { class: 'muted status' }, status, d.private ? '  · Private' : ''),
      running ? h('div', { class: 'bar' }, h('span', { style: `width:${d.total ? pct : 30}%`, class: d.total ? '' : 'unknown' })) : null,
      h('div', { class: 'actions' },
        running ? h('button', { class: 'icon', icon: d.paused ? 'play' : 'pause', title: d.paused ? 'Resume' : 'Pause', onclick: () => act('downloads:pause', d.id) }) : null,
        running ? h('button', { class: 'icon', icon: 'x', title: 'Cancel', onclick: () => act('downloads:cancel', d.id) }) : null,
        d.state === 'completed' && d.exists ? h('button', { class: 'icon', icon: 'folder', title: 'Show in folder', onclick: () => act('downloads:show', d.id) }) : null,
        !running ? h('button', { class: 'icon', icon: 'x', title: 'Remove from list', onclick: () => act('downloads:remove', d.id) }) : null));
  }) : [h('p', { class: 'muted' }, 'No downloads')])));
  return h('div', { class: 'scroll' },
    list,
    h('div', { class: 'row' },
      h('span', {}, 'Ask where to save each file'),
      h('button', { class: `switch${askWhereToSave ? ' on' : ''}`, 'aria-pressed': String(askWhereToSave), onclick: () => call('settings:set', { askWhereToSave: !askWhereToSave }) })),
    h('button', { class: 'btn', onclick: () => call('downloads:clear') }, 'Clear list'));
}
