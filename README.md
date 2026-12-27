<p align="center"><img src="docs/logo.svg" alt="" width="72" height="72"></p>

# Keiroid

[![Latest release](https://img.shields.io/github/v/release/KumarRoushan9234/Keiroid?label=latest)](https://github.com/KumarRoushan9234/Keiroid/releases/latest) [![Released](https://img.shields.io/github/release-date/KumarRoushan9234/Keiroid?label=released)](https://github.com/KumarRoushan9234/Keiroid/releases/latest)

**[Download](https://github.com/KumarRoushan9234/Keiroid/releases/latest)** · **[Project page](https://kumarroushan9234.github.io/Keiroid/)** · **[Your data](https://kumarroushan9234.github.io/Keiroid/docs.html#data)** · **[Changelog](https://kumarroushan9234.github.io/Keiroid/changelog.html)** · by [KeiroLabs](https://keirolabs.cloud)

[![Keiroid on Amazon.in. Click to play the 45 second video.](docs/demo/landing.jpg)](docs/demo/landing.mp4)

**A free browser for you and your AI agents.** Claude Code, Codex, Cursor or any MCP client works in tabs of its own while you carry on in yours. It hands sign-ins and payments back to you, and nothing is sent to us.

## Search that keeps nothing, from the KeiroLabs team

The search inside Keiroid is the [KeiroLabs Search API](https://platform.keirolabs.cloud/register), and your own apps can use it too.

| | |
|---|---|
| **From $0.03** | per 1,000 lite searches, on a plan |
| **2,000 free credits** | no card |
| **KEIRO20** | 20% off any plan |
| **Zero data retention** | on paid plans, for every call |

**[Get your key](https://platform.keirolabs.cloud/register)** · [Pricing](https://keirolabs.cloud/pricing)

## Things to ask for

Connect your coding app once (Settings, Agents & MCP, Connect), then type these in Claude Code, Cursor or OpenCode.

| You want | Type |
|---|---|
| **An Amazon cart, filled** | `/keiroid find a 65 W USB-C charger under ₹2,000 on amazon.in, deliver to 560001, and put the best rated one in my cart` |
| **An order, up to the last button** | `/keiroid reorder the coffee I bought last month, same address, and stop before you pay` |
| **A job search** | `/keiroid find 10 remote frontend jobs posted this week, and put title, company, pay and link in jobs.csv` |
| **A job application, filled in** | `/keiroid fill in this application from my resume.md and leave anything you are unsure about to me` |
| **Your own site, checked** | `/keiroid check localhost:3000 on a phone and a desktop, and fix what is broken` |
| **The same thing every morning** | `/keiroid check the price of this page and save it as a flow that runs every day at 9` |

Keiroid stops at the pay button every time, in every mode. Passwords and sign-in codes stay with you.

## Install

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.sh | sh
```

The scripts check the download against `SHA256SUMS.txt`. Builds are unsigned for now, so Windows SmartScreen will warn. macOS is experimental and missing from most releases.

Then open Settings, Agents & MCP and press Connect next to your coding app. In Claude Code, Cursor or OpenCode, type `/keiroid` and what you want.

AI tools can read everything Keiroid does in [llms.txt](https://kumarroushan9234.github.io/Keiroid/llms.txt). Connected agents get the same from its `guide` tool.

## You and your agent, at the same time

- **It asks, you answer on the page.** When an agent needs you, the page comes to you with a place to write back. It replies there, and waits until you press Done.
- **It never takes your cursor.** Agents open and load pages without touching what you are typing.
- **It works with the window closed.** Keiroid folds into the tray, and you can answer from the notification.

## Light on memory

Memory got expensive: Bloomberg found some prices at [more than ten times](https://www.bloomberg.com/graphics/2026-ai-boom-memory-chip-shortage/) what they were in January 2025. So Keiroid uses less, and lets you cap it.

- **A limit you set:** 1, 2 or 4 GB. Over it, the tabs you left longest ago sleep, and come back when you click them.
- **Idle tabs sleep** after five minutes, sooner when your computer runs low. Agents' tabs stand still between steps.
- **Never the wrong one:** a tab on screen, in a call, playing sound or holding something you typed stays awake.

The same ten websites open for one minute, on one Windows computer in December 2026, one run:

| | Memory | Processes |
|---|---:|---:|
| Chrome | 2,670 MB | 45 |
| **Keiroid** | 2,077 MB | 19 |
| **Keiroid, limit set to 1 GB** | 628 MB | 5 |

## How it measures up

A long page costs an agent about 13 times fewer tokens than with Playwright MCP (5,067 against 66,325).

A fixed script, with no model, played the same plan through both on four test pages on one Windows computer in December 2026, and counted what each tool returned. The gap is widest on long pages. On a single-page app Keiroid returned more on first contact (157 tokens against 82).

## Help

[Report a problem](https://github.com/KumarRoushan9234/Keiroid/issues) · [Report a security problem privately](SECURITY.md)

Free to use, under the [Keiroid licence](LICENSE). This repository holds the installers and the project page, not the code.
