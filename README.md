<p align="center"><img src="src/ui/assets/logo.svg" alt="" width="72" height="72"></p>

# Keiroid

[![CI](https://github.com/KumarRoushan9234/Keiroid/actions/workflows/ci.yml/badge.svg)](https://github.com/KumarRoushan9234/Keiroid/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/KumarRoushan9234/Keiroid)](https://github.com/KumarRoushan9234/Keiroid/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**[Download](https://github.com/KumarRoushan9234/Keiroid/releases/latest)** · **[Project page](https://kumarroushan9234.github.io/Keiroid/)** · **[Your data](https://kumarroushan9234.github.io/Keiroid/docs.html#data)** · **[Changelog](https://kumarroushan9234.github.io/Keiroid/changelog.html)** · by [<img src="src/ui/assets/logo.svg" alt="" width="14" height="14"> KeiroLabs](https://keirolabs.cloud)

[![Keiroid on Amazon.in with delivery set to Bengaluru. Click to play the 45 second video.](docs/demo/landing.jpg)](docs/demo/landing.mp4)

*Recorded in the real browser, live on Amazon.in with delivery set to Bengaluru. Click to watch.*

**[The 89 second tour](docs/demo/tour.mp4)**: shields, opening files, view source, connecting coding apps, and an agent working in its own tab while yours stay put.

Keiroid is an open source browser that AI tools can drive, built on Chromium with Electron. Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Codex or any MCP client can open pages, read them, click, type and take screenshots, with the window on screen or with no window at all. It blocks ads and trackers, refuses to type into password fields, and hands anything only a person should do back to you.

**In short**

- **Yours and your agent's.** You browse as normal. Claude Code, Cursor, Codex or any MCP client works in tabs of its own, in a separate profile, and you can watch.
- **Cheaper for the model.** A long page costs an agent about 13 times fewer tokens than with Playwright MCP, measured below.
- **You stay in charge.** Sign-ins and CAPTCHAs go to you, per-site rules say what agents may touch, hidden text on pages is stripped before an agent reads it.
- **Private.** No account, no analytics, ads and trackers blocked, and a search that keeps nothing.
- **Free and open.** Apache-2.0. Windows and Linux; macOS is experimental.

**Jump to:** [Install](#install) · [Examples](#examples) · [How it compares](#how-it-compares) · [How it measures up](#how-it-measures-up) · [Your data](#your-data) · [Develop](#develop-build-and-release)

## Install

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.ps1 | iex
```

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.sh | sh
```

The scripts download the latest [release](https://github.com/KumarRoushan9234/Keiroid/releases/latest), check it against `SHA256SUMS.txt`, and start the installer. Read them first if you like: they are `install.ps1` and `install.sh` in this repository. Or download an installer from the releases page yourself. Builds are unsigned for now, so Windows SmartScreen and macOS Gatekeeper will warn.

## Which file is mine

| System | File | Needs | Status |
| --- | --- | --- | --- |
| Windows 10 or 11, 64-bit (Intel, AMD) | `Keiroid-Setup-<version>.exe` | Nothing else | Built and tested on Windows 11 |
| Windows on ARM | the same `.exe` | Runs under Windows' x64 emulation | No native ARM build, untested |
| macOS 13 Ventura or newer, Apple silicon | `Keiroid-<version>-mac-arm64.dmg` | Nothing else | Experimental: never run on a real Mac by us, not signed by Apple, and missing from some releases |
| macOS 13 or newer, Intel | `Keiroid-<version>-mac-x64.dmg` | Nothing else | Experimental, the same |
| Linux 64-bit (x86_64): Ubuntu, Debian, Fedora, Arch, openSUSE and the like | `Keiroid-<version>-linux-x64.AppImage` | A distro release its maker still supports. On Ubuntu 22.04 and newer you may need `libfuse2`, or run it with `--appimage-extract-and-run` | Built; unit tests pass on Ubuntu, the app itself has not been launched on Linux yet |
| Linux 64-bit, no AppImage | `Keiroid-<version>-linux-x64.tar.gz` | Unpack it and run the Keiroid program inside | Built, untested |
| Linux on ARM (Raspberry Pi and similar), 32-bit anything | none | | Not built |

The limits are Chromium's: Windows 10 and up, macOS 13 and up, and Linux distros that are still supported by both Chromium and their maker. There are no `.deb` or `.rpm` packages yet, so on Debian, Ubuntu, Fedora and friends use the AppImage.

From source:

```powershell
git clone https://github.com/KumarRoushan9234/Keiroid
cd Keiroid
npm install
npm start
```

Uninstalling asks whether to delete your data (history, bookmarks, saved passwords, settings, sign-ins) or keep it for a later install, and takes Keiroid out of the coding apps you connected it to. Updates never ask and never delete anything. To start clean without uninstalling, use Settings, Your data, Delete all my data: it removes every profile on this computer and restarts Keiroid empty.

## Use it from Claude Code

Settings, Agents & MCP has a Connect button for every coding app it finds. Or by hand:

```powershell
claude mcp add keiroid -- "<path to>\Keiroid.exe" "<path to>\resources\app.asar\bin\keiroid-mcp.js"
```

(Settings shows the exact line for your install.) Then ask for things in plain words.

## Examples

Real pages, browsing as if from New York, USA, driven through Keiroid's tools by a fixed script (no model) on 2026-12-18. Each clip is a recording of the run; the numbers are in [How it measures up](#how-it-measures-up).

**"What's the forecast for New York City?"** Opens the National Weather Service page for Manhattan and reads the forecast: Overnight: Partly cloudy, with a low around 38. West wind around 5 mph.

![Weather for New York City](docs/demo/nyc-weather.gif)

**"How many people live in New York City?"** Opens the Wikipedia article and asks the page for only the passages about population (`read` with `find`), instead of reading the whole article: 8,584,629 people.

![A fact from a long article](docs/demo/nyc-population.gif)

**"What's the cheapest book in the Travel category?"** Opens a bookstore, goes into the category, reads the list and compares prices: The Road to Little ..., £23.21.

![Cheapest book](docs/demo/bookstore.gif)

**"Check my balance at the bank."** A sign-in needs a person. See the next section: Checking $2,418.07.

## Sign-ins and handing a step to a person

Agents can't read or fill password, card and one-time code fields: not by typing, not with a script or DevTools, not from a screenshot, and not after "Show password". On pages that have one, `run_js` is off (your own localhost pages excepted). When a field is refused, the agent has these ways forward:

1. **Hand it to you.** The agent says what it needs, then calls `handoff`. Keiroid shows you the tab, flashes the window, notifies you, and the agent waits. You sign in, click **Done** (or leave a note for the agent), and it carries on. `background: true` lets the agent keep working elsewhere while you do it.
2. **Human checks** (Cloudflare, CAPTCHAs) are never solved by the agent. Keiroid brings the tab to you the same way.
3. **Use a sign-in you already have.** With `signed_in: true` on `open`, an agent tab gets your cookies for that one site, after you say yes. Your history, bookmarks and saved passwords stay out of reach, and every other site stays signed out. Say Always and the site joins the list in Settings, Agents & MCP, Sign-ins agents may use, where you can remove it. Agents can't edit that list. (Sites that keep the login in page storage instead of cookies won't carry over.)
4. **Hands-off.** One switch in Settings, Agents & MCP, off until you turn it on. Agents may then sign in, sign up, fill forms and use "Continue with Google" on any site, new ones included, without asking each time. Keiroid fills the passwords itself: the agent never sees them, and a new account gets a random password saved with your others. Accounts agents made are listed there. Turning it off signs agents out of everything it signed them in to.

What still asks with hands-off on: banks, government sites, payment services and mailboxes; an app that wants more of your Google account than your name, email and picture; and paying. A button that says Pay, Buy now or Place order asks every time, in every mode. Keiroid knows them by their words, so a pay button that says something unusual, or one pressed by a script, can be missed.

**Codes.** When a site sends one, Keiroid asks you for it on the notification or in the bar, whatever tab you are in, and fills it in; the agent never sees it. Turn on "Find sign-in codes in your Gmail" and it looks there first: only at unread mail from the last ten minutes, only its sender, title and first line, and nothing is opened or marked read. A code from the site's own address goes in without a question. If the mail came from another address that names the site, you are asked. Codes for payments, password resets and banks are never taken from your mail. It reads the first Google account you are signed in to in Keiroid, and no other mail service. Confirmation links in a mail are still yours to click.

![A handoff](docs/demo/bank-handoff.gif)

The clip is the "bank" task: the agent types the username, is refused at the password field, asks for help, a person (played by the test script through the real page and the real Done button) signs in with a password and a code, and the agent reads the balance. [`site/shots/handoff.jpg`](site/shots/handoff.jpg) shows the bar.

## How it compares

Playwright MCP is built for tests. Chrome DevTools MCP is DevTools for a coding agent. BrowserOS is an open source Chromium fork with its own agents. Comet, Dia and Atlas bring their own assistant. Keiroid is the one you browse in all day, which your own AI apps share with you. Pick tools to compare, filter rows and see the totals on the [project page](https://kumarroushan9234.github.io/Keiroid/#compare).

<!-- compare:start -->

✅ yes · ◐ partly · ❌ no · ❔ not checked, counted for nobody

|  | **Keiroid** | Playwright MCP | Chrome DevTools MCP | BrowserOS | Comet, Dia, Atlas |
| --- | :---: | :---: | :---: | :---: | :---: |
| **A browser you live in** | | | | | |
| Your own browsing: history, bookmarks, passwords | ✅ | ❌ | ◐ | ✅ | ✅ |
| Driven by the AI apps you already use, over MCP | ✅ | ✅ | ✅ | ✅ | ❌ |
| Search and page reading without opening a tab | ✅ | ❌ | ❌ | ❔ | ❔ |
| **Trust and safety** | | | | | |
| Agents get their own profile, apart from yours | ✅ | ✅ | ✅ | ❔ | ❔ |
| Hands a sign-in or CAPTCHA to you mid-task | ✅ | ❌ | ❌ | ❔ | ❔ |
| Allow, ask or block per site, for agents | ✅ | ❌ | ❌ | ❔ | ❔ |
| Hidden prompt-injection text removed from what agents read | ✅ | ❌ | ❌ | ❔ | ❔ |
| Ad and tracker blocking built in | ✅ | ❌ | ❌ | ◐ | ❔ |
| No analytics, no account | ✅ | ✅ | ◐ | ❔ | ❌ |
| **Openness** | | | | | |
| Open source | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Where others are ahead** | | | | | |
| Extensions | ❌ | ❌ | ✅ | ◐ | ❔ |
| Firefox and WebKit as well as Chromium | ❌ | ✅ | ❌ | ❌ | ❌ |
| Runs in CI and Docker | ❌ | ✅ | ✅ | ❔ | ❌ |
| Scheduled tasks and memory | ◐ | ❌ | ❌ | ✅ | ◐ |
| Built-in assistant, nothing to connect | ◐ | ❌ | ❌ | ✅ | ✅ |
| **Measured against Playwright MCP** | | | | | |
| Tokens to read a long page | 5,067 | 66,325 | _not measured_ | _not measured_ | _not measured_ |
| Tokens to compare two pages | 274 | 490 | _not measured_ | _not measured_ | _not measured_ |
| Tokens for the tool list, on every call | 2,953 | 4,407 | _not measured_ | _not measured_ | _not measured_ |
| Cost to finish four sample tasks | $0.15 | $0.39 | _not measured_ | _not measured_ | _not measured_ |
| Tokens for a first look at a single-page app | 157 | 82 | _not measured_ | _not measured_ | _not measured_ |

**Row by row, how Keiroid compares**

| Against | Keiroid ahead | Level | Keiroid behind |
| --- | ---: | ---: | ---: |
| Playwright MCP | 12 | 5 | 3 |
| Chrome DevTools MCP | 9 | 4 | 2 |
| BrowserOS | 1 | 4 | 3 |
| Comet, Dia, Atlas | 3 | 4 | 1 |

Answers are from each project's own documentation, December 2026. The measured rows are this repository's benchmark and exist only for Playwright MCP, the one we ran. Keiroid loses on extensions, other browser engines, CI and Docker, and on the first look at a single-page app.

<!-- compare:end -->

## How it measures up

Agents pay for every tool Keiroid lists and everything its tools return, on every call. So Keiroid starts agents with the everyday tools and lists the rest only when asked (`more`), and returns less: a page is clean markdown plus the controls on screen, `find` returns only matching passages, and after a click it says what changed.

<!-- charts:start -->

**What an agent pays before it does anything**

|  | Tools listed | Tokens, on every call |
| --- | ---: | ---: |
| **Keiroid** | 21 | 2,953 |
| Playwright MCP | 25 | 4,407 |

**The first look at a page** (tokens the tool returns)

| First look at a page | Keiroid | Playwright MCP |
| --- | ---: | ---: |
| Fill a form | `███████` 107 | `████████████████` 260 |
| Compare two pages | `█████████` 274 | `████████████████` 490 |
| Read a long page | `█` 5,067 | `████████████████` 66,325 |
| Use a single-page app | `████████████████` 157 | `████████` 82 |

```mermaid
xychart-beta
    title "Tokens on first look, Keiroid as % of Playwright MCP"
    x-axis ["Fill a form", "Compare two pages", "Read a long page", "Use a single-page app"]
    y-axis "% of Playwright MCP" 0 --> 200
    bar [41, 56, 8, 191]
    line [100, 100, 100, 100]
```

**The whole task** (list prices, no caching)

| Cost to finish the task | Keiroid | Playwright MCP |
| --- | ---: | ---: |
| Fill a form | `████████` $0.05 | `████████████████` $0.10 |
| Compare two pages | `████████` $0.02 | `████████████████` $0.04 |
| Read a long page | `████` $0.04 | `████████████████` $0.16 |
| Use a single-page app | `███████` $0.04 | `████████████████` $0.09 |

```mermaid
xychart-beta
    title "Cost per task, Keiroid as % of Playwright MCP"
    x-axis ["Fill a form", "Compare two pages", "Read a long page", "Use a single-page app"]
    y-axis "% of Playwright MCP" 0 --> 100
    bar [50, 50, 25, 44]
    line [100, 100, 100, 100]
```

**Real pages, no model**

| Real-site run | Tool calls | Seconds | Tokens returned | Cost |
| --- | ---: | ---: | ---: | ---: |
| Weather for New York City | 2 | 11.1 | 1,440 | $0.02 |
| A fact from a long article | 2 | 6.2 | 1,667 | $0.02 |
| Find the cheapest well-rated book in a category | 4 | 7.8 | 4,171 | $0.05 |
| A sign-in that needs a person (password and a code) | 7 | 9.0 | 316 | $0.06 |

**Memory**

| Fresh Keiroid on Windows | Processes | Memory | CPU |
| --- | ---: | ---: | ---: |
| Idle, one tab | 5 | 307 MB | 2.1% |
| Five pages open | 11 | 770 MB | 30.3% |

<!-- charts:end -->

How these were made, and what they don't show:

- **No model was used.** `npm run bench -- --script` plays the same fixed plan through Keiroid and [Playwright MCP](https://github.com/microsoft/playwright-mcp) on four pages served from this computer, and counts what each tool returned. Cost is worked out from that, at Sonnet 5.5 list prices without caching ($2 and $10 per million tokens), with about 4 characters to a token. A real model may take more or fewer steps, so read these as a comparison, not a bill. `npm run bench -- --model claude-sonnet-5-5` runs the real thing if you have a key.
- **Keiroid is not smaller everywhere.** On the single-page app the tool returns more than Playwright on first contact (157 against 82 tokens) because Keiroid waits for the page to settle and shows it; Playwright's first snapshot was still empty. The big gap is the long page (about 5,000 against 66,000 tokens).
- **Memory:** a fresh Keiroid on Windows with a throwaway profile, from `node scripts/measure.mjs`. The five-page figure (11 processes) was taken while heavy news and code sites were still loading.
- **Real-site runs** are one run each, on one day, from one connection. The "New York" part is the time zone, location and language the tab reports, not a VPN.
- The tables and charts above are text, written by `npm run charts` from the JSON in `docs/bench` and `docs/demo` (`npm run charts -- --check` fails if they drift); clips by `node scripts/demo/run.mjs` and `python scripts/demo/make-video.py`.

## Dual use

The same abilities that let an agent do your chores can be pointed at things you wouldn't want done: scraping a site that forbids it, trying stolen passwords, posting at scale, reading an account you shouldn't have, getting around a site's bot protection. Keiroid is a tool, and what it is used for is the person's responsibility: follow the terms of the sites you use and the law where you are.

What Keiroid does to make misuse harder, and to keep you in charge:

- **It keeps agents away from passwords, cards and codes, and never solves a human check.** Both go back to a person. `npm run e2e:safety` tries to get past the first on a fake bank. It knows a secret field by its type, name or label, so a site that marks one in no way at all can still be missed.
- **Your sign-ins stay yours.** Agents work in a separate profile with none of your logins. Sharing one site's sign-in is a question you answer each time, until you say Always for that site, or turn on hands-off for all but the sensitive ones.
- **Web pages have a harder time giving it orders.** No browser can rule that out. Text a person can't see is removed, text that reads like instructions to an AI is flagged, and a page can't forge or redirect a click.
- **It won't reach your private network.** `crawl` and `extract` refuse private and local addresses, including after redirects and DNS tricks.
- **Local only.** The agent server listens on `127.0.0.1`, needs a token kept in a file only you can read, and refuses requests from web pages.
- **You can see and stop it.** Every call is in a timeline (time, site, how long); Pause stops all agents at once; site rules can block, ask or allow per site; no `file:` URLs, no downloads by agents.

What it can't do: stop you from asking an agent to do something harmful with your own accounts. Report a weakness in [SECURITY.md](SECURITY.md).

## Develop, build and release

```powershell
npm install
npm start               # run the browser
npm run check           # types, unit tests, brand and design checks
npm run bridge          # the native MCP bridge (needs Rust; optional)
npm run dist            # Windows installer in dist\Keiroid-Setup-<version>.exe
npm run dist:dir        # the app folder without the installer
```

`npm run e2e` drives a built browser through the MCP bridge and needs throwaway folders so it never touches your own profile: set `KEIRO_E2E_EXE` to `dist\win-unpacked\Keiroid.exe`, and `KEIRO_DATA_DIR`, `KEIRO_PROFILES_ROOT`, `KEIRO_CONNECT_HOME` and `KEIRO_DOWNLOADS_DIR` to empty temp folders (it refuses to run without `KEIRO_DATA_DIR`). `npm run e2e:signin` tests shared sign-ins the same way.

**Releases are automatic.** Every push and pull request is checked on Windows, macOS and Linux. A push to `main` that changes more than docs or the site then:

1. picks the next version from the commit messages since the last tag (0.5.0, 0.5.1, 0.5.2 and so on; only a breaking change, `feat!:`, makes it 0.6.0; the first release uses `package.json`),
2. makes a draft GitHub release with generated notes,
3. builds the installers for Windows, macOS and Linux into it,
4. adds `SHA256SUMS.txt` and publishes it.

Use Actions, CI, Run workflow with "force" to release a docs-only change. Installed browsers download updates in the background (Settings, General, Updates, which also has Check now) and install on restart. Builds are unsigned until the signing secrets in `.github/workflows/ci.yml` exist, and macOS can't update itself while unsigned.

Coming from Wayline or Keiro Browser: the profile folder moves to `%APPDATA%\Keiroid` on first start, and Connect replaces the old `wayline`, `keiro-browser` and `keiro` MCP entries with `keiroid`.

## Connect an AI app

Settings, Agents & MCP lists every coding or AI app on this computer with a Connect button. Expand one to see the exact change first; config files get a `.bak` copy. Or add it yourself:

```powershell
claude mcp add keiroid -- node "<path to>\bin\keiroid-mcp.js"
```

Installed builds come with a small native bridge (Rust, `native/bridge`, about 1 MB of memory per connected app), so Node isn't needed; Settings shows the right line, and an Update button for apps connected before it existed.

If Keiroid isn't running, the bridge starts it with no window and waits for it, so an MCP client works from a cold start. Set `KEIRO_NO_LAUNCH=1` to turn that off.

Everyday tools: `search`, `extract`, `crawl`, `tabs`, `open`, `read`, `click`, `type`, `choose`, `press`, `act` (up to 20 steps in one call), `scroll`, `navigate`, `hover`, `wait`, `handoff`, `dialog`, `screenshot`, `run_js`, `close`. Optional tools are off until the agent calls `more` (or you choose All under Settings, Agents & MCP, Tools agents see): `console`, `network`, `har`, `devtools`, `upload`, `pdf`, `drag`, `save`, `shields`, `newtab`, `browser`, `settings`, `usage`, `history`, `downloads`.

`read` takes `find="text"` (only matching passages), `all=true` (every control) and `mode="changes"` (only what changed since the last read). `open` takes `signed_in` and `name`.

- `browser`: status, show or hide the window, switch to a tab, open a URL in your tabs.
- `settings`: read settings; with full control, change theme, accent, background, search engine, shields, toolbar, startup and more.
- `usage`: memory and CPU per process.
- `downloads`: the files it got; with full control yours too.
- `flow`: save what it did, run it again.
- `crawl` reads a page over plain HTTP when it can (much lighter than a tab), uses a site's `llms.txt`, and only opens a tab for pages that need JavaScript.

**From a terminal:** the same program runs one tool and prints the answer. `keiroid-mcp tools` lists them; tabs stay open between commands for 15 minutes. Settings has the full path.

```powershell
keiroid-mcp open https://example.com
keiroid-mcp read tab=3
```

**Answer in the chat:** turn on "Answer in the agent's chat too" and yes-or-no questions also show in apps that support it (MCP elicitation). It is off by default because the app passes on your answer, so it could answer for you. Paying is only ever answered in Keiroid.

Playwright and Puppeteer: set a DevTools port in Settings, Advanced, restart, then connect to `http://127.0.0.1:<port>`. Anything that connects there has full control, so leave it off unless you need it.

## No window

Run `Keiroid --background` (or `npm start -- --background`), or let the bridge start it. The window stays hidden with a tray icon; pages keep rendering, so read, click and screenshot all work. With "Keep running in the tray when closed" on (Settings, General), closing the window does the same. Agents can call `browser` `show` or `hide`. Click the tray icon to bring it back.

## Control levels

Settings, Agents & MCP:

- **Ask** (default): agents get their own tabs and profile, with none of your logins. Your tabs are off limits unless you share one. Actions on a shared tab ask you once "No stops for agents" is off; it is on by default.
- **Full control**: agents can also use your tabs without asking, read history and downloads, show or hide the window and change settings. Private tabs and Settings stay off limits, and agents can never change their own permissions, ports or API keys.
- **Autonomous**: full control, and closing the window doesn't quit. Keiroid keeps running in the tray so agents can keep working; quit from the tray icon. If a human check comes up, the window comes back and asks you.

Either way:

- Text a person can't see is removed before an agent reads the page. Hidden text written as instructions to an AI is reported.
- Page text reaches the agent fenced as untrusted.
- Password, card and code fields can't be read or filled by any tool, and scripts are off on pages that have one (localhost excepted). Before you take over a tab, it is loaded again if an agent ran a script in it.
- Outside localhost, `devtools` only does layout, styles and speed: no input, scripts, cookies, storage or response bodies.
- Agents can't open `file:` URLs. A file they download waits until you allow the site, and programs are never downloaded.
- An upload asks you every time, with the file's full path. Files that hold keys or passwords (`.env`, SSH and signing keys, browsers' password files, anything with a private key inside) are refused without asking.
- After an agent has read one of your own pages, going to a site you have never visited asks you first, because an address can carry what it read. The same goes for a script it runs on a page: nothing it sends reaches such a site before your yes, and after a no that page reaches nothing new.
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

- **Keiro** (KeiroLabs): without a key, a few searches a day with no key. With a key from [platform.keirolabs.cloud](https://platform.keirolabs.cloud) you choose **Search** (better quality) or **Lite** (cheaper, from $0.03 per 1,000). The key and billing live on the platform; Keiroid stores the key encrypted.
- **The rest:** Google, Bing, DuckDuckGo, Brave Search, Startpage, Kagi, Ecosia, Qwant and more, then code and reference sources: GitHub, Stack Overflow, MDN, npm, PyPI, crates.io, NuGet, Maven, Hacker News, Wikipedia, arXiv and others. Add your own (`https://...?q=%s`).

Each has a keyword: type `gh chromium` or `so rust lifetimes` to use another engine once, or a keyword and Tab. Type `@` to pick from a list. The address bar suggests pages from your bookmarks and history; nothing you type leaves the browser for suggestions.

## Google account

Google refuses sign-in from apps it doesn't recognise as a browser. Two ways in, both in Settings, Accounts:

- **Sign in**: Google's own page in a tab. With "Google sign-in compatibility" on, Google's account pages see Keiroid as Chrome.
- **Sign in with Edge / Chrome / Brave**: if Google still says "This browser or app may not be secure", sign in in a fresh window of that browser; Keiroid copies only the Google session cookies and closes it. Keiroid never sees your password.

## Passwords

After you sign in somewhere, a bar offers to save the password (or update it). On a page with a saved login, the key in the address bar fills it, only on the exact site it was saved for and only when you click. Settings, Passwords lists saved logins to copy (the clipboard clears after 30 seconds) or delete, and imports a CSV from Chrome, Edge, Brave, Firefox or Bitwarden.

Each password is encrypted with your system's keychain (Windows DPAPI, macOS Keychain). Passwords never reach the browser's UI or any agent.

**Password app:** Keiroid can fill from 1Password or Bitwarden instead, through their own command-line programs. **Keys for agents:** save an API key with the sites it is for; an agent asks for it by name, Keiroid types it, and the agent never sees it.

## History, bookmarks, profiles

Ctrl+D bookmarks a page. Ctrl+H opens history, Ctrl+Shift+O bookmarks. Settings, Your data imports bookmarks and history from Chrome, Edge, Brave and Arc, whose spaces become Spaces and whose folders become bookmark folders (never passwords or cookies), clears history, and manages profiles. Each profile is its own folder with its own logins, history and window.

## Tabs

Your tabs come back when you restart; only the one you were on loads. Ctrl+Shift+T reopens the last closed tab. Right-click a tab to pin, mute, duplicate, share with agents, or close the others. Ctrl+Shift+N opens a private tab: in-memory, never in history or the password manager, wiped when the last one closes. Background tabs you haven't used for 5 minutes sleep and reload when you come back.

## Spaces

A space is a set of tabs with its own name and colour, for work, home or one project. Switch with the button beside the tabs, Ctrl+Shift+1 to 9, or Ctrl+K. In Settings, Spaces a space can get its own sign-ins, so two accounts of the same site sit side by side, and agents can be kept out of it. Spaces you aren't using sleep.

- **Preview a link:** Shift+click. Esc goes back; one button keeps it as a tab.
- **Link rules:** which site opens in which space. Links from other apps can open in a small window instead.
- **Auto-archive:** unused tabs close after 12 hours, 1, 7 or 30 days, if you turn it on. Never pinned ones, and you can reopen them.
- **Boosts:** right-click a page to hide a part, or change its font and colours. Your own CSS works, scripts don't.

[Coming from Arc?](https://kumarroushan9234.github.io/Keiroid/arc.html) lists what is where, and what is missing.

## Flows

Save what an agent did and Keiroid repeats it without an AI: no tokens, the same steps, on a schedule if you like. Each run stops at your time and memory limits, and Keiroid tells you when it fails or the result changes. If a step no longer fits the page, an agent can mend it. Settings, Flows, or the agent's `flow` tool.

## Everyday

- **Undo:** Ctrl+Z outside a text box, or Ctrl+K, takes back the last closed tab, settings change or removed bookmark.

- **Command palette (Ctrl+K):** commands, open tabs, history, bookmarks and engines in one box.
- **Find in page (Ctrl+F)**, **reader mode (Alt+R)**, **downloads (Ctrl+Shift+J)**, **print (Ctrl+P)**, **full screen (F11)**.
- **Files on your computer:** Ctrl+O, a path typed or pasted in the address bar (`C:\docs\a file.pdf`, quotes from "Copy as path" are fine), or a file dropped on the tab strip opens web pages, PDFs, pictures and text in a tab. **View page source (Ctrl+U)** and **Save page as** (menu or Ctrl+K) are there too. Agents still never open `file:` pages.
- **Coding:** on `localhost` pages a Dev button shows console errors and failed requests, copies them for an agent, and picks an element's selector, HTML and styles.
- **Ask panel (Ctrl+J):** type a task and an agent you pick does it in Keiroid's tabs while you watch: a model (Claude, any OpenAI-compatible one, or one on this computer) or an installed Claude Code, OpenCode or Codex. Ctrl+Shift+C copies the page as markdown.

## Notifications

Messages stack in the bottom-right corner above the page, pause while you hover, and merge when they repeat. Downloads finish with Open and Show in folder. When the window is hidden, minimised or behind another app, important ones (errors, agents needing you) also show as system notifications; Settings, General, Notifications sets All, Important or Off.

## Look

Light, dark or follow the system; an accent colour; text size, font and corner roundness; and new tab backgrounds (Glow, Mist, Dots, Grid, your own gradient or picture). The new tab holds your search box, shortcuts and widgets (Today, Clock, Calendar, Countdown, Notes, Tasks, Bookmarks, Recent, System, Working now), placed where you want them in Settings, Home. Bricolage Grotesque, Instrument Sans and JetBrains Mono are bundled (OFL). Icons are Phosphor (MIT); `node scripts/icons.mjs` regenerates `src/ui/icons.js`. Motion follows your system's reduce-motion setting.

## Memory and disk

Memory saver (Settings, General, on by default) keeps tabs on the same site in one process, drops the spare page process and keeps audio in the main process; restart to apply. The usage panel shows private memory per process, the number Task Manager shows by default. An empty window uses about 300 MB; each extra site adds roughly 60 to 150 MB. The disk cache is capped at 128 MB. The installer is large because it carries its own copy of Chromium.

**Limit** makes the longest unused tabs sleep once Keiroid goes over 1, 2 or 4 GB. **Light mode** draws without the graphics card and saves about 200 MB; video and 3D run slower. **Pictures and fonts in agent tabs** can be switched off to save memory and data. An agent's tab nobody used for a minute stands still until the next call.

## Your data

Everything stays in one folder on your computer (`%APPDATA%\Keiroid` on Windows). Passwords and keys are encrypted with your system's keychain. Nothing is sent to KeiroLabs unless you use Keiro search, and that runs with zero data retention by default. Keiroid has no analytics, crash reporting or telemetry. The full list of what is stored and what leaves your computer is on the [data page](https://kumarroushan9234.github.io/Keiroid/docs.html#data) (`site/docs.html`).

## Project page and plans

`npm run site` builds and serves the project page (`site/`) on port 5186; GitHub Actions publishes it to GitHub Pages. `docs/ROADMAP.md` has the plan from 0.2 to 1.0.

## Not yet

A Chromium fork, Chrome extensions, sync, code signing. macOS and Linux installers are built by CI but have not been tried on those systems. The plan is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Licence, name and logo

The code is Apache-2.0 (`LICENSE`, `NOTICE`). The names Keiroid and KeiroLabs and the logo are KeiroLabs trademarks and are not covered by the licence: forks are welcome, but ship under their own name and logo. See `TRADEMARKS.md`.

`src/shared/brand.js` holds the name, maker and logo paths. `npm run check` (and CI) runs `scripts/check-brand.mjs`, which fails if they change, and `.github/CODEOWNERS` asks for the owner's review on those files. That stops accidental edits in this repository; it can't stop a fork from editing its copy, which is what the trademark policy is for.
