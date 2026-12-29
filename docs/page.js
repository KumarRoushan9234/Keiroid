// The home page: the clips, the seam between two views, the examples, and the copy buttons. The page reads fine without it.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
const slider = /** @type {HTMLInputElement} */ (stage.querySelector('input'));
const REST = innerWidth < 760 ? 42 : 52;
let taken = false;
const put = (/** @type {number} */ percent) => stage.style.setProperty('--x', `${percent}%`);
slider.addEventListener('input', () => { taken = true; put(Number(slider.value)); });
/** Once, when it comes into view: the seam sweeps across and settles, so people see it moves. */
function sweepOnce() {
  const stops = [[0, 96], [1500, 30], [2700, REST]];
  const ease = (/** @type {number} */ t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  const started = performance.now();
  requestAnimationFrame(function sweep(now) {
    if (taken) return;
    const next = stops.findIndex(([at]) => at > now - started);
    if (next < 1) return put(REST);
    const [[from, a], [to, b]] = [stops[next - 1], stops[next]];
    put(a + (b - a) * ease(Math.max(0, now - started - from) / (to - from)));
    requestAnimationFrame(sweep);
  });
}
put(REST);
if (!calm) {
  const seen = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { seen.disconnect(); sweepOnce(); } }, { threshold: 0.4 });
  seen.observe(stage);
}

/** Clips load and play only while they are on screen. One that a person paused stays paused. */
const stopped = new WeakSet();
const watch = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    const video = /** @type {HTMLVideoElement} */ (target);
    if (isIntersecting && !stopped.has(video)) video.play().catch(() => { /* the browser said no: the button starts it */ });
    else video.pause();
  }
}, { threshold: 0.35 });
for (const video of /** @type {NodeListOf<HTMLVideoElement>} */ (document.querySelectorAll('[data-loop]'))) {
  const button = /** @type {HTMLButtonElement} */ (video.nextElementSibling);
  const name = () => button.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
  video.controls = false;
  button.hidden = false;
  name();
  video.addEventListener('play', name);
  video.addEventListener('pause', name);
  button.addEventListener('click', () => {
    if (video.paused) { stopped.delete(video); void video.play(); } else { stopped.add(video); video.pause(); }
  });
  if (calm) stopped.add(video);
  watch.observe(video);
}

const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('#try [role="tab"]')]);
const panelOf = (/** @type {HTMLElement} */ tab) => /** @type {HTMLElement} */ (document.getElementById(tab.getAttribute('aria-controls') ?? ''));
let typing = 0;
/** Types the request out, then leaves it whole. @param {HTMLElement} panel */
function typeOut(panel) {
  clearInterval(typing);
  for (const ask of document.querySelectorAll('.ask.typing')) ask.classList.remove('typing');
  const text = /** @type {HTMLElement} */ (panel.querySelector('[data-type]'));
  text.dataset.full ??= text.textContent ?? '';
  const full = text.dataset.full;
  if (calm) return;
  let shown = 0;
  text.parentElement?.classList.add('typing');
  typing = setInterval(() => {
    shown += 2;
    text.textContent = full.slice(0, shown);
    if (shown < full.length) return;
    clearInterval(typing);
    text.parentElement?.classList.remove('typing');
  }, 24);
}
/** @param {HTMLButtonElement} tab @param {boolean} [type] */
function show(tab, type = true) {
  for (const other of tabs) {
    const on = other === tab;
    const panel = panelOf(other);
    other.setAttribute('aria-selected', String(on));
    other.tabIndex = on ? 0 : -1;
    panel.hidden = !on;
    const text = /** @type {HTMLElement} */ (panel.querySelector('[data-type]'));
    if (!on) { panel.querySelector('video')?.pause(); if (text.dataset.full) text.textContent = text.dataset.full; }
  }
  if (type) typeOut(panelOf(tab));
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => show(tab));
  tab.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    show(next);
  });
});
if (tabs.length) show(tabs[0], false);

for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-copy]'))) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.dataset.copy ?? '');
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 1500);
  });
}
