# Keiro Browser — PRD

## Problem
AI agents (Claude Code, Claude Desktop, Cursor, browser-use) need a real browser. Today they either drive your personal Chrome — with your logins, open to prompt injection from any page — or a headless browser you can't see. Ad and tracker blocking is a separate fight. KeiroLabs search, extraction and KeiroLake storage live in other apps.

## User
Developers and AI-heavy users who run coding agents and want a private, open source browser that agents can drive safely.

## Core flow
1. Browse normally: tabs, address bar, Keiro search, Brave-style shields on by default.
2. Connect an agent with one command. It gets its own **agent workspace**: separate profile and agent tabs that show in your tab strip.
3. The agent searches (Keiro), opens pages, reads them as clean markdown, clicks, types, takes screenshots, and reads console and network logs. A bar shows what it is doing, and Stop ends it.
4. You can share one of your own tabs with agents. On shared tabs, every action asks you first.
5. Save any page to KeiroLake, or copy it as LLM context.

## In scope (v0.1)
- Chromium via Electron, KeiroLabs branding, light/dark, keyboard shortcuts.
- Shields: EasyList/EasyPrivacy-class lists (Ghostery engine), Standard/Strict, per-site off, custom rules, live counts.
- Agent server: MCP (Streamable HTTP on 127.0.0.1, bearer token) plus a stdio bridge for any MCP client. Optional CDP port for Playwright/Puppeteer (off by default).
- Injection shield: agents read a clean view with hidden text removed and reported; password and card fields are never typed into; page text is labelled as untrusted.
- Dev tools for agents: console messages, network log, screenshots.
- Keiro search page, `?query` for Deep Search, Keiro extract.
- Ask panel: chat about the page with Claude or any OpenAI-compatible model (Ollama, KeiroLake gateway, OpenRouter).
- Copy page or all tabs as markdown context. Save to KeiroLake.
- Action log per agent.

## Out of scope (v0.1)
Real Chromium fork and rebrand at the binary level, Chrome Web Store extensions, sync, mobile, auto-update, installers, action replay.

## Success check
- `npm run check` passes (types plus unit tests).
- Claude Code connected over MCP opens a page, reads it, clicks a link and reads the console; every action appears in the bar and the log.
- On a known ad-heavy page, the shields count goes up and ads are gone; turning shields off for that site brings them back.
- A page with hidden "ignore previous instructions" text is reported to the agent and not passed through.
