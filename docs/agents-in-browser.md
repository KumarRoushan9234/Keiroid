# Plan: run your agents inside Keiroid

Today apps connect to Keiroid (Settings, Agents & MCP) and drive it from their own window. This plan adds the other
direction: you type in Keiroid, the agent you pick does the work in Keiroid's tabs, and you watch.

## Which agents can be driven from inside Keiroid

| Agent | Can Keiroid command it? | How |
|---|---|---|
| Claude Code | Yes | `claude -p --input-format stream-json --output-format stream-json`, with `--mcp-config` pointing at Keiroid and `--resume` for follow-ups |
| OpenCode | Yes | `opencode serve` or `opencode acp`; `opencode run --format json` for one-off tasks |
| Codex | Yes | `codex exec --json` (not installed here, so unchecked) |
| Ollama and local models (llama.cpp, LM Studio) | Yes | Keiroid runs the loop itself over the OpenAI-compatible API, with Keiroid's tools |
| Claude API, OpenRouter and other keys | Yes | Same built-in loop |
| Claude Desktop, Cursor, VS Code, Windsurf | No | They have no way to take a command from another app. They keep connecting to Keiroid and driving it from their side |

## How it works

One panel, **Agent** (it replaces Ask): a picker, a message box, the conversation, and each tool call as a row you can
click to see the tab. Stop ends the run.

Two kinds of backend behind the same panel:

1. **Command-line agents** (Claude Code, Codex, OpenCode): Keiroid starts the program you already have installed and
   signed in to, reads its JSON stream and shows it. Keiroid never sees or stores their logins.
2. **Models** (Ollama, local, API keys): Keiroid runs the tool loop itself, calling the same tools MCP clients get.

Code shape: `src/main/runners/` with one file per backend (`claude-code.js`, `opencode.js`, `codex.js`, `model.js`),
each exposing `start(task, onEvent)` and `stop()`. Events are `text`, `tool`, `ask`, `done`, `error`.

## Safety rules (not optional)

- The runner gets only Keiroid's tools by default: no shell, no file access. Claude Code starts with
  `--strict-mcp-config` and an allow list of `mcp__keiro__*`. A folder and shell access are a per-run switch you turn on.
- Same permissions as today: agent tabs, ask before acting on shared tabs, protected fields refused, human checks
  handed to you, uploads always confirmed.
- A program is started from a path you chose or one found on PATH, with arguments as a list, never through a shell.
- Web pages never reach this panel: it lives in Keiroid's own UI.
- Local models follow injected page text more easily than large ones. With a local model, full control is off and
  every action on a signed-in site asks.

## Steps

| Step | What works | Estimate |
|---|---|---|
| 1 | Agent panel with Claude Code: send a task, stream the answer and tool calls, stop, follow up | 3 to 4 days |
| 2 | Ollama, local and API models with the built-in tool loop | 2 to 3 days |
| 3 | OpenCode and Codex | 2 days |
| 4 | History of runs, several runs side by side, one tab group per run | 3 days |

## More features worth adding

Ordered by how much they add for their size.

1. **Saved tasks**: keep a prompt that worked and run it again, with blanks to fill in.
2. **Record a flow**: you click through a site once; Keiroid turns it into a task an agent can repeat.
3. **Scheduled tasks**: run a saved task every morning, headless, with the result as a notification.
4. **Watch a page**: tell me when this price, text or section changes.
5. **Tab to agent**: right-click a tab or a selection, "give to agent".
6. **keiro://downloads** in the Library layout, next to History and Bookmarks.
7. **Extract to table**: pull a list on a page into CSV or JSON.
8. **Workspaces**: separate sets of tabs, logins and permissions (work, personal, agent).
9. **Cost and token meter** per run, for paid backends.
10. **Phone view**: approve an action or see a run from your phone.

Not planned: browser extensions, solving human checks, and agents reading saved passwords.
