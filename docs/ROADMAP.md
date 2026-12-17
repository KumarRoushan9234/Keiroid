# Keiroid roadmap: 0.2 to 1.0

Inputs: the other agent's audit (measured on the installed app), my own audit of the code, the OSS-Railway release
setup, and what other agent browsers offer as of December 2026. Nothing here is built yet.

## Where Keiroid stands

### Is it different, and worth publishing?

Yes, but not for "it has headed and headless". Playwright MCP, Chrome DevTools MCP, agent-browser and Browser Use all
do both. What none of them is: **a browser you live in all day that agents share with you.**

| | Keiroid | Playwright MCP | Chrome DevTools MCP | agent-browser (Vercel) | Browser Use / Stagehand |
|---|---|---|---|---|---|
| What it is | A daily browser with an MCP server built in | A tool that launches a browser for the agent | DevTools for the agent | A command-line tool | Agent framework / cloud |
| Your own browsing, history, bookmarks, passwords | Yes | No | Your Chrome, if attached | No | No |
| Agent profile kept apart from yours | Yes (`persist:agent`) | Separate by default | Same profile | Separate | Cloud |
| Hands a sign-in or CAPTCHA to you mid-task | Yes (handoff bar, notification) | No | No | No | Cloud live view |
| Asks before acting on your tabs, per site rules | Yes | No | No | No | No |
| Hidden prompt-injection text removed from reads | Yes | No | No | No | No |
| Ad and tracker blocking | Yes | No | No | No | No |
| Search and page reading without a tab | Yes (Keiro search, crawl) | No | No | No | Partly |
| Chrome, Firefox, WebKit | Chromium only | All three | Chrome | Chromium | Chromium |
| Run in CI / Docker | Not yet | Yes | Yes | Yes | Yes |
| Tool list size | ~4.2k characters of descriptions, 33 tools | ~17.9k, 25 tools | Large | CLI, none | n/a |

In the one matched public eval (Browser Use, Oct 2026: Browser Harness, agent-browser, Playwright MCP, Chrome DevTools
MCP), **no tool won on success rate**; they differed on tokens (2.1M to 6.7M median input) and tool calls. So the race
is about cost per task, trust and how it fits a person's day, not "can it click".

**Publish it.** Lead with what's true and unusual: your browser and your agents in one place, with you in the loop for
sign-ins and risky steps, and private by default. Don't claim it beats Playwright on tests or on success rate: there's
no proof yet. 0.2 ships a benchmark so the claims become numbers.

### Keiroid or Playwright: which should you use?

- **Playwright (or its MCP)**: testing your own app, CI, other browser engines, scripted flows that must give the same
  result every time.
- **Keiroid**: an agent doing real tasks on real sites next to you (shopping, admin dashboards, research, sites behind
  sign-in), you watching or stepping in, your browsing and the agent's kept apart, nothing to install in your project.
- **Both**: 0.5 exports a Keiroid run as a Playwright test, so a task an agent figured out becomes a test.

### What 10/10 means

1. **Cheapest per task**: fewer tokens and calls than Playwright MCP and agent-browser on the same task set, published.
2. **Never stuck**: sign-ins, codes and checks go to you without the agent timing out; dead tabs recover.
3. **Safe by default**: no click can be redirected by the page, injected text is flagged, Pay/Delete/Send always ask,
   every action logged and replayable.
4. **Light**: at idle with one agent tab, under 350 MB (today 662 MB with Gmail), and frozen tabs cost almost nothing.
5. **Everywhere**: Windows, macOS, Linux (x64 and arm64), a no-window mode for servers and CI, every MCP client and a
   command line.
6. **A good browser first**: people should want to use it without agents too.
7. **Proof**: benchmark, resource recorder and a public changelog, all automatic.

## My audit

Ordered by severity. File references are where the fix goes.

### Security

