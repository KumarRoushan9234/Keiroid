# Keiro Browser v0.2 plan

## Measured on this machine (Windows 11, Electron 45, Dec 2026)

| What | Result |
|---|---|
| Electron runtime on disk | 357 MB unpacked (all of `node_modules`: 454 MB) |
| Our code | 0.1 MB |
| Idle, one new tab | 5 processes, ~385–420 MB private memory |
| + example.com | +27 MB |
| + Wikipedia article | about the same (memory was reclaimed) |
| + CNN (shields on) | +710 MB, 10 s to open and read |
| + GitHub repo, Hacker News | +140 MB, +27 MB |
| 5 agent tabs open | 13 processes, ~1.2 GB |
| Open + read one page as an agent | 4–10 s |
| Plain HTTP fetch of the same pages | 0.6–1.1 s, 65 MB for the whole Node process |

## The three versions

### 1. Bare bones: tabs + one MCP server, no search, no shields, no AI panel
- Installer ~80–90 MB, ~250 MB on disk, ~300–350 MB idle, +30–150 MB per normal tab (heavy news sites 300–700 MB).
- Desktop minimum 4 GB RAM / 2 cores; 8 GB is comfortable.
- On a server (Linux): needs a virtual display (Xvfb) or offscreen mode. 2 vCPU / 4 GB runs ~8–10 tabs at once, about 1–2 pages per second.
- Crawling: good for pages that need JavaScript, logins, clicks or screenshots. Bad for bulk crawling: a plain HTTP fetch plus Readability is ~5–10x faster and ~20–50x lighter per page. Headless Chromium (Playwright) costs about the same per tab but skips ~150 MB of UI.
- Best use: HTTP first, open a browser tab only when the page needs it.

### 2. With user storage: profiles, history, bookmarks, saved sessions, optional sync
- Yes, it can hold it. Chromium already keeps cookies, local storage and cache per profile. Add SQLite for history, bookmarks and notes; secrets stay in the OS keychain (`safeStorage`).
- Per user on disk: profile 50–500 MB (cache is most of it; cap it at 250 MB), history ~1 KB per visit (100k visits ≈ 100 MB with search index), bookmarks and settings under 5 MB.
- Extra memory: +20–50 MB.
- Optional sync server (end-to-end encrypted, no cache synced): ~1–10 MB per user. 10k users ≈ 100 GB storage on one 2 vCPU / 4 GB box with Postgres + object storage.

### 3. Main version: shields, search engines, AI panel, MCP + CDP, KeiroLake, themes
- Installer ~90–100 MB, ~300 MB on disk plus the profile.
- Idle ~400 MB; 10 normal tabs ~1–1.5 GB. Blocking engine adds ~15–40 MB and makes ad-heavy pages lighter.
- Desktop minimum 4 GB / 2 cores, recommended 8 GB / 4 cores.
- No server needed to run it. KeiroLabs search runs on api.keirolabs.cloud. Ask uses the Claude API (pay per use) or a local model through Ollama (+8–16 GB RAM for a 7–8B model).
- Shipping: GitHub Actions builds Windows, macOS and Linux installers (free on a public repo), updates from GitHub Releases. Signing needs a Windows code-signing certificate and an Apple Developer account.
- A real Chromium fork later: build machine with 16–32+ cores, 64 GB RAM, 100+ GB free disk; first build takes hours.

## Design direction (from the KeiroLabs client)
- Fonts (Google Fonts, bundled in the app, no network call): Inter for UI, Instrument Serif for display text on the new tab page, JetBrains Mono for code.
- Logo: `client/public/logo.svg` (cyan `#22d3ee` → blue `#3b82f6` → purple `#a855f7`).
- Dark base `#0B0C15`, surfaces `#13141F`, ink `#f1f3f4` / `#9aa0a6`, line `#2a2a2e`.
- Accent: Keiro blue `#4F8CFF` (dark) / `#1f6ff5` (light), purple `#c58af9` for agent things, green `#81c995` for shields.
- Light: `#ffffff`, shell `#f8f9fb`, line `#e9ebee`, ink `#0f1113`, accent `#2748ec`.
- Radius 10 px, 4 px spacing grid, square loaders like the console.
- Gradient only in the logo and focus glow. The rest stays flat.

## Phases

### Phase 1: Brand, themes, transparency
- Done (Dec 4): 9 themes + 6 accents, Mica/Acrylic/vibrancy, bundled fonts (136 KB), logo in toolbar, window and installer, KeiroLabs menu, new tab with logo, wordmark, search and blocked count. Engine chips wait for Phase 2, shortcuts for Phase 6. 1920 px not checked (this screen is 1707 px wide).
- `src/ui/theme.js`: every theme is a set of CSS variables. Same variables in the browser chrome, new tab and internal pages.
- Themes: Keiro Dark (default), Keiro Light, System, Midnight, Night (blue/purple), Paper, Forest, Ember, High contrast. Accent colour picker.
- Transparency: Windows 11 Mica or Acrylic (`backgroundMaterial`), macOS vibrancy, Linux falls back to solid. Off / Subtle / Full. Web pages stay opaque.
- Logo in the tab strip, window icon, installer icon. Links to keirolabs.cloud, docs, dashboard and API keys in a KeiroLabs menu.
- New tab page: logo, one large search box with engine chips, shortcuts, today's blocked count. Nothing else.
- Done when: screenshots at 375/768/1280/1920 in Dark and Light, transparency on and off.

