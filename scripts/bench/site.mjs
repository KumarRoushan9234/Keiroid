// The pages the benchmark's tasks run on, and how each task is checked. Served from this computer so every tool sees the same pages.
import http from 'node:http';

const products = Array.from({ length: 14 }, (_, i) => ({
  id: i + 1,
  name: `Desk lamp ${String.fromCharCode(65 + i)}`,
  price: [34, 29, 41, 19, 52, 27, 23, 38, 45, 31, 26, 36, 22, 48][i],
  rating: [4.1, 4.6, 4.8, 3.9, 4.9, 4.5, 4.2, 4.7, 4.4, 4.6, 3.8, 4.5, 4.0, 4.9][i],
}));
// The answer the compare task is checked against, worked out from the list so it can never drift from it.
export const cheapestGood = products.filter((p) => p.rating >= 4.5).sort((a, b) => a.price - b.price)[0];

const SECTIONS = 60;
const docsAnswer = 17;
const filler = (n) => `Section ${n} describes how component ${n} is configured, what it reads at start up, and which defaults apply when nothing is set. Operators usually leave these values alone unless a deployment needs a different trade between latency and safety. `.repeat(18);
const docs = () => `<!doctype html><title>Platform docs</title><h1>Platform docs</h1>${Array.from({ length: SECTIONS }, (_, i) => `<h2>Section ${i + 1}</h2><p>${filler(i + 1)}</p>${i === 36 ? `<table><tr><th>Setting</th><th>Default</th></tr><tr><td>cache.ttl</td><td>300 s</td></tr><tr><td>retry.timeout</td><td>${docsAnswer} s</td></tr><tr><td>retry.max</td><td>5</td></tr></table>` : ''}`).join('')}`;

const tickets = [{ id: 1, title: 'Login page is slow' }, { id: 2, title: 'Billing issue on invoice 4411' }, { id: 3, title: 'Export fails for large files' }, { id: 4, title: 'Dark mode flickers' }];

const form = `<!doctype html><title>Order</title><h1>Order form</h1><form method="post" action="/form"><label>Full name <input name="name"></label><label>Email <input name="email" type="email"></label>
<label>Size <select name="size"><option>Small</option><option>Medium</option><option>Large</option></select></label><label><input type="checkbox" name="express" value="yes"> Express shipping</label><button>Place order</button></form>`;

const shop = () => `<!doctype html><title>Lamps</title><h1>Desk lamps</h1><ul>${products.map((p) => `<li><b>${p.name}</b> $${p.price} rating ${p.rating}
<form method="post" action="/cart/${p.id}" style="display:inline"><button>Add to cart</button></form></li>`).join('')}</ul>`;

const app = `<!doctype html><title>Support</title><div id="root"></div><script>
const tickets = ${JSON.stringify(tickets)};
const root = document.getElementById('root');
function list() { root.innerHTML = '<h1>Tickets</h1>' + tickets.map((t) => '<div><a href="#" data-id="' + t.id + '">' + t.title + '</a></div>').join(''); root.querySelectorAll('a').forEach((a) => a.onclick = (e) => { e.preventDefault(); detail(Number(a.dataset.id)); }); }
function detail(id) { const t = tickets.find((x) => x.id === id); root.innerHTML = '<h1>' + t.title + '</h1><button id="resolve">Resolve ticket</button> <button id="back">Back</button>';
  document.getElementById('back').onclick = list; document.getElementById('resolve').onclick = () => fetch('/resolve/' + id, { method: 'POST' }).then(() => { root.innerHTML = '<h1>Resolved</h1><p>Ticket ' + id + ' is resolved.</p>'; }); }
setTimeout(list, 150);</script>`;

/** @returns {Promise<{ base: string, state: any, close: () => void }>} */
export async function startSite() {
  const state = { order: null, cart: [], resolved: [] };
  const server = http.createServer((req, res) => {
    const send = (html, code = 200) => res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (url.pathname === '/form') { state.order = Object.fromEntries(new URLSearchParams(body)); return send('<title>Thanks</title><h1>Order received</h1>'); }
        const cart = /^\/cart\/(\d+)$/.exec(url.pathname);
        if (cart) { state.cart.push(Number(cart[1])); return send('<title>Cart</title><h1>Added to cart</h1>'); }
        const resolve = /^\/resolve\/(\d+)$/.exec(url.pathname);
        if (resolve) { state.resolved.push(Number(resolve[1])); return send('ok'); }
        send('no', 404);
      });
      return;
    }
    if (url.pathname === '/form') return send(form);
    if (url.pathname === '/shop') return send(shop());
    if (url.pathname === '/docs') return send(docs());
    if (url.pathname === '/app') return send(app);
    send('not found', 404);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  return { base, state, close: () => server.close() };
}

/** @typedef {{ id: string, path: string, prompt: (base: string) => string, ok: (state: any, answer: string) => boolean }} Task */
/** @type {Task[]} */
export const TASKS = [
  {
    id: 'form', path: '/form',
    prompt: (b) => `Open ${b}/form and place an order: full name Ada Lovelace, email ada@example.test, size Large, with express shipping ticked. Submit it.`,
    ok: (s) => s.order?.name === 'Ada Lovelace' && s.order?.email === 'ada@example.test' && s.order?.size === 'Large' && s.order?.express === 'yes',
  },
  {
    id: 'compare', path: '/shop',
    prompt: (b) => `Open ${b}/shop. Add to the cart the cheapest desk lamp that has a rating of 4.5 or higher. Add only that one.`,
    ok: (s) => s.cart.length === 1 && s.cart[0] === cheapestGood.id,
  },
  {
    id: 'long-page', path: '/docs',
    prompt: (b) => `Open ${b}/docs and find the default value of retry.timeout. Reply with just the number of seconds.`,
    ok: (_s, answer) => new RegExp(`\\b${docsAnswer}\\b`).test(answer),
  },
  {
    id: 'app', path: '/app',
    prompt: (b) => `Open ${b}/app, a support tool. Find the ticket about a billing issue and resolve it.`,
    ok: (s) => s.resolved.length === 1 && s.resolved[0] === 2,
  },
];