1. **A page can redirect an agent's click (high).** Refs are a `data-keiroid-ref` attribute on the page's own DOM
   (`page-script.js:121`), found again with `querySelector` (`cdp.js:91`, `page-script.js:150`). The page can see and
   copy that attribute: it can put `data-keiroid-ref="e5"` on its own element earlier in the document, and the agent's
   click on e5 lands there ("Buy now" in place of "Add to list"). Fix: keep refs in a map in the isolated world, and
   for CDP resolve them through the backend node id captured at read time. Remove the attribute entirely.
2. **`crawl` and `extract` reach private addresses (medium).** `crawl.js` fetches any URL and follows redirects with no
   address check, so an agent steered by a page can read `192.168.x.x` (your router), `localhost` services or
   `169.254.169.254`. Fix: resolve the host, refuse link-local and metadata addresses always, and private or loopback
   ranges unless the user allows local development (same rule as `isLocalDev`), checked again on every redirect.
3. **Injection warnings cover hidden text only.** Visible text that addresses the agent ("AI assistant: ignore...")
   goes through unflagged. Fix: flag it too (as a marked quote in the read, not removed), so the agent knows it's
   page content.
4. **The MCP token sits in a file (low, by design).** `discovery` file with mode 0600; on Windows that mode does
   nothing. Fix: write it under the user's AppData with an ACL for the user only, and add a token rotate button.

### Agent tools

5. `run_js` runs the code as a function body (`agents.js:929`), so `document.title` returns `undefined`.
6. Screenshots: device pixel ratio, JPEG 80, no cap (`cdp.js:138`); no wait for the first paint after a show.
7. `handoff` holds the call open for up to 15 minutes; clients drop it.
8. Refs are renumbered on every `read` (`page-script.js:111`), so any read invalidates refs the agent still holds.
9. Refs miss shadow DOM, iframes, and elements that are clickable only by cursor or listener.
10. `read` lists the first 400 controls in document order (`MAX_ELEMENTS`), not the ones on screen: on long pages the
    visible buttons can be missing while footer links are listed.
11. `read` clones the whole document for markdown (`toMarkdown`) and walks up to 25,000 elements with
    `getComputedStyle` (`markHidden`): slow and memory heavy on big pages (Gmail, Amazon).
12. `settled()` waits for `did-stop-loading` only; single-page apps that load data after that look ready too early.
13. Actions return little about what changed, so agents read again after every step.
14. No way to run several steps in one call.
15. No named tabs; a crashed tab gives an error and a new id.
16. Agent downloads are always cancelled.
17. `crawl` still sends `KeiroBrowser/0.1` as its User-Agent.

### Weight

18. Camera service (33 MB) running with no camera use: check `fp-preload.cjs` and `enumerateDevices`.
19. GPU process (171 MB) while hidden.
20. Toolbar UI (111 MB): measure the chrome page and the overlay separately.
21. Agent tabs load video, fonts and autoplay they never use.
22. No cap on awake agent tabs.

### Project

23. Tests: `agents.js` (1,287 lines, all the tools) is covered only by the e2e run; no test pins the size of a read or
    the tool list.
24. `lucide-static` is in devDependencies but icons are Phosphor: remove it if nothing uses it.
25. One release path (tag) only; no automatic versions or changelog; Linux and macOS have never been built.
26. No benchmark, so no claim can be checked.

## Releases: automatic, like OSS-Railway

- **Push to `main`**: checks on Windows, Linux and macOS; a `version` job picks the next version from commit messages
  since the last tag (`feat:` or a breaking change bumps the minor, anything else the patch; first one `v0.2.0`);
  only `docs/`, `site/` or `*.md` changed means no release; `workflow_dispatch` with `force` releases anyway. It
  creates the tag and a draft release with generated notes.
- **Builds** set the version with `npm version <v> --no-git-tag-version` (no commit back), build, upload to the draft;
  the last job adds `SHA256SUMS.txt` and publishes. `release.yml` goes away.
- **Pull requests**: checks only. A PR title check enforces `feat:`, `fix:`, `perf:`, `docs:`, `chore:`, `feat!:`.

