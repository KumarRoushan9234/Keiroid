// An Ask conversation: how agent events build it, and how it is shown. Pure: main saves it, the UI draws it.

/** @typedef {{ kind: 'user' | 'assistant' | 'error', text: string } | { kind: 'tool', id: string, name: string, detail: string, ok?: boolean }} ChatItem */
/** @typedef {{ id: string, title: string, runner: string, at: number, items: ChatItem[], session?: string }} Chat */

export const MAX_ITEMS = 400;
const MAX_TEXT = 40_000;

/** Add one agent event to a conversation. @param {ChatItem[]} items @param {any} event @returns {ChatItem[]} */
export function applyEvent(items, event) {
  const last = items[items.length - 1];
  if (event.type === 'user') return [...items, /** @type {const} */ ({ kind: 'user', text: String(event.text).slice(0, MAX_TEXT) })].slice(-MAX_ITEMS);
  if (event.type === 'text') {
    if (last?.kind === 'assistant') return [...items.slice(0, -1), { kind: 'assistant', text: (last.text + event.text).slice(0, MAX_TEXT) }];
    return [...items, /** @type {const} */ ({ kind: 'assistant', text: String(event.text).replace(/^\n+/, '') })].slice(-MAX_ITEMS);
  }
  if (event.type === 'tool') return [...items, /** @type {const} */ ({ kind: 'tool', id: event.id, name: event.name, detail: event.detail })].slice(-MAX_ITEMS);
  if (event.type === 'tool-done') return items.map((i) => (i.kind === 'tool' && i.id === event.id ? { ...i, ok: event.ok } : i));
  if (event.type === 'error') return [...items, /** @type {const} */ ({ kind: 'error', text: String(event.message).slice(0, 2000) })].slice(-MAX_ITEMS);
  return items;
}

/**
 * One block per question: the working steps (tool calls and what the agent said between them) apart from the answer,
 * which is whatever it said after its last tool call.
 * @param {ChatItem[]} items
 * @returns {{ user: string, steps: ChatItem[], answer: string, errors: string[] }[]}
 */
export function turns(items) {
  /** @type {{ user: string, rest: ChatItem[] }[]} */
  const groups = [];
  for (const item of items) {
    if (item.kind === 'user') groups.push({ user: item.text, rest: [] });
    else {
      if (!groups.length) groups.push({ user: '', rest: [] });
      groups[groups.length - 1].rest.push(item);
    }
  }
  return groups.map(({ user, rest }) => {
    const work = rest.filter((i) => i.kind !== 'error');
    const lastTool = work.findLastIndex((i) => i.kind === 'tool');
    return {
      user,
      steps: work.slice(0, lastTool + 1),
      answer: work.slice(lastTool + 1).map((i) => (i.kind === 'assistant' ? i.text : '')).join('\n\n').trim(),
      errors: rest.flatMap((i) => (i.kind === 'error' ? [i.text] : [])),
    };
  });
}

/** The agent tab a tool call named, so the panel can show it. @param {string} detail */
export const tabOf = (detail) => Number(/(?:^| )tab=(\d+)/.exec(detail)?.[1]) || 0;

/** A conversation's name in the history: its first question. @param {ChatItem[]} items */
export function chatTitle(items) {
  const first = items.find((i) => i.kind === 'user');
  return first && 'text' in first ? first.text.replace(/\s+/g, ' ').trim().slice(0, 80) : 'New chat';
}
