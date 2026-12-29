<p align="center"><img src="docs/logo.svg" alt="" width="72" height="72"></p>

<h1 align="center">Keiroid</h1>

<p align="center"><b>A free browser for you and your AI agents.</b><br>By <a href="https://keirolabs.cloud">KeiroLabs</a></p>

[![Latest release](https://img.shields.io/github/v/release/KumarRoushan9234/Keiroid?label=latest)](https://github.com/KumarRoushan9234/Keiroid/releases/latest) [![Released](https://img.shields.io/github/release-date/KumarRoushan9234/Keiroid?label=released)](https://github.com/KumarRoushan9234/Keiroid/releases/latest)

**[Download for your system](https://kumarroushan9234.github.io/Keiroid/)** · **[All downloads](https://github.com/KumarRoushan9234/Keiroid/releases/latest)** · **[Docs](https://kumarroushan9234.github.io/Keiroid/docs.html)** · **[Changelog](https://kumarroushan9234.github.io/Keiroid/changelog.html)**

[![An agent finds an SSD on Amazon and stops at the payment. Click for the film, 77 seconds.](docs/shots/keiroid.gif)](https://kumarroushan9234.github.io/Keiroid/demo/film.mp4)

**[Watch the film, 77 seconds](https://kumarroushan9234.github.io/Keiroid/demo/film.mp4)**

Claude Code, Codex, Cursor or any MCP client works in tabs of its own while you carry on in yours. When a page needs a password, a code or a payment, it comes to you.

> **The code is coming.** Press **Star** at the top of this page to help others find Keiroid.

## Install

| System | State |
|---|---|
| **Windows** | Where we use and test it |
| **Linux** | Experimental |
| **macOS** | Experimental, and missing from most releases |

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.sh | sh
```

Or take a file from the [latest release](https://github.com/KumarRoushan9234/Keiroid/releases/latest). The scripts check the download against `SHA256SUMS.txt`. Builds are unsigned for now, so Windows SmartScreen will warn.

## Connect your agent

1. Open Settings, Agents & MCP.
2. Press Connect next to your coding app.
3. In Claude Code, Cursor or OpenCode, type `/keiroid` and what you want. In Codex it is `$keiroid`.

Any other MCP client can copy its config from the same page. AI tools can read everything Keiroid does in [llms.txt](https://kumarroushan9234.github.io/Keiroid/llms.txt).

## Three real jobs

| | | |
|---|---|---|
| [![Three breads on Blinkit with their price per 100 g](docs/demo/groceries.jpg)](https://kumarroushan9234.github.io/Keiroid/demo/groceries.mp4) | [![25 jobs in a sheet](docs/demo/jobs.jpg)](https://kumarroushan9234.github.io/Keiroid/demo/jobs.mp4) | [![The same book in two shops](docs/demo/books.jpg)](https://kumarroushan9234.github.io/Keiroid/demo/books.mp4) |
| **The cheapest bread, by weight.** It put it in the Blinkit cart and stopped at the payment. | **25 jobs in one sheet.** Backend jobs in Bengaluru from the past week, read from LinkedIn. | **The same book for ₹113 less.** ₹649 at Bookswagon, ₹536 at Amazon. |

Click a picture to play it. Recorded on 27 December 2026, with labels added and waiting time cut. Prices change.

## Things to ask for

| You want | Type |
|---|---|
| **An Amazon cart, filled** | `/keiroid find a 65 W USB-C charger under ₹2,000 on amazon.in, deliver to 560001, and put the best rated one in my cart` |
| **An order, up to the last button** | `/keiroid reorder the coffee I bought last month, same address, and stop before you pay` |
| **A job search** | `/keiroid find 10 remote frontend jobs posted this week, and put title, company, pay and link in jobs.csv` |
| **A job application, filled in** | `/keiroid fill in this application from my resume.md and leave anything you are unsure about to me` |
| **Your own site, checked** | `/keiroid check localhost:3000 on a phone and a desktop, and fix what is broken` |
| **The same thing every morning** | `/keiroid check the price of this page and save it as a flow that runs every day at 9` |

## What your agent never gets

| | What happens instead |
|---|---|
| **Passwords** | You type them, or Keiroid fills the saved one on its own site. Password fields are closed to agents. |
| **Sign-in codes** | You type the code, or Keiroid fills it if you turned that on. The agent is only told that it worked. |
| **Card numbers** | Card fields are closed to agents, and paying asks you every time, in every mode. |
| **API keys** | The agent asks for a key by name. Keiroid types it, only on the sites you chose. |
| **Private tabs** | Agents cannot see or open them. |

[![An agent is refused at a password field](docs/demo/sign-in.jpg)](https://kumarroushan9234.github.io/Keiroid/demo/sign-in.mp4)

- **Your sign-ins stay yours.** Agents have a profile of their own, until you share a tab, lend a sign-in or give full control.
- **CAPTCHAs come to you.** Agents are not allowed to click or solve them.
- **Files are checked.** A file that holds keys or passwords is refused.

An agent does see the pages you let it work on, and anything you paste in its chat. So never paste a password there. [What is stored, and what leaves your computer](https://kumarroushan9234.github.io/Keiroid/docs.html#data)

## Working together

It asks on the page and waits until you press Done. It never takes your cursor, and it goes on working with the window closed.

## Light on memory

Set a limit of 1, 2 or 4 GB and the tabs you left longest ago sleep. A tab on screen, in a call, playing sound or holding something you typed stays awake.

The same ten websites open for one minute, on one Windows computer in December 2026, one run:

| | Memory | Processes |
|---|---:|---:|
| Chrome | 2,670 MB | 45 |
| **Keiroid** | 2,077 MB | 19 |
| **Keiroid, limit set to 1 GB** | 628 MB | 5 |

## How it measures up

A long page costs an agent about 13 times fewer tokens than with Playwright MCP (5,067 against 66,325).

A fixed script, with no model, played the same plan through both on four test pages on one Windows computer in December 2026, and counted what each tool returned. The gap is widest on long pages. On a single-page app Keiroid returned more on first contact (157 tokens against 82).

## The search inside it

Keiroid's own search is the [KeiroLabs Search API](https://platform.keirolabs.cloud/register), and your apps can use it too.

| | |
|---|---|
| **From $0.03** | per 1,000 lite searches, on a plan |
| **2,000 free credits** | no card |
| **KEIRO20** | 20% off any plan |
| **Zero data retention** | on paid plans, for every call |

**[Get your key](https://platform.keirolabs.cloud/register)** · [Pricing](https://keirolabs.cloud/pricing)

## Help

[Report a problem](https://github.com/KumarRoushan9234/Keiroid/issues) · [Report a security problem privately](SECURITY.md)

Free to use, under the [Keiroid licence](LICENSE). For now this repository holds the installers and the project page.