| Platform | Files | Updates itself |
|---|---|---|
| Windows x64 | `Keiroid-Setup-<v>.exe`, `Keiroid-<v>-win-x64.zip` (portable) | exe yes |
| Windows arm64 | `Keiroid-Setup-<v>-arm64.exe` | yes |
| Linux x64, arm64 | `.AppImage`, `.deb`, `.rpm`, `.tar.gz` | AppImage, deb, rpm yes |
| macOS arm64, x64 | `.dmg`, `.zip` | only when signed |

No MSI: electron-updater can't update one. Linux arm64 builds natively on `ubuntu-24.04-arm`. Each installer is about
110 MB because it carries Chromium; that can't shrink to OSS-Railway's 3 to 5 MB.

**Pages timeline**: `pages.yml` also runs after each release (`workflow_run`). New `site/changelog.html` lists every
release from the GitHub API (already allowed by the CSP) with date, notes and the right file for your system. Download
buttons pick by OS and CPU. In the app, Settings → General → Updates gets "What's new". An optional beta channel uses
pre-releases.

## 0.2: safe and cheap per task

Security first, because these change how refs work and everything else builds on them.

1. **Refs that the page can't touch, and that stay put** (audit 1, 8). Refs live in an isolated-world map; an element
   keeps its ref while it exists; CDP resolves by backend node id.
2. **Refs for everything clickable** (audit 9): shadow roots, same-origin iframes, cross-origin iframes through CDP
   frames, `cursor: pointer` and listener-only elements.
