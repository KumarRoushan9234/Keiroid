<p align="center"><img src="src/ui/assets/logo.svg" alt="" width="72" height="72"></p>

# Keiroid

[![CI](https://github.com/KumarRoushan9234/keirol-br/actions/workflows/ci.yml/badge.svg)](https://github.com/KumarRoushan9234/keirol-br/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/KumarRoushan9234/keirol-br)](https://github.com/KumarRoushan9234/keirol-br/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**[Download](https://github.com/KumarRoushan9234/keirol-br/releases/latest)** · **[Project page](https://kumarroushan9234.github.io/keirol-br/)** · **[Your data](https://kumarroushan9234.github.io/keirol-br/docs.html#data)** · **[Changelog](https://kumarroushan9234.github.io/keirol-br/changelog.html)** · by [<img src="src/ui/assets/logo.svg" alt="" width="14" height="14"> KeiroLabs](https://keirolabs.cloud)

![Keiroid's new tab](site/shots/newtab-dark.jpg)

Keiroid by KeiroLabs: an open source Chromium browser that AI tools can drive. Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Codex or any MCP client can browse, read, click and change settings, with the window on screen or with no window at all. Built-in ad and tracker blocking you control.

Built on Electron, so it runs Chromium today. Blocking, agent and AI code is in separate modules that don't depend on Electron's shell, so they can move to a Chromium fork later.

## Run



```powershell
npm install
npm start
```

Checks: `npm run check` (types and unit tests). With the browser running: `npm run e2e`.

The first start opens a short setup in a tab: import from Chrome, Edge or Brave, pick a search engine, shields level, look, and how much agents may do. Settings opens as a tab too (Ctrl+, or the menu), and so does `keiroid://settings#agents` typed in the address bar.

## Install

```powershell
npm run dist
```

Writes `dist\Keiroid-Setup-<version>.exe`. The installer asks where to install and whether it's for you or everyone. `npm run dist:dir` builds the app folder without the installer.

Releases are automatic: every push to `main` is checked on Windows, macOS and Linux, and unless it only changes docs or the site, GitHub Actions picks the next version from the commit messages (`feat:` or a breaking change is a minor release, anything else a patch), builds the installers, adds `SHA256SUMS.txt` and publishes the release. Installed browsers download updates in the background (Settings, General, Updates, which also has Check now) and install on restart. Builds are unsigned for now, so Windows SmartScreen and macOS Gatekeeper warn, and macOS can't update itself.

Coming from Wayline or Keiro Browser: the profile folder moves to `%APPDATA%\Keiroid` on first start, and Connect replaces the old `wayline`, `keiro-browser` and `keiro` MCP entries with `keiroid`.

## Connect an AI app

Settings, Agents & MCP lists every coding or AI app on this computer with a Connect button. Expand one to see the exact change first; config files get a `.bak` copy. Or add it yourself:

```powershell
claude mcp add keiroid -- node "<path to>\bin\keiroid-mcp.js"
```

Installed builds run the bridge with the browser itself, so Node isn't needed; Settings shows the right line.

If Keiroid isn't running, the bridge starts it with no window and waits for it, so an MCP client works from a cold start. Set `KEIRO_NO_LAUNCH=1` to turn that off.

Tools: `search`, `extract`, `crawl`, `tabs`, `open`, `read`, `click`, `type`, `choose`, `press`, `scroll`, `navigate`, `screenshot`, `console`, `network`, `har`, `run_js`, `close`, `save`, `shields`, plus `hover`, `drag`, `upload`, `dialog`, `wait`, `pdf`, `handoff`, `devtools`, `newtab`, plus `browser`, `settings`, `usage`, `history`, `downloads`.

- `browser`: status, show or hide the window, switch to a tab, open a URL in your tabs.
- `settings`: read settings; with full control, change theme, accent, background, search engine, shields, toolbar, startup and more.
- `usage`: memory and CPU per process.
- `crawl` reads a page over plain HTTP when it can (much lighter than a tab), uses a site's `llms.txt`, and only opens a tab for pages that need JavaScript.

Playwright and Puppeteer: set a DevTools port in Settings, Advanced, restart, then connect to `http://127.0.0.1:<port>`. Anything that connects there has full control, so leave it off unless you need it.

## No window

Run `Keiroid --background` (or `npm start -- --background`), or let the bridge start it. The window stays hidden with a tray icon; pages keep rendering, so read, click and screenshot all work. With "Keep running in the tray when closed" on (Settings, General), closing the window does the same. Agents can call `browser` `show` or `hide`. Click the tray icon to bring it back.

## Control levels

Settings, Agents & MCP:

- **Ask** (default): agents get their own tabs and profile, with none of your logins. Your tabs are off limits unless you share one, and each action on a shared tab asks you.
- **Full control**: agents can also use your tabs without asking, read history and downloads, show or hide the window and change settings. Private tabs and Settings stay off limits, and agents can never change their own permissions, ports or API keys.
- **Autonomous**: full control, and closing the window doesn't quit. Keiroid keeps running in the tray so agents can keep working; quit from the tray icon. If a human check comes up, the window comes back and asks you.

Either way:

- Text a person can't see is removed before an agent reads the page. Hidden text written as instructions to an AI is reported.
- Page text reaches the agent fenced as untrusted.
- Password, card and code fields are never typed into by an agent.
- Agents can't open `file:` URLs or download files.
- The agent server listens on `127.0.0.1` only, needs a token, and refuses any request from a web page.
- Human checks (Cloudflare, hCaptcha, reCAPTCHA and similar) are never solved by an agent. If one doesn't pass on its own within a few seconds, Keiroid brings the tab to the front, flashes the window and asks you; the agent waits until you finish. Agents can also hand you a step with the `handoff` tool.

## Toolbar

Back, forward, reload, address, then usage (memory and CPU; click for a task manager, also Shift+Esc), shields, agents and the menu. Pick which appear in Settings, Appearance, along with density.

## Shields

Standard blocks ads, trackers and cookie notices. Strict adds annoyances and fingerprinting protection. On top of the lists, each with its own switch:

- Tracking parameters (`utm_*`, `fbclid`, `gclid`, ...) are removed from links.
- Pages upgrade to HTTPS. If a site has none, you get a page that asks before opening the http version.
- Third-party cookies are blocked.
- Referrers sent to other sites are cut to the origin.
- Fingerprinting: canvas and audio reads get tiny per-site noise. Hardware values are left real, because faking them makes human checks fail. Check providers and sites showing a Cloudflare challenge get no noise and keep their third-party cookies.

Turn shields off per site, add your own rules, and see today's counts in the Shields panel and on the new tab.

## Search

Settings, Search: Private (Keiro), Popular, and every engine in a list you can filter. Only Keiro is called private, because it is ours and zero data retention is a setting you control (on by default). Every other engine sees your IP address and follows its own policy.

- **Keiro** (KeiroLabs): without a key, a few searches a day with no key. With a key from [platform.keirolabs.cloud](https://platform.keirolabs.cloud) you choose **Search** (better quality) or **Lite** (cheaper), plus Keiro Deep. The key and billing live on the platform; Keiroid stores the key encrypted.
- **The rest:** Google, Bing, DuckDuckGo, Brave Search, Startpage, Kagi, Ecosia, Qwant and more, then code and reference sources: GitHub, Stack Overflow, MDN, npm, PyPI, crates.io, NuGet, Maven, Hacker News, Wikipedia, arXiv and others. Add your own (`https://...?q=%s`).

Each has a keyword: type `gh electron` or `so rust lifetimes` to use another engine once, or a keyword and Tab. Type `@` to pick from a list. The address bar suggests pages from your bookmarks and history; nothing you type leaves the browser for suggestions.

## Google account

Google refuses sign-in from apps it doesn't recognise as a browser. Two ways in, both in Settings, Accounts:

- **Sign in**: Google's own page in a tab. With "Google sign-in compatibility" on, Google's account pages see Keiroid as Chrome.
- **Sign in with Edge / Chrome / Brave**: if Google still says "This browser or app may not be secure", sign in in a fresh window of that browser; Keiroid copies only the Google session cookies and closes it. Keiroid never sees your password.

## Passwords

After you sign in somewhere, a bar offers to save the password (or update it). On a page with a saved login, the key in the address bar fills it, only on the exact site it was saved for and only when you click. Settings, Passwords lists saved logins to copy (the clipboard clears after 30 seconds) or delete, and imports a CSV from Chrome, Edge, Brave, Firefox or Bitwarden.

Each password is encrypted with your system's keychain (Windows DPAPI, macOS Keychain). Passwords never reach the browser's UI or any agent.

## History, bookmarks, profiles

Ctrl+D bookmarks a page. Ctrl+H opens history, Ctrl+Shift+O bookmarks. Settings, Your data imports bookmarks and history from Chrome, Edge and Brave (never passwords or cookies), clears history, and manages profiles. Each profile is its own folder with its own logins, history and window.

## Tabs

Your tabs come back when you restart; only the one you were on loads. Ctrl+Shift+T reopens the last closed tab. Right-click a tab to pin, mute, duplicate, share with agents, or close the others. Ctrl+Shift+N opens a private tab: in-memory, never in history or the password manager, wiped when the last one closes. Background tabs you haven't used for 5 minutes sleep and reload when you come back.

## Everyday

- **Command palette (Ctrl+K):** commands, open tabs, history, bookmarks and engines in one box.
- **Find in page (Ctrl+F)**, **reader mode (Alt+R)**, **downloads (Ctrl+Shift+J)**, **print (Ctrl+P)**, **full screen (F11)**.
- **Coding:** on `localhost` pages a Dev button shows console errors and failed requests, copies them for an agent, and picks an element's selector, HTML and styles.
- **Ask panel (Ctrl+J):** type a task and an agent you pick does it in Keiroid's tabs while you watch: a model (Claude, any OpenAI-compatible one, or one on this computer) or an installed Claude Code, OpenCode or Codex. Ctrl+Shift+C copies the page as markdown.

## Notifications

Messages stack in the bottom-right corner above the page, pause while you hover, and merge when they repeat. Downloads finish with Open and Show in folder. When the window is hidden, minimised or behind another app, important ones (errors, agents needing you) also show as system notifications; Settings, General, Notifications sets All, Important or Off.

## Look

Light, dark or follow the system; an accent colour; text size, font and corner roundness; and new tab backgrounds (Glow, Mist, Dots, Grid, your own gradient or picture). The new tab holds your shortcuts and widgets (Today, Clock, Calendar, Countdown, Notes, Tasks, Bookmarks, Recent, System, Working now), placed where you want them in Settings, Home. Instrument Serif is bundled (OFL). Icons are Phosphor (MIT); `node scripts/icons.mjs` regenerates `src/ui/icons.js`. Motion follows your system's reduce-motion setting.

## Memory and disk

Memory saver (Settings, General, on by default) keeps tabs on the same site in one process, drops the spare page process and keeps audio in the main process; restart to apply. The usage panel shows private memory per process, the number Task Manager shows by default. An empty window uses about 300 MB; each extra site adds roughly 60 to 150 MB. The disk cache is capped at 128 MB. The installer is large because Electron ships its own copy of Chromium.

## Your data

Everything stays in one folder on your computer (`%APPDATA%\Keiroid` on Windows). Passwords and keys are encrypted with your system's keychain. Nothing is sent to KeiroLabs unless you use Keiro search, and that runs with zero data retention by default. Keiroid has no analytics, crash reporting or telemetry. The full list of what is stored and what leaves your computer is on the [data page](https://kumarroushan9234.github.io/keirol-br/docs.html#data) (`site/docs.html`).

## Project page and plans

`npm run site` builds and serves the project page (`site/`) on port 5186; GitHub Actions publishes it to GitHub Pages. `docs/ROADMAP.md` has the plan from 0.2 to 1.0 and `docs/agents-in-browser.md` the design of the Ask panel.

## Not yet

A Chromium fork, Chrome extensions, sync, code signing. macOS and Linux installers are built by CI but have not been tried on those systems. The plan is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Licence, name and logo

The code is Apache-2.0 (`LICENSE`, `NOTICE`). The names Keiroid and KeiroLabs and the logo are KeiroLabs trademarks and are not covered by the licence: forks are welcome, but ship under their own name and logo. See `TRADEMARKS.md`.

`src/shared/brand.js` holds the name, maker and logo paths. `npm run check` (and CI) runs `scripts/check-brand.mjs`, which fails if they change, and `.github/CODEOWNERS` asks for the owner's review on those files. That stops accidental edits in this repository; it can't stop a fork from editing its copy, which is what the trademark policy is for.