### Phase 2: Search engines
- Done (Dec 4): 15 engines + custom, keywords and Tab chip in the address bar, engine chips on the new tab, DuckDuckGo fallback without a KeiroLabs key, local suggestions from history and bookmarks (after Phase 6). Remote suggestions not added.
- Engines: Keiro, Keiro Deep, Google, Bing, DuckDuckGo, Brave Search, Startpage, Kagi, Perplexity, Wikipedia, GitHub, YouTube, Stack Overflow, MDN, npm, plus custom (`https://…?q=%s`).
- Default engine in Settings. Keywords in the address bar: `g rust`, `gh electron`, `?question` for Keiro Deep. Tab after a keyword picks that engine.
- Suggestions from local history and bookmarks. Remote suggestions off by default.

### Phase 3: Shields
- Done (Dec 4): tracking parameters, HTTPS upgrade with a fallback page, third-party cookies, referrer trimming, fingerprinting noise, cookie-notice lists in Standard, daily stats on the panel and new tab. Not done: counts split by type (ads vs trackers), per-site exceptions per protection (only per-site off for everything). Cookie notices hidden on a real site not checked.
- Strip tracking parameters (`utm_*`, `fbclid`, `gclid`, …).
- Upgrade to HTTPS, fall back with a prompt.
- Block third-party cookies (per site exceptions).
- Trim referrers to origin across sites.
- Fingerprinting protection in Strict (canvas, audio, hardware hints).
- Cookie banners hidden in Standard.
- Per-site panel: counts by type (ads, trackers, cookies), one switch per protection. Totals on the new tab: blocked, MB saved, time saved.

### Phase 4: Coding and AI tools
- Done (Dec 4): one-click connect for six apps (preview, `.bak`, Claude Code through its CLI), Dev button on localhost tabs (errors, failed requests, copy for agent with screenshot), element picker, `crawl` (HTTP first, llms.txt) and `har` tools. Not done: streaming `watch`, Playwright export, MCP resources.
- One-click connect for Claude Code, Claude Desktop, Cursor, VS Code, Windsurf and Codex. Shows the exact change and writes it only when you click.
- Dev mode for localhost tabs: console error badge, failed requests, "send to agent" with stack, network and screenshot.
- Element picker: click an element, get selector, HTML, styles and a screenshot as context for a coding agent.
- MCP resources for the current page and selection, a `watch` tool that streams console output, `har` export.
- Record what an agent did and export it as a Playwright script.
- `crawl` tool: HTTP fetch first, browser tab only when the page needs JavaScript. Uses Keiro extract when a key is set.
- Read `llms.txt` when a site has one.

### Phase 5: Light weight
- Done (Dec 4): tab sleep, Ask SDK loaded on first use, spellcheck off. Five tabs: 1.43 GB → 0.57 GB once asleep.
- Sleep background tabs after 10 minutes (keeps the tab, frees its memory).
- Done (Dec 4): Windows installer with English-only locales and maximum compression. Default build 124 MB download / 374 MB installed → 115 MB / 326 MB. The rest is Chromium itself (`electron.exe` alone is 239 MB).
- Load panels only when opened.
- Measured goal: idle under 350 MB. Installer under 90 MB is not reachable on Electron; 115 MB is the floor without dropping GPU or WebGPU parts.

### Phase 6: User storage
- Done (Dec 4): history with search, bookmarks (star, Ctrl+D), keiro://history and keiro://bookmarks (user tabs only), most-visited tiles on the new tab, import from Chrome/Edge/Brave, profiles as separate folders and windows, one SQLite file per profile (built-in node:sqlite), 256 MB disk cache. Import tested on a fake Chrome profile, not real browser data. Sync not started.
- Profiles (Personal, Work, Agent), history with search, bookmarks, import bookmarks and history from Chrome, Edge and Brave (no passwords).
- SQLite file per profile, cache capped.
- Sync left for later; designed end-to-end encrypted.

### Phase 7: Ship
- Done (Dec 4): CI on push and PR (Windows, macOS, Linux), release workflow on `v*` tags, publish config for GitHub Releases, auto-update with electron-updater (Settings switch, Update button). Not run on GitHub yet (no remote), no code signing.
- electron-builder installers for Windows, macOS and Linux, auto-update from GitHub Releases, CI on every push.

## Order
1 → 2 → 3 → 4 → 5 → 6 → 7. Each phase ends with `npm run check`, e2e, and screenshots for anything visual.
