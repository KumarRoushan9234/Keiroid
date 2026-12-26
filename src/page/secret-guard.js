// Knows which fields on a page are secret (passwords, cards, codes), so agents can neither read nor fill them.
// Registered as a preload in every tab: it starts before the page does and lives in the isolated world, where neither the
// page nor an agent's script can see or change it. A field that was secret once stays secret, whatever "Show password" does.
(function install() {
  'use strict';
  const w = /** @type {any} */ (window);
  if (w.__keiroSecrets) return;

  const AUTOCOMPLETE = /\b(cc-|current-password|new-password|one-time-code)/i;
  // Matched against names split into plain words: "cardNumber" and "card_number" both read "card number".
  const NAME = /passw(or)?d|passcode|passphrase|\bpwd\b|\bcard\b|card ?(number|num|no)\b|\b(credit|debit)card\b|\bcc ?(num|number|cvc|cvv|exp)|\bcv[vc]2?\b|\bcsc\b|\biban\b|\bssn\b|social security|\b(otp|totp|mfa|2fa|mpin)\b|\bpin\b(?! ?code)|security (code|answer|question)|memorable|maiden name|one time code|verification code|(seed|recovery|secret) (phrase|key)|private key|\bapi ?key\b/;
  /** A label that mentions a secret but asks for something else ("Email to reset your password"). */
  const NOT_THE_SECRET = /e-?mail|user ?name|search|filter/;
  const NEVER_SECRET = new Set(['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'file', 'range', 'color', 'hidden', 'search']);
  const LABEL_CHARS = 60;
  const KEEP_VALUES = 20;
  const MAX_ROOTS = 200;

  /** @type {WeakSet<Element>} */
  const ever = new WeakSet();
  /** What was typed into secret fields that may be gone by now. @type {Set<string>} */
  const typed = new Set();
  let had = false;
  let scripted = false;
  /** @type {((needed: boolean) => void)[]} */
  let waiting = [];

  const words = (/** @type {string} */ s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_.[\]:]+/g, ' ').toLowerCase();
  const tagOf = (/** @type {any} */ el) => String(el?.tagName ?? '').toUpperCase();
  /** By tag, not class: a field inside a frame belongs to that frame's classes. @param {any} el @returns {el is HTMLInputElement} */
  const isField = (el) => tagOf(el) === 'INPUT' || tagOf(el) === 'TEXTAREA';

  /** @param {any} el */
  function isSecret(el) {
    if (!isField(el)) return false;
    if (ever.has(el)) return true;
    const type = String(el.type).toLowerCase();
    let secret = type === 'password';
    if (!secret && !NEVER_SECRET.has(type)) {
      const label = words(`${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('placeholder') ?? ''} ${el.labels?.[0]?.textContent ?? ''}`).replace(/\s+/g, ' ').trim();
      secret = AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '') || NAME.test(words(`${el.getAttribute('name') ?? ''} ${el.id}`))
        || (label.length <= LABEL_CHARS && NAME.test(label) && !NOT_THE_SECRET.test(label))
        // "Show password" on some sites swaps in a second, plain field with the same text.
        || (el.value.length >= 4 && typed.has(el.value));
    }
    if (secret) ever.add(el);
    return secret;
  }

  /** The page, its open shadow roots, and frames from the same site: everything a script on the page can reach. */
  function roots() {
    /** @type {(Document | ShadowRoot)[]} */
    const out = [document];
    for (let i = 0; i < out.length && out.length < MAX_ROOTS; i++) {
      for (const el of out[i].querySelectorAll('*')) {
        if (el.shadowRoot) out.push(el.shadowRoot);
        else if (tagOf(el) === 'IFRAME' || tagOf(el) === 'FRAME') {
          let inner = null;
          try { inner = /** @type {HTMLIFrameElement} */ (el).contentDocument; } catch { /* a frame from another site */ }
          if (inner) { listen(inner); out.push(inner); }
        }
      }
    }
    return out;
  }
  const fields = () => roots().flatMap((root) => /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('input, textarea')])).filter(isSecret);

  /** @param {HTMLInputElement} el */
  function remember(el) {
    had = true;
    if (!el.value) return;
    typed.delete(el.value);
    typed.add(el.value);
    if (typed.size > KEEP_VALUES) typed.delete(/** @type {string} */ (typed.values().next().value));
  }

  /** A secret field turned up on a page an agent's script is on. */
  function alarm() {
    const all = waiting;
    waiting = [];
    for (const tell of all) tell(true);
  }

  /** @type {WeakSet<Document>} */
  const heard = new WeakSet();
  /** @param {Document} doc */
  function listen(doc) {
    if (heard.has(doc)) return;
    heard.add(doc);
    const used = (/** @type {Event} */ e) => {
      const el = e.composedPath()[0];
      if (!isSecret(el)) return;
      had = true;
      if (scripted) { /** @type {HTMLElement} */ (el).blur(); alarm(); }
    };
    const left = (/** @type {Event} */ e) => { const el = /** @type {any} */ (e.composedPath()[0]); if (isSecret(el)) remember(el); };
    doc.addEventListener('focusin', used, true);
    doc.addEventListener('input', used, true);
    doc.addEventListener('change', left, true);
    doc.addEventListener('focusout', left, true);
    doc.addEventListener('load', (e) => { if (tagOf(e.target) === 'IFRAME') roots(); }, true);
    // Only fields that change what they are: cheap, on every page.
    new MutationObserver((list) => {
      for (const m of list) if (m.oldValue === 'password' && isField(m.target)) { ever.add(m.target); remember(m.target); }
    }).observe(doc, { subtree: true, attributes: true, attributeFilter: ['type'], attributeOldValue: true });
  }
  listen(document);

  /** @type {[HTMLElement, string, string, string][]} */
  let covered = [];

  const KEY_TEXT_CHARS = 2000;
  const KEY_NODES = 50_000;
  /** Elements that show an API key, also one a highlighter cut into pieces, and fields that hold one. @param {string} pattern @returns {HTMLElement[]} */
  function keyHolders(pattern) {
    const key = new RegExp(pattern);
    /** @type {Set<HTMLElement>} */
    const out = new Set();
    let seen = 0;
    for (const root of roots()) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode() && seen++ < KEY_NODES) {
        const el = walk.currentNode.parentElement;
        const text = walk.currentNode.nodeValue ?? '';
        if (!el || !text.trim() || /^(script|style|noscript)$/i.test(el.tagName)) continue;
        if (key.test(text)) { out.add(el); continue; }
        const around = el.parentElement;
        if (around && around.childElementCount > 1 && (around.textContent ?? '').length <= KEY_TEXT_CHARS && key.test(around.textContent ?? '')) out.add(around);
      }
      for (const f of root.querySelectorAll('input, textarea')) if (key.test(/** @type {HTMLInputElement} */ (f).value)) out.add(/** @type {HTMLElement} */ (f));
    }
    return [...out];
  }

  w.__keiroSecrets = {
    isSecret,
    /** A code goes in this field, whatever its label says. @param {Element} el */
    protect: (el) => { ever.add(el); },
    /** Every field on the page, for form-fill.js. */
    inputs: () => roots().flatMap((root) => [...root.querySelectorAll('input, textarea, select')]),
    /** Whether an API key is on the page as text. @param {string} pattern */
    showsKeys: (pattern) => keyHolders(pattern).length > 0,
    /** Whether this page has, or had since it loaded, a secret field. */
    has: () => had || fields().length > 0,
    /** What is in the secret fields now, and what was typed into ones that are gone. */
    values() {
      const now = fields().map((f) => f.value);
      return [...new Set([...now, ...typed])].filter((v) => v.length >= 4);
    },
    wasScripted: () => scripted,
    /**
     * An agent's script is about to run here. Resolves true if a secret field ever turns up on this page after that: the
     * script could still be listening, so the page has to be loaded again before anyone types into it.
     */
    markScripted() {
      const first = !scripted;
      scripted = true;
      /** @type {Promise<boolean>} */
      const needed = new Promise((resolve) => waiting.push(resolve));
      if (first) {
        let timer = 0;
        const look = () => { timer = 0; if (fields().length) alarm(); };
        const observer = new MutationObserver(() => { timer ||= window.setTimeout(look, 100); });
        for (const root of roots()) observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'autocomplete'] });
      }
      return needed;
    },
    /** Hide what is in secret fields, and API keys, while a picture is taken. @param {string} pattern */
    cover(pattern) {
      w.__keiroSecrets.uncover();
      const holders = keyHolders(pattern).flatMap((el) => [el, .../** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll('*'))]);
      for (const f of [...fields(), ...holders]) {
        for (const [name, value] of [['-webkit-text-fill-color', 'transparent'], ['-webkit-text-security', 'disc'], ['text-shadow', 'none']]) {
          covered.push([f, name, f.style.getPropertyValue(name), f.style.getPropertyPriority(name)]);
          f.style.setProperty(name, value, 'important');
        }
      }
    },
    uncover() {
      for (const [f, name, value, priority] of covered) {
        if (value) f.style.setProperty(name, value, priority);
        else f.style.removeProperty(name);
      }
      covered = [];
    },
  };
})();