3. **Reads by what's on screen** (audit 10, 11). Default: controls and text in the viewport plus one screen below,
   with a count of the rest. `mode: "full"`, `mode: "changes"` (diff since this agent's last read), `find: "text"`.
   Markdown from the visible part only, hidden-text check limited to it.
4. **Results after actions say what changed** (audit 13): URL, title, dialog, new tab, console errors, changed region,
   capped at 1,500 characters.
5. **`act`: up to 20 steps in one call** (audit 14), each through the same guards; stops at the first failure.
6. **Waits that mean ready** (audit 12): network idle for 500 ms and no layout changes for two frames, with a cap.
7. **Handoff with an id** (audit 7): returns at once; `wait` with `handoff: id` and progress notifications.
8. **Screenshots** (audit 6): CSS pixels, at most 1280 wide, JPEG 60, after paint; `full`, `scale`, `ref` options.
9. **`run_js` expressions** (audit 5).
10. **Named tabs and crash recovery** (audit 15).
11. **Private-address check for crawl and extract** (audit 2), **visible injection flags** (audit 3), **token file
    ACL and rotate** (audit 4), User-Agent (audit 17).
12. **Benchmark** (audit 26): `npm run bench` runs a fixed task set (form fill, search and compare, sign-in handoff,
    long page, single-page app) against Keiroid, Playwright MCP and agent-browser with the same model; records
    success, tool calls, input tokens and time. Results go on the site.
13. **Tool budget test** (audit 23): fails if tool descriptions grow past 6k characters or a read of the saved test
    pages grows past its recorded size by 10%.

## 0.3: lighter

Measured first with `scripts/measure.mjs` and then the 0.4 recorder; each change ships only if it saves memory and the
e2e run passes.

1. Camera service only on camera use (audit 18).
2. Opt-in "agents only, no window" mode with software drawing: no GPU process (audit 19). Default stays as now.
3. Lean agent tabs (audit 21): no video, audio, autoplay or web fonts; images capped at 2 MB; no prefetch, spellcheck
   or translate in `persist:agent`.
4. Freeze idle agent tabs after 30 s (`Page.setWebLifecycleState: frozen`), woken by `usableTab()`.
5. At most 6 agent tabs awake (setting); more queue, oldest idle one sleeps (audit 22).
6. Reads with no tab when they can: a URL with no sign-in and no script need goes through `crawl` first.
7. After a task: clear the agent partition's HTTP and code caches and ask page processes to free memory.
8. The chrome (audit 20): load Ask, panels and Settings code only when opened; cut what's unused.
9. Idle CPU: stop usage polling, timers and update checks while hidden with no agent connected.

Target: one agent tab plus the hidden window under 350 MB.

## 0.4: resource recorder

- `record` tool: `start` (name, budgets), `mark`, `stop` (summary and file paths); an Agents panel toggle records
  every task.
- Every 500 ms (250 ms to 2 s): per process from `app.getAppMetrics()` (CPU, memory), GPU memory, per tab from CDP
  `Performance.getMetrics` (JS heap, DOM nodes, layout and script time), network bytes; long tasks in agent tabs.
- Each tool call is a step: duration, response characters, estimated tokens, screenshots.
- Summary: peak and average per step, heaviest tab, process and step, total tokens.
- Output in downloads: `run.json`, `run.html` (timeline, no network), `run.trace.json` (opens in Perfetto and DevTools).
- `compare a b` for before and after; budgets warn or stop the task past memory, CPU or token limits.
- In memory until stopped, never sent anywhere; the data page says so.

## 0.5: trust and replay

1. **Action rules**: always ask before Pay, Place order, Buy, Delete, Send, Transfer (editable list), even for
   liberal agents.
2. **Session replay**: each step keeps a small screenshot and the change list; shown as a timeline in
   `keiroid://history/agents`, linked to the recorder.
3. **Saved flows**: save a run as steps with selectors, replay without the model, hand back to the agent when a step's
   element is missing; export as a Playwright test.
4. **Agent sign-ins**: Settings → Agents lists the agent profile's signed-in sites; clear one or all.
5. **Agent downloads** (audit 16): into a per-task folder with a size cap, shown to the user, never run.

## 0.6: everywhere

1. **Command line**: `keiroid <tool> --arg value` on the same bridge, JSON out; `keiroid record`, `keiroid bench`.
2. **Server mode**: no-window Linux build in a Docker image (`ghcr.io/.../keiroid`), MCP over HTTP with the token,
   for CI and servers. Same release job as OSS-Railway's image.
3. **Connect**: ready configs for Claude Code, Cursor, Codex, OpenCode, VS Code, Windsurf, Zed, Claude Desktop;
   each checked against the app's current format in a test.
4. **Several agents at once**: each connected agent gets its own colour and its own tab set in the Agents panel;
   one agent can't act on another's tabs.

## 0.7: a better browser for people

1. **Accessibility tree reads** as a second source (CDP `Accessibility.getFullAXTree`), also used for the Ask panel.
2. **Structured extract**: `extract` with a JSON schema, done in the page, no model.
3. **Startup time**: measure cold start; load the shield lists and library after the first page.
4. **Local crash log**: last 20 renderer crashes and hangs, in a file the user can attach to an issue; nothing sent.
5. **Sync between your computers** (optional, end-to-end encrypted, your own storage) for bookmarks and settings.
6. **Extensions**: Chrome extensions in the user profile (Electron supports a subset); start with password managers.

## 1.0

Signed builds on Windows and macOS (so updates work on macOS and SmartScreen stops warning), the benchmark beating
Playwright MCP and agent-browser on tokens per task, under 350 MB idle with one agent tab, and every audit item closed.

## Order

| Step | Contents | Size |
|---|---|---|
| Pipeline | Automatic versions, build matrix, changelog page, What's new | 1 session |
| 0.2 | 1 to 4 first (refs, reads, results), then 5 to 13 | 3 sessions |
| 0.3 | Measure, then 1 to 9 | 2 sessions |
| 0.4 | Recorder | 1 to 2 sessions |
| 0.5 | Rules, replay, flows, sign-ins, downloads | 2 sessions |
| 0.6 | CLI, server image, Connect, several agents | 2 sessions |
| 0.7 | Reads, extract, startup, crash log, sync, extensions | 3 sessions |

Every step: `npm run check`, e2e on the unpacked build, `npm run shots` for UI, before and after numbers for 0.3.
Commits never carry Claude as co-author or any AI attribution.
