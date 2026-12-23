// History and Bookmarks: how many are selected, Ctrl+A for the rest of the list, Escape to let go.
(() => {
  /** What one delete takes (pages.js keeps the same number), and how long its address may get. */
  const MOST = 500;
  const LONGEST = 1_500_000;
  /** @type {HTMLInputElement[]} */
  const boxes = Array.from(document.querySelectorAll('.lrow input[type=checkbox]'));
  const total = document.querySelector('.bar .total');
  if (!boxes.length || !total) return;
  const before = total.textContent;

  const show = () => {
    const n = boxes.filter((b) => b.checked).length;
    total.textContent = n ? `${n.toLocaleString('en-US')} selected${n === MOST && boxes.length > MOST ? ` (${MOST} at a time)` : ''}` : before;
  };
  const selectAll = () => {
    const chosen = boxes.filter((b) => b.checked);
    let count = chosen.length;
    let length = chosen.reduce((sum, b) => sum + encodeURIComponent(b.value).length + 4, 0);
    for (const b of boxes) {
      if (b.checked) continue;
      length += encodeURIComponent(b.value).length + 4;
      if (++count > MOST || length > LONGEST) break;
      b.checked = true;
    }
  };
  // The search box has the focus when the page opens: empty, it has nothing to select.
  const typing = (/** @type {EventTarget | null} */ el) => el instanceof HTMLInputElement && el.type !== 'checkbox' && el.value !== '';

  document.addEventListener('change', show);
  document.addEventListener('keydown', (e) => {
    if (typing(e.target) || !boxes.some((b) => b.checked)) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') selectAll();
    else if (e.key === 'Escape') for (const b of boxes) b.checked = false;
    else return;
    e.preventDefault();
    show();
  });
  // Going back to this page keeps the ticks.
  addEventListener('pageshow', show);
})();
