// @ts-nocheck: runs in the page, not in main.
// The new tab's clock: keeps each <time data-clock> current. The only script a keiroid:// page loads besides the background.
(() => {
  const draw = () => {
    const now = new Date();
    for (const el of document.querySelectorAll('time[data-clock]')) {
      el.textContent = now.toLocaleTimeString(undefined, {
        hour: '2-digit', minute: '2-digit', ...(el.dataset.seconds === 'true' ? { second: '2-digit' } : {}), hour12: el.dataset.h12 === 'true',
      });
    }
    for (const el of document.querySelectorAll('[data-date]')) {
      el.textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    }
  };
  draw();
  setInterval(draw, 1000);
})();
