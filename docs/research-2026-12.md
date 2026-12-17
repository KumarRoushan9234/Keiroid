# Market and name research, December 2026

Sources: web searches on 2026-12-09 (KeiroLabs search). Product claims are from each vendor's site or third-party reviews, not tested by us.

## Is it a browser?

Yes. It renders the web with real Chromium, has tabs, history, bookmarks, passwords, downloads, private tabs and an address bar, and it is what people browse with. Being built on Electron doesn't change that; Min and Beaker were Electron browsers too. What it lacks next to Chrome: extensions, sync, and the security-patch speed of a browser vendor (Electron follows Chromium within weeks, not days).

Category: an **agentic browser**, specifically the kind your existing AI apps drive (over MCP) rather than one with its own built-in assistant.

## Similar products

| Product | What it is | Open source | How agents get in | Note |
|---|---|---|---|---|
| BrowserOS / BrowserOS neo | Chromium fork with built-in agent; neo is a browser just for agents | Yes, AGPL-3.0 (~11.7k stars) | Built-in MCP server (53+ tools), Go CLI | Closest competitor: same "connect Claude Code, Cursor, Codex" pitch, plus scheduled tasks, memory, workflow builder, uBlock MV2 |
| Perplexity Comet | AI browser around Perplexity's assistant | No | Its own assistant | Research-focused, desktop and mobile |
| Dia (The Browser Company) | AI browser with built-in assistant | No | Its own assistant | |
| Opera Neon | Agentic browser, paid agent features | No | Its own agents | Subscription |
| ChatGPT Atlas | OpenAI's browser with Agent Mode | No | Its own agent | One source reports OpenAI shut it down in August 2026 (unverified) |
| Kite (AgentKite) | AI-native browser customised by natural language | No | Its own | |
| Aside, Yab | AI browsers named in 2026 roundups | No | Their own | |
| Clawbrowser | Chromium "anti-detect" browser with MCP for agents | No | MCP, CDP | Built to evade bot detection; not a direction for us |
| AgentsRoom, agent-browser, Charlotte, Chrome DevTools MCP, Playwright MCP | Automation tools that drive Chromium for agents | Mixed | MCP | Tools, not browsers people live in |

## Where Wayline is different

- Your existing AI apps (Claude Code, Cursor, Codex…) drive it; no built-in assistant or account needed.
- Two levels: agents in their own profile by default; full control only when you choose it. Hidden-text removal and untrusted-page fencing on everything agents read.
- Works with no window (tray), and the MCP bridge starts it on demand.
- Human checks go to the human instead of being "solved".
- KeiroLabs search with zero data retention built in; private engines first.
- Electron, so it's lighter to build and ship than a Chromium fork, but heavier on disk than a native browser and without extensions.

## Is the name "Wayline" taken?

Yes, in the same category:

- **Wayline Browser** — an iPhone web browser on the App Store (waylinebrowser.com). Same name, same product type.
- wayline.com — an AI front desk for property managers.
- wayline.io — game-dev tools (sprite maker).
- wayline.app — a flight-tracking app.

Shipping a browser called Wayline risks confusion and a trademark complaint from the iPhone browser. Not checked: trademark registries (USPTO, EUIPO, India); a lawyer or a registry search should confirm before launch.

**Keiro** (as in KeiroLabs): no browser found with the name. It's used by unrelated products (a numerology app, a kids' robotics coding app, a small Node routing library). "Keiro Browser" ties the browser to the KeiroLabs brand you already own.
