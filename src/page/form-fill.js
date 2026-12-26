// Fills forms for hands-off sign-ins (main/accounts.js), in the secret guard's isolated world, where neither the page nor an
// agent's script can see it. Reports the fields a person can see, then fills the ones main picked.
(function install() {
  'use strict';
  const w = /** @type {any} */ (window);
  if (w.__keiroForms) return;

  const MAX_FIELDS = 80;
  const MIN_PX = 8;
  /** The fields last reported, by their number. @type {any[]} */
  let shown = [];

  /** @param {any} el */
  function labelOf(el) {
    const by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((/** @type {string} */ id) => (id ? el.getRootNode().getElementById?.(id)?.textContent : '')).join(' ');
    const label = el.getAttribute('aria-label') || by.trim() || el.labels?.[0]?.textContent || el.getAttribute('placeholder') || el.getAttribute('title') || '';
    return label.replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  /**
   * Whether a person sees this field. Pages hide extra ones to collect what a browser fills in by itself.
   * @param {any} el
   */
  function inSight(el) {
    if (el.disabled || el.readOnly || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const box = el.getBoundingClientRect();
    if (box.width < MIN_PX || box.height < MIN_PX) return false;
    const top = el.getRootNode().elementFromPoint?.(box.left + box.width / 2, box.top + box.height / 2);
    // Its label or an icon may sit over it; anything from elsewhere on the page means it is covered or cut off.
    return Boolean(top) && (top === el || [...(el.labels ?? [])].some((l) => l.contains(top)) || Boolean(el.parentElement?.contains(top)));
  }

  /** What was asked to go in stays: sites built on frameworks listen for these events. @param {any} el @param {string} value */
  function put(el, value) {
    el.focus();
    if (el.tagName === 'SELECT') {
      const wanted = value.toLowerCase();
      const option = [...el.options].find((o) => o.text.trim().toLowerCase() === wanted) ?? [...el.options].find((o) => o.value.toLowerCase() === wanted);
      if (!option) return false;
      el.value = option.value;
    } else {
      el.value = el.maxLength > 0 ? value.slice(0, el.maxLength) : value;
      if (el.value === '' && value) return false; // a date field that can't read it
    }
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.blur();
    return true;
  }

  w.__keiroForms = {
    /** Keep agents out of the fields a code goes in, before there is one. @param {number[]} into */
    protect(into) {
      for (const i of into) if (shown[i]) w.__keiroSecrets.protect(shown[i]);
    },
    /** The fields on the page, without what is in them. */
    fields() {
      const at = [scrollX, scrollY];
      shown = w.__keiroSecrets.inputs().slice(0, MAX_FIELDS * 4).filter((/** @type {any} */ el) => !['hidden', 'submit', 'button', 'reset', 'image', 'file', 'range', 'color'].includes(el.type) && inSight(el)).slice(0, MAX_FIELDS);
      scrollTo({ left: at[0], top: at[1], behavior: 'instant' });
      return shown.map((el, i) => ({
        i, tag: el.tagName.toLowerCase(), type: String(el.type).toLowerCase(), autocomplete: el.getAttribute('autocomplete') || '', name: `${el.getAttribute('name') || ''} ${el.id}`.trim().slice(0, 120),
        label: labelOf(el), secret: w.__keiroSecrets.isSecret(el), maxLength: el.maxLength ?? -1,
        required: Boolean(el.required) || el.getAttribute('aria-required') === 'true' || /\*\s*:?\s*$/.test(labelOf(el)),
      }));
    },
    /**
     * Fill fields from the last report, only on the site they were meant for. A password only goes in a field that still
     * hides what is typed. Returns the numbers of the fields that took their value.
     * @param {string} origin @param {[number, string, 'text' | 'password' | 'code'][]} values  number, value, what it is
     */
    fill(origin, values) {
      if (location.origin !== origin) return null;
      return values.filter(([i, value, kind]) => {
        const el = shown[i];
        if (!el?.isConnected || el.ownerDocument.defaultView?.origin !== origin || (kind === 'password' ? el.type !== 'password' : kind === 'text' && w.__keiroSecrets.isSecret(el))) return false;
        return put(el, value);
      }).map(([i]) => i);
    },
  };
})();
