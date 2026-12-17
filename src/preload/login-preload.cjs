// Password manager, page side. Registered for the user's own session only, never for agent tabs.
// Notices when a login form is sent and tells main (main decides whether to offer saving, and which site it is),
// and fills a saved login when the user picks one from the address bar.
const { ipcRenderer } = require('electron');

const TEXTISH = /^(text|email|tel|)$/;
let lastSent = '';
/** Password fields typed into on this page. Only those count: a pre-filled or hidden one elsewhere never offers a save. */
const typed = new WeakSet();

/** @param {Element | null} el @returns {el is HTMLInputElement} */
const isInput = (el) => el instanceof HTMLInputElement;
/** @param {HTMLInputElement} el */
const visible = (el) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};

/** The username field for a password field: marked as one, or the last text field before it. @param {HTMLInputElement | null} password */
function usernameField(password) {
  const scope = password?.form ?? document;
  const inputs = Array.from(scope.querySelectorAll('input')).filter((i) => visible(i) || i === password);
  const marked = inputs.find((i) => /username|email/.test(i.autocomplete) && i.type !== 'password');
  if (marked) return marked;
  const before = password ? inputs.slice(0, inputs.indexOf(password)) : inputs;
  return before.reverse().find((i) => TEXTISH.test(i.type)) ?? null;
}

/** A login form was sent (or is about to be): report what was typed. @param {ParentNode} scope */
function capture(scope) {
  const password = Array.from(scope.querySelectorAll('input[type=password]')).find((i) => isInput(i) && i.value && typed.has(i) && visible(i));
  if (isInput(password ?? null)) {
    const pw = /** @type {HTMLInputElement} */ (password);
    const username = usernameField(pw)?.value.trim() ?? '';
    const key = `${username}\n${pw.value}`;
    if (key === lastSent) return;
    lastSent = key;
    ipcRenderer.send('keiroid:login-sent', { username, password: pw.value });
    return;
  }
  // Two-step logins (email first, password on the next page): remember the name for the next step.
  const name = usernameField(null);
  if (name?.value.trim()) ipcRenderer.send('keiroid:login-name', name.value.trim());
}

if (window.top === window) {
  document.addEventListener('input', (e) => {
    if (isInput(/** @type {Element} */ (e.target)) && /** @type {HTMLInputElement} */ (e.target).type === 'password') typed.add(e.target);
  }, true);
  document.addEventListener('submit', (e) => e.target instanceof HTMLFormElement && capture(e.target), true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && isInput(/** @type {Element} */ (e.target))) capture(/** @type {HTMLInputElement} */ (e.target).form ?? document);
  }, true);
  document.addEventListener('click', (e) => {
    const button = e.target instanceof Element ? e.target.closest('button, input[type=submit], [role=button]') : null;
    if (button) capture(/** @type {HTMLButtonElement} */ (button).form ?? document);
  }, true);

  const setValue = (/** @type {HTMLInputElement} */ input, /** @type {string} */ value) => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  ipcRenderer.on('keiroid:fill', (_e, /** @type {{ origin: string, username: string, password: string }} */ login) => {
    if (location.origin !== login.origin && location.origin.replace('://www.', '://') !== login.origin.replace('://www.', '://')) return;
    const password = Array.from(document.querySelectorAll('input[type=password]')).find((i) => isInput(i) && visible(i));
    const user = usernameField(isInput(password ?? null) ? /** @type {HTMLInputElement} */ (password) : null);
    if (user && login.username) setValue(user, login.username);
    if (isInput(password ?? null)) setValue(/** @type {HTMLInputElement} */ (password), login.password);
    lastSent = `${login.username}\n${login.password}`;
  });
}
