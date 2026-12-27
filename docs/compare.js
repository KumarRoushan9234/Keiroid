// The comparison table: pick which tools to set Keiroid against, and which rows to look at. Everything is set with
// classes, the hidden attribute and textContent; the table itself is already in the page.
const root = document.getElementById('compare-tool');
if (root) {
  const summary = /** @type {HTMLElement} */ (document.getElementById('cmp-summary'));
  const rivalButtons = /** @type {HTMLButtonElement[]} */ ([...root.querySelectorAll('[data-rival]')]);
  const filterButtons = /** @type {HTMLButtonElement[]} */ ([...root.querySelectorAll('[data-filter]')]);
  const rows = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('tbody tr[data-verdicts]')]);
  const groups = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('tbody tr.group')]);
  const cols = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('[data-col]')]);
  let filter = 'all';

  const chosen = () => rivalButtons.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.rival ?? '');
  /** @param {HTMLElement} row @param {string[]} rivals */
  const verdicts = (row, rivals) => {
    const all = Object.fromEntries((row.dataset.verdicts ?? '').split(' ').map((p) => p.split(':')));
    return rivals.map((id) => all[id]).filter((v) => v && v !== 'open');
  };

  function render() {
    const rivals = chosen();
    for (const col of cols) col.hidden = col.dataset.col !== 'keiroid' && !rivals.includes(col.dataset.col ?? '');
    const count = { ahead: 0, even: 0, behind: 0 };
    const visibleGroups = new Set();
    for (const row of rows) {
      const found = verdicts(row, rivals);
      for (const v of found) count[/** @type {'ahead'} */ (v)]++;
      const lead = found.includes('ahead') && !found.includes('behind');
      const lag = found.includes('behind');
      row.classList.toggle('is-ahead', lead);
      row.classList.toggle('is-behind', lag);
      const measured = row.dataset.groupName?.startsWith('Measured') ?? false;
      const show = filter === 'all' || (filter === 'ahead' && found.includes('ahead')) || (filter === 'behind' && lag) || (filter === 'measured' && measured);
      row.hidden = !show;
      if (show) visibleGroups.add(row.dataset.groupName);
    }
    for (const g of groups) g.hidden = !visibleGroups.has(g.textContent?.trim());
    const names = rivalButtons.filter((b) => rivals.includes(b.dataset.rival ?? '')).map((b) => b.textContent ?? '');
    const against = names.length === 1 ? names[0] : `${names.length} tools`;
    summary.textContent = rivals.length
      ? `Against ${against}, Keiroid is ahead on ${count.ahead}, level on ${count.even} and behind on ${count.behind}.`
      : 'Pick a tool to compare with.';
  }

  for (const button of rivalButtons) button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') === 'true';
    // At least one stays selected, or there is nothing to compare.
    if (on && chosen().length === 1) return;
    button.setAttribute('aria-pressed', String(!on));
    render();
  });
  for (const button of filterButtons) button.addEventListener('click', () => {
    filter = button.dataset.filter ?? 'all';
    for (const b of filterButtons) b.setAttribute('aria-pressed', String(b === button));
    render();
  });
  render();
}
