# Keiro by KeiroLabs (formerly Wayline, before that Keiro Browser)

Electron (Chromium) browser. Plain JavaScript with JSDoc types, checked by `tsc` (`checkJs`). ES modules. Node 24.

## Commands
- `npm start` run the browser
- `npm run check` typecheck, unit tests, brand check and design check (run before saying done)
- `npm run shots` screenshots every surface of the running test browser at 375/768/1280/1920, dark and light, over the DevTools port (never captures OS windows). Look at them before reporting UI work.
- `npm run e2e` drive the running browser through the MCP bridge (start the browser first)
- `npm run dist` Windows installer in `dist/`. `KEIRO_E2E_EXE=<dist\win-unpacked\Keiro.exe> npm run e2e` tests an installed build.
- Use `KEIRO_DATA_DIR=<folder>` to run with a throwaway profile for tests. Also set `KEIRO_PROFILES_ROOT` (profiles), `KEIRO_CONNECT_HOME` (app configs for Connect) and `KEIRO_DOWNLOADS_DIR` (downloads) to temp folders so tests never touch real ones.
- `npm start -- --background` runs with no window (tray). The MCP bridge starts the browser this way when it isn't running; `KEIRO_NO_LAUNCH=1` stops that.
- `node scripts/icons.mjs` regenerates `src/ui/icons.js` from `@phosphor-icons/core` (regular weight, filled shapes on a 256 viewBox: CSS sets `fill`, never `stroke`). Fonts are Geist and Geist Mono from the `geist` package, copied into `src/ui/assets/fonts`.
- `npm run live` and `npm run live:tools` need the browser running with `KEIRO_DATA_DIR` set in the same shell; they refuse to run without it.

## Layout
- `src/main/` Electron main process: `main.js` window, IPC, shortcuts; `tabs.js` tabs; `shields.js` blocking; `agents.js` MCP agent server, permissions and human-check handoff; `cdp.js` input and screenshots; `library.js` history and bookmarks (node:sqlite); `import.js` Chrome/Edge/Brave import; `connect.js` MCP configs for coding apps; `crawl.js` HTTP-first reading; `updater.js`; `session.js` saved tabs; `features.js` downloads, find, tab menu, private tabs, reader, backgrounds and the command list; `vault.js` passwords; `identity.js` profile move and server names; `menus.js` Keiro-drawn menus; `notices.js` notifications; `google-signin.js`; `reader.js` loads the page script; `pages.js` keiro:// pages; `store.js`, `lake.js`, `keiro.js`, `ai.js`.
- `src/shared/` pure logic used by main, UI and tests: `brand.js` (name, maker, logos; locked), `menu.js` (menu model and placement), `address.js`, `agent-rules.js` (incl. `humanCheck`), `privacy.js`, `settings.js`, `switches.js` (Chromium switches incl. Memory saver), `downloads.js`, `reader-view.js`, `themes.js`, `engines.js`, `backgrounds.js`, `stats.js`.
- `src/preload/` `ui-preload.cjs` (browser chrome and Settings), `fp-preload.cjs` (fingerprint noise), `login-preload.cjs` (password fill).
- `src/page/page-script.js` runs inside pages (hidden text, refs, element picker).
- `src/ui/` browser chrome: `index.html`, `ui.js`, `ui.css`, `dom.js` (h, svg icons), `controls.js`, `find.js`, `palette.js`, `downloads.js`, `icons.js` (generated). Settings tab: `settings.html`/`settings.js`/`settings.css` (also first-run setup at `#setup`). `src/ui/assets/` logo and fonts; keiro:// pages can load only the files listed in `ASSETS`.
- `build/icon.png` installer icon. `bin/keiro-mcp.js` stdio bridge (`bin/wayline-mcp.js` forwards to it for old configs).
- Pure logic is unit tested in `test/rules.test.js` and `test/features.test.js`. Anything that needs Electron is covered by `test/e2e.js`.

