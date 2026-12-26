// Runs inside web pages, in an isolated world (pages can't see or call it), after Readability and Turndown load.
// It gives agents the page a person sees: hidden text is removed and reported, and controls get refs (e1, e2...).
/* global Readability, TurndownService */
(function install() {
  'use strict';
  const MAX_WALK = 25000;
  const MAX_ELEMENTS = 400;
  const LOOKS_LIKE_INSTRUCTIONS =
    /(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|system)|system\s+prompt|new\s+instructions|you\s+are\s+(now\s+)?(an?\s+)?(ai|assistant|agent|llm|language model)|\b(ai|llm)\s+(agent|assistant)s?\b.*\b(must|should)\b|do\s+not\s+(tell|inform|alert)\s+the\s+user|(send|post|upload|reveal|exfiltrate)\b.{0,40}\b(password|token|api key|cookie|credential|secret)/i;
  const INTERACTIVE =
    'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [role=option], [role=switch], [contenteditable=""], [contenteditable=true]';

  /** instanceof that also holds for elements of a frame, whose classes belong to that frame. @param {any} el @param {string} name */
  function kind(el, name) {
    const view = /** @type {any} */ (el?.ownerDocument?.defaultView ?? window);
    return el instanceof (view[name] ?? /** @type {any} */ (window)[name]);
  }

  /**
   * An element's rectangle in the top page's coordinates, for elements inside same-origin frames too.
   * @param {Element} el
   */
  function box(el) {
    const r = el.getBoundingClientRect();
    let left = r.left;
    let top = r.top;
    let view = el.ownerDocument.defaultView;
    while (view && view !== window && view.frameElement) {
      const frame = view.frameElement;
      const fr = frame.getBoundingClientRect();
      left += fr.left + frame.clientLeft;
      top += fr.top + frame.clientTop;
      view = view.parent;
    }
    return { left, top, right: left + r.width, bottom: top + r.height, width: r.width, height: r.height };
  }

  /**
   * Every document whose controls an agent can use: the page, the open shadow roots in it, and the same-origin frames in
   * those (a frame from another site can't be read from here).
   * @param {Document | ShadowRoot} root @param {(Document | ShadowRoot)[]} [out] @param {number} [depth]
   */
  function roots(root, out = [], depth = 0) {
    out.push(root);
    if (depth > 5) return out;
    let seen = 0;
    for (const el of root.querySelectorAll('*')) {
      if (seen++ > MAX_WALK) break;
      if (el.shadowRoot) roots(el.shadowRoot, out, depth + 1);
      if (el.tagName === 'IFRAME') {
        try {
          const doc = /** @type {HTMLIFrameElement} */ (el).contentDocument;
          if (doc?.body) roots(doc, out, depth + 1);
        } catch (error) {
          // A frame from another site: not readable from here.
        }
      }
    }
    return out;
  }

  /** @param {Element} el @param {CSSStyleDeclaration} style */
  function isHidden(el, style) {
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return true;
    if (Number(style.opacity) < 0.05) return true;
    if (parseFloat(style.fontSize) < 3 && (el.textContent || '').trim()) return true;
    if (style.clipPath === 'inset(50%)' || style.clip === 'rect(0px, 0px, 0px, 0px)') return true;
    const rect = el.getBoundingClientRect();
    if (rect.right + scrollX < -200 || rect.bottom + scrollY < -200) return true;
    if (style.overflow === 'hidden' && rect.width <= 1 && rect.height <= 1 && (el.textContent || '').trim()) return true;
    const bg = style.backgroundColor;
    if (bg && bg === style.color && !bg.startsWith('rgba') && (el.textContent || '').trim()) return true;
    return false;
  }

  /** Mark everything a person can't see. Returns warnings for hidden text that reads like instructions to an AI. */
  function markHidden() {
    document.querySelectorAll('[data-keiroid-hidden]').forEach((el) => el.removeAttribute('data-keiroid-hidden'));
    const warnings = [];
    let hiddenCount = 0;
    let walked = 0;
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node && walked++ < MAX_WALK) {
      const el = /** @type {Element} */ (node);
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName)) {
        node = nextOutside(walker, el);
        continue;
      }
      if (isHidden(el, getComputedStyle(el))) {
        el.setAttribute('data-keiroid-hidden', '');
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (text) {
          hiddenCount++;
          if (LOOKS_LIKE_INSTRUCTIONS.test(text)) warnings.push(text.slice(0, 200));
        }
        node = nextOutside(walker, el);
        continue;
      }
      node = walker.nextNode();
    }
    return { warnings, hiddenCount };
  }

  /** @param {TreeWalker} walker @param {Element} el */
  function nextOutside(walker, el) {
    let next = walker.nextSibling();
    let parent = el;
    while (!next && parent.parentElement) {
      walker.currentNode = parent.parentElement;
      parent = parent.parentElement;
      next = walker.nextSibling();
    }
    return next;
  }

  /** @param {Element} el */
  function isProtected(el) {
    return /** @type {any} */ (window).__keiroSecrets.isSecret(el);
  }

  /** @param {Element} el */
  function labelOf(el) {
    const aria = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    const html = /** @type {HTMLElement} */ (el);
    const text = (html.innerText || '').replace(/\s+/g, ' ').trim();
    const placeholder = el.getAttribute('placeholder') || '';
    // The browser knows every label of a control: for= or wrapping it.
    const labelFor = /** @type {HTMLInputElement} */ (el).labels?.[0]?.textContent?.replace(/\s+/g, ' ').trim() || '';
    return (aria || text || labelFor || placeholder || el.getAttribute('name') || '').slice(0, 80);
  }

  /** Everything a control says about itself: a button can show one thing and be named another. @param {Element} el */
  function says(el) {
    const { value, type } = /** @type {HTMLInputElement} */ (el);
    const shown = el.tagName === 'INPUT' && ['submit', 'button', 'image'].includes(type) ? value || el.getAttribute('alt') || '' : '';
    return [shown, /** @type {HTMLElement} */ (el).innerText || '', el.getAttribute('aria-label') || '', el.getAttribute('title') || ''].map((s) => s.replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean);
  }

  /** The focused element. Focus inside a shadow root or a frame shows as its host here: follow it down to the field itself. */
  function focused() {
    let el = document.activeElement;
    for (let depth = 0; el && depth < 10; depth++) {
      let inner = el.shadowRoot?.activeElement ?? null;
      try { inner ??= /** @type {any} */ (el).contentDocument?.activeElement ?? null; } catch (error) { /* another site's frame */ }
      if (!inner) break;
      el = inner;
    }
    return el;
  }

  /** @param {Element} el @param {string} ref */
  function describe(el, ref) {
    const label = JSON.stringify(labelOf(el));
    const tag = el.tagName.toLowerCase();
    if (isProtected(el)) return `[${ref}] protected field ${label} (only the user fills this)`;
    if (tag === 'a') return `[${ref}] link ${label} -> ${/** @type {HTMLAnchorElement} */ (el).href.slice(0, 200)}`;
    if (kind(el, 'HTMLInputElement')) {
      if (el.type === 'checkbox' || el.type === 'radio') return `[${ref}] ${el.type} ${label}${el.checked ? ' (checked)' : ''}`;
      if (['submit', 'button', 'reset'].includes(el.type)) return `[${ref}] button ${JSON.stringify(el.value || labelOf(el))}`;
      const value = el.value ? ` value=${JSON.stringify(el.value.slice(0, 60))}` : '';
      return `[${ref}] input ${el.type} ${label}${value}`;
    }
    if (kind(el, 'HTMLTextAreaElement')) return `[${ref}] textarea ${label}${el.value ? ` value=${JSON.stringify(el.value.slice(0, 60))}` : ''}`;
    if (kind(el, 'HTMLSelectElement')) {
      const options = [...el.options].slice(0, 12).map((o) => o.text.trim()).join(' | ');
      return `[${ref}] select ${label} = ${JSON.stringify(el.selectedOptions[0]?.text ?? '')} options: ${options}`;
    }
    const role = el.getAttribute('role') || (tag === 'summary' ? 'toggle' : tag === 'button' ? 'button' : 'editable');
    return `[${ref}] ${role} ${label}`;
  }

  /**
   * Which element each ref names. Kept here, in the isolated world, and never written into the page: a page can see and
   * copy any attribute, so a marker there could be forged to send an agent's click to another element.
   * An element keeps its ref for as long as it is on the page, so a ref from an earlier read still works after the page
   * changes; refs are never reused, so a stale one fails instead of hitting something else.
   * @type {Map<string, Element>}
   */
  const refs = new Map();
  /** @type {WeakMap<Element, string>} */
  const refOf = new WeakMap();
  let lastRef = 0;

  /** @param {Element} el */
  function refFor(el) {
    let ref = refOf.get(el);
    if (!ref) {
      ref = `e${++lastRef}`;
      refOf.set(el, ref);
    }
    refs.set(ref, el);
    return ref;
  }

  /**
   * The page's controls as lines. By default the ones on screen and one screen below, with a count of the rest; `all` lists
   * every one, and `find` lists those whose line contains the text, anywhere on the page.
   * @param {{ all?: boolean, find?: string }} [options]
   */
  function listElements({ all = false, find: needle = '' } = {}) {
    for (const [ref, el] of refs) if (!el.isConnected) refs.delete(ref);
    const wanted = String(needle).trim().toLowerCase();
    const reach = innerHeight * 2;
    const lines = [];
    let total = 0;
    let unlisted = 0;
    const controls = roots(document).flatMap((root) => [...root.querySelectorAll(INTERACTIVE)]);
    for (const el of controls) {
      if (el.closest('[data-keiroid-hidden]')) continue;
      const rect = box(el);
      if (rect.width === 0 || rect.height === 0) continue;
      total++;
      const near = rect.bottom > 0 && rect.top < reach && rect.right > 0 && rect.left < innerWidth;
      if (lines.length >= MAX_ELEMENTS || (!wanted && !all && !near)) { unlisted++; continue; }
      if (wanted && !describe(el, 'e0').replace(/^\[e0\]\s*/, '').toLowerCase().includes(wanted)) continue;
      lines.push(describe(el, refFor(el)));
    }
    if (wanted && !lines.length) lines.push(`(no control matches "${needle}")`);
    else if (!wanted && unlisted) lines.push(`(${unlisted} more controls off screen: read with all=true, or find="text")`);
    return lines;
  }

  const plain = (/** @type {Element | null} */ el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  /** Rows and cards built as buttons are content: keep their text, one line each. Plain buttons are listed as controls. @param {Document} doc */
  function keepButtonText(doc) {
    for (const button of doc.querySelectorAll('button')) {
      const parts = [...button.children].filter((c) => plain(c));
      if (parts.length < 2 && plain(button).length <= 40) continue;
      const row = doc.createElement('p');
      row.textContent = (parts.length > 1 ? [...button.childNodes].map((n) => n.textContent ?? '').join(' ') : plain(button)).replace(/\s+/g, ' ').trim();
      button.replaceWith(row);
    }
  }

  /** Whether the article Readability picked is the page's whole story: every heading of the page body, and most of its text. @param {Element} body @param {Element} article */
  function coversPage(body, article) {
    const rest = /** @type {Element} */ (body.cloneNode(true));
    rest.querySelectorAll('nav, header, footer, aside').forEach((el) => el.remove());
    const text = plain(article);
    if (text.length < plain(rest).length * 0.7) return false;
    return [...rest.querySelectorAll('h2, h3')].every((h) => text.includes(plain(h)));
  }

  function toMarkdown(mode) {
    const clone = /** @type {Document} */ (document.cloneNode(true));
    clone.querySelectorAll('[data-keiroid-hidden], script, style, noscript, template, iframe, svg, canvas').forEach((el) => el.remove());
    // Elements all the way, never HTML strings: pages that enforce Trusted Types (YouTube) refuse to parse those.
    const full = clone.body ?? clone.createElement('body');
    keepButtonText(clone);
    let content = full;
    if (mode !== 'full') {
      try {
        const article = new Readability(clone.cloneNode(true), { charThreshold: 200, serializer: (el) => el }).parse();
        if (article && article.textContent && (mode === 'article' || coversPage(full, article.content))) {
          content = article.content;
          // Readability takes the main heading out as the title.
          const title = full.querySelector('h1');
          if (title && plain(title) && !plain(content).includes(plain(title))) content.prepend(title.cloneNode(true));
        }
      } catch (error) {
        // Readability can't handle every page; the full page is the fallback.
      }
    }
    const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
    turndown.remove(['button', 'input', 'select', 'textarea']);
    return turndown.turndown(content).replace(/\n{3,}/g, '\n\n').trim();
  }

  /** @param {string} ref */
  function find(ref) {
    const el = refs.get(ref);
    return el?.isConnected ? el : null;
  }

  /** A selector that leads to one element: its id, a test id, or its place among its siblings. @param {Element} el */
  function selectorFor(el) {
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
    const parts = [];
    for (let node = /** @type {Element | null} */ (el); node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      let part = node.tagName.toLowerCase();
      const testid = node.getAttribute('data-testid');
      if (testid) { parts.unshift(part + '[data-testid="' + testid.replace(/"/g, '\\"') + '"]'); break; }
      const own = node.tagName;
      const same = node.parentElement ? [...node.parentElement.children].filter((c) => c.tagName === own) : [];
      if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      parts.unshift(part);
      if (node.id) { parts[0] = '#' + CSS.escape(node.id); break; }
    }
    return parts.join(' > ');
  }

  /** What a control is to someone using it. @param {Element} el */
  function roleOf(el) {
    const own = el.getAttribute('role');
    if (own) return own;
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? /** @type {HTMLInputElement} */ (el).type : '';
    if (tag === 'a') return 'link';
    if (tag === 'button' || ['submit', 'button', 'reset', 'image'].includes(type)) return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'summary') return 'summary';
    return { checkbox: 'checkbox', radio: 'radio', search: 'searchbox', number: 'spinbutton', file: 'file' }[type] ?? 'textbox';
  }
  /** What it is called. A button made from an input says its value. @param {Element} el */
  const nameOf = (el) => (roleOf(el) === 'button' && kind(el, 'HTMLInputElement') ? /** @type {HTMLInputElement} */ (el).value || labelOf(el) : labelOf(el));
  /** What the row or card around a control says: it tells one "Open" from the next. @param {Element} el */
  const rowOf = (el) => (el.closest('li, tr, article, [role=row], [role=listitem], [role=article]')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  /** Controls on show, in page order. */
  const shown = () => roots(document).flatMap((root) => [...root.querySelectorAll(INTERACTIVE)]).filter((el) => { const r = box(el); return r.width > 0 && r.height > 0 && !el.closest('[data-keiroid-hidden]'); });

  window.__keiro = {
    /** How to find this control again on another visit. */
    spotOf(ref) {
      const el = find(ref);
      if (!el) return null;
      const role = roleOf(el);
      const name = nameOf(el);
      const same = shown().filter((c) => roleOf(c) === role && nameOf(c) === name);
      return { role, name, nth: Math.max(0, same.indexOf(el)), of: same.length, css: selectorFor(el), ...(same.length > 1 ? { row: rowOf(el) } : {}) };
    },
    /** The part of the page at a point, for hiding it; '' for the page itself. */
    partAt(x, y) {
      const el = document.elementFromPoint(x, y);
      return !el || el === document.body || el === document.documentElement ? '' : selectorFor(el);
    },
    /** The control a spot means, as a ref; '' while it isn't there, or when nothing tells which of several it is. */
    seek(spot) {
      const all = shown().filter((el) => roleOf(el) === spot.role);
      const bare = (/** @type {string} */ s) => s.toLowerCase().replace(/\d+/g, '#');
      let same = all.filter((el) => nameOf(el) === spot.name);
      // A count or a price in the name changes: "Cart (2)" is still the cart.
      if (!same.length && spot.name) same = all.filter((el) => bare(nameOf(el)) === bare(spot.name));
      // One of several: only the one in the same row will do, not whichever is left.
      if (spot.row) same = same.filter((el) => bare(rowOf(el)) === bare(spot.row));
      if (!same.length) return '';
      if (same.length === 1 && (spot.of === 1 || spot.row)) return refFor(same[0]);
      const there = same.filter((el) => { try { return el.matches(spot.css); } catch (error) { return false; } });
      if (there.length === 1) return refFor(there[0]);
      return same.length === spot.of && same[spot.nth] ? refFor(same[spot.nth]) : '';
    },
    read(mode, options) {
      const { warnings, hiddenCount } = markHidden();
      const elements = listElements(options ?? {});
      return { title: document.title, url: location.href, markdown: toMarkdown(mode), elements, warnings, hiddenCount };
    },
    /**
     * For the few actions that go through DevTools (which can only find an element by selector): tag the element with a
     * random one-use mark. The mark is removed again by unmark, and callers refuse to act unless exactly one element has it.
     */
    mark(ref) {
      const el = find(ref);
      if (!el) return '';
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      el.setAttribute('data-keiroid-mark', nonce);
      return nonce;
    },
    unmark() {
      document.querySelectorAll('[data-keiroid-mark]').forEach((el) => el.removeAttribute('data-keiroid-mark'));
    },
    /** Scroll a control into view and return its centre, for a real mouse click. */
    target(ref) {
      const el = find(ref);
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const rect = box(el);
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      // Asked in the element's own document or shadow root, where a control inside a frame or a shadow tree is the top element.
      const own = el.getBoundingClientRect();
      const top = /** @type {Document} */ (el.getRootNode()).elementFromPoint?.(own.left + own.width / 2, own.top + own.height / 2);
      return { x, y, label: labelOf(el), says: says(el), protected: isProtected(el), covered: !!top && top !== el && !el.contains(top) };
    },
    /** Focus a field and select what's in it, so typing replaces it. secret: what goes in is hidden from agents from now on. */
    focus(ref, secret) {
      const el = find(ref);
      if (!el) return null;
      const hidden = isProtected(el);
      if (hidden && !secret) return { protected: true, label: labelOf(el) };
      if (secret) /** @type {any} */ (window).__keiroSecrets.protect(el);
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      /** @type {HTMLElement} */ (el).focus();
      if (kind(el, 'HTMLInputElement') || kind(el, 'HTMLTextAreaElement')) el.select();
      else if (/** @type {HTMLElement} */ (el).isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      }
      return { protected: hidden, label: labelOf(el) };
    },
    /** Pick an option in a <select> by its visible text. */
    choose(ref, text) {
      const el = find(ref);
      if (!(kind(el, 'HTMLSelectElement'))) return null;
      const option = [...el.options].find((o) => o.text.trim().toLowerCase() === String(text).trim().toLowerCase());
      if (!option) return { ok: false, options: [...el.options].map((o) => o.text.trim()) };
      el.value = option.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    },
    scroll(dy) {
      scrollBy({ top: Number(dy) || 0, behavior: 'instant' });
      return { y: Math.round(scrollY), height: document.documentElement.scrollHeight, viewport: innerHeight };
    },
    /** A file input's label, for upload. */
    fileInput(ref) {
      const el = find(ref);
      if (!el) return null;
      const ok = kind(el, 'HTMLInputElement') && el.type === 'file';
      if (ok) el.scrollIntoView({ block: 'center', behavior: 'instant' });
      return { ok, label: labelOf(el), multiple: ok && el.multiple };
    },
    /** Wait until text (visible on the page) or a CSS selector shows up, or is gone. Resolves true, or false on timeout. */
    waitFor(text, selector, gone, timeoutMs) {
      const needle = String(text || '').toLowerCase();
      const present = () => {
        let found = true;
        if (selector) {
          try { found = !!document.querySelector(selector); } catch (error) { found = false; }
        }
        if (found && needle) found = (document.body?.innerText || '').toLowerCase().includes(needle);
        return gone ? !found : found;
      };
      if (present()) return Promise.resolve(true);
      return new Promise((resolve) => {
        const observer = new MutationObserver(() => { if (present()) finish(true); });
        const timer = setTimeout(() => finish(present()), Math.max(0, Number(timeoutMs) || 0));
        const finish = (result) => { observer.disconnect(); clearTimeout(timer); resolve(result); };
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
      });
    },
    /** Resolves once nothing on the page has changed for idleMs, or after capMs. Pages that settle late (menus, lists, routes) are read after. */
    quiet(idleMs, capMs) {
      return new Promise((resolve) => {
        let idle = 0;
        let cap = 0;
        const done = () => { observer.disconnect(); clearTimeout(idle); clearTimeout(cap); resolve(true); };
        const observer = new MutationObserver(() => { clearTimeout(idle); idle = setTimeout(done, idleMs); });
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
        idle = setTimeout(done, idleMs);
        cap = setTimeout(done, capMs);
      });
    },
    activeIsProtected() {
      const el = focused();
      return el ? isProtected(el) : false;
    },
    /** What Enter or Space would press now: the focused button, or the button that sends the form the focus is in. */
    pressSays() {
      const el = /** @type {any} */ (focused());
      if (!el || el === document.body) return [];
      if (el.matches('button, a, summary, [role=button], input[type=submit], input[type=button], input[type=image]')) return says(el);
      const sends = [...(el.form?.elements ?? [])].find((/** @type {any} */ b) => b.type === 'submit' || b.type === 'image');
      return sends ? says(sends) : [];
    },
    /** Element picker: highlight on hover, resolve on click with a selector, HTML, key styles and position. Esc cancels. */
    pick() {
      return new Promise((resolve) => {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #4f8cff;background:rgba(79,140,255,.12);border-radius:3px;transition:all .05s';
        document.documentElement.append(box);
        let current = null;
        const move = (e) => {
          current = e.target;
          const r = current.getBoundingClientRect();
          Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        };
        const finish = (result) => {
          removeEventListener('mousemove', move, true);
          removeEventListener('click', click, true);
          removeEventListener('keydown', key, true);
          box.remove();
          resolve(result);
        };
        const click = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const el = e.target;
          const cs = getComputedStyle(el);
          const keep = ['display', 'position', 'width', 'height', 'margin', 'padding', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height', 'border', 'border-radius', 'gap', 'flex-direction', 'justify-content', 'align-items', 'grid-template-columns', 'z-index', 'opacity'];
          const r = el.getBoundingClientRect();
          finish({
            selector: selectorFor(el),
            html: el.outerHTML.slice(0, 4000),
            styles: Object.fromEntries(keep.map((k) => [k, cs.getPropertyValue(k)]).filter(([, v]) => v && v !== 'none' && v !== 'normal' && v !== 'auto')),
            text: (el.innerText || '').trim().slice(0, 500),
            rect: { x: Math.max(0, Math.round(r.left)), y: Math.max(0, Math.round(r.top)), width: Math.round(r.width), height: Math.round(r.height) },
          });
        };
        const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
        addEventListener('mousemove', move, true);
        addEventListener('click', click, true);
        addEventListener('keydown', key, true);
      });
    },
  };
})();
