// Counts requests in flight for a tab, so readiness can wait for the network to go quiet, not just the DOM.
// Pure: cdp.js feeds it from the DevTools protocol's Network events, and tests check it directly.

/** Requests that stay open for as long as the page does: they say nothing about whether it has loaded. */
const STREAM_TYPES = new Set(['EventSource', 'WebSocket', 'Ping']);
const STREAM_MIME = /^text\/event-stream\b/i;

export class Inflight {
  constructor() {
    /** @type {Set<string>} */
    this.pending = new Set();
    this.last = Date.now();
  }

  /** @param {string | number} [id] */
  start(id) {
    if (id !== undefined) this.pending.add(String(id));
    this.last = Date.now();
  }

  /** @param {string | number} [id] */
  end(id) {
    if (id !== undefined) this.pending.delete(String(id));
    this.last = Date.now();
  }

  /** Feed one DevTools protocol event. @param {string} method @param {any} params */
  event(method, params) {
    if (method === 'Network.requestWillBeSent') {
      if (!STREAM_TYPES.has(params.type)) this.start(params.requestId);
    } else if (method === 'Network.responseReceived') {
      // A stream read with fetch() only shows itself once the response arrives.
      if (STREAM_MIME.test(params.response?.mimeType ?? '')) this.end(params.requestId);
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      if (this.pending.has(String(params.requestId))) this.end(params.requestId);
    }
  }

  reset() {
    this.pending.clear();
    this.last = Date.now();
  }

  /** True once nothing is in flight and nothing new started for idleMs. @param {number} [now] @param {number} [idleMs] */
  idle(now = Date.now(), idleMs = 300) {
    return this.pending.size === 0 && now - this.last >= idleMs;
  }

  get size() {
    return this.pending.size;
  }
}