## Rules
- Agent tabs live in `persist:agent`, user tabs in `persist:main`. In ask mode agents never act on a user tab that isn't shared, and never skip `approve()` on shared tabs. Full control (`agentControl: 'full'`) lets them use user tabs without asking; everything goes through `reachable()`. Private tabs and the Settings tab are never reachable, and agents can't change `LOCKED_SETTINGS` (their own permissions, ports).
- The Settings tab (`Tab.internal`, partition `keiro-internal`) has a trusted preload. It never navigates away: typed URLs open a new tab, and `isSettings()` also checks the page is the settings file.
- Agents never open `file:` URLs and never type into protected fields.
- Secrets only through `store.secret()` / `setSecret()` (encrypted). Never send them to the UI or logs.
- UI text is set with `textContent` / the `h()` helper, never `innerHTML` with data.
- Keep UI plain: no taglines or helper text (the About page's story and its one KeiroLabs ad are the only exception, by request). Colours only through theme variables (`--bg`, `--surface`, `--raised`, `--line`, `--fg`, `--muted`, `--accent`, `--agent`, `--good`, `--danger`), never hard-coded. Gradient only in the logo.
- Idle background tabs sleep (`Tabs.sleepIdle`): their page process is shut down and they reload on use. Anything that acts on a tab must go through `usableTab()` / `activate()` so it wakes first.
- Installed builds have no Node: the MCP bridge runs as `Keiro.exe` with `ELECTRON_RUN_AS_NODE=1`, reading from `app.asar`.
- Hidden or background tabs get no input: agent tabs stay visible under the active tab, and input goes through CDP.
- History and bookmarks reach keiro:// pages only in the user session (`prepareSession(s, true)`). Agent tabs never get the library; agents see history only with full control, through the `history` tool. In ask mode nothing an agent gets (`usage` included) names the user's tabs.
- Passwords: decrypted only in main, only to fill the active user tab on its own site or to copy. Never send them to the UI, logs or agents. `login-preload.cjs` is registered for the user session only.
- Session file (`session.json`): user tabs only, checked by `cleanSession` on read and write (web and keiro:// pages only, never file:). Restored tabs stay asleep (`Tab.restore`) until shown.
- Private tabs (`Tab.private`, partition `keiro-private`, no `persist:`): never in history, the session file, closed-tab list or password manager; agents can't be given them. Storage is cleared when the last one closes.
- Downloads: agent sessions cancel every download. Opening a finished file that can run code asks first (`RISKY` in `features.js`).
- keiro:// pages stay script-free. Live backgrounds are CSS only, theme variables only, and honour `prefers-reduced-motion`. The page CSP allows `form-action keiro: https:` because form-action also covers the redirect to a search engine.
- Human checks are never solved or bypassed by an agent. `passCheck` waits `CHECK_SETTLE_MS`, then `handoff()` asks the user (bar, window flash, notification) and the agent waits. Don't fake hardware values in `fp-preload.cjs`; check hosts (`isHumanCheckHost`) and Cloudflare-challenged hosts get no noise and keep third-party cookies.
- Notifications: everything the user is told goes through `Notices.show()` (`src/main/notices.js`; UI and Settings call `notify`). The stack is its own view above the tabs; `raise()` keeps it on top. System notifications only when the window is out of view, filtered by `systemNotifications`.
- Autonomous (`agentControl: 'auto'`) is full control plus keep running when the window closes. `Agents.full` is true for both.
- Motion uses the tokens in `ui.css` (`--ease`, `--spring`, `--t-fast`, `--t`, `--t-slow`) and must stop under `prefers-reduced-motion`.
- Brand: the name and logo come from `src/shared/brand.js`. `scripts/check-brand.mjs` fails if they change; see TRADEMARKS.md. Code is Apache-2.0.
- Menus are drawn by Keiro (`Menus.show()`), never `Menu.popup()`; only the tray menu stays native. Items use the Electron template shape plus `icon`.
- DevTools open in a tab (`Tabs.openDevTools`, `Tab.devtoolsFor`): never reachable by agents, never in the session file, history or closed-tab list. Agents get DevTools through the `devtools` tool; `cdpRefusal()` in `agent-rules.js` blocks methods that reach past the tab, and cookie and request interception on user tabs.
- New commands go in `commands` in `features.js` so the menu shortcut and the palette (`src/ui/palette.js`) stay in step.
- Agents are quiet: no activity bar, agent tabs aren't in the strip (they're listed in the Agents panel). Only Allow/Deny and "needs you" show in the toolbar.

## New UI
Follow `docs/design-system.md`: tokens, the 4px scale, the recipes. Add the surface to `scripts/shots.mjs`, run `npm run check` and `npm run shots`, look at every shot, then report.
