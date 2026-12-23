# Keiroid design system

One page. Anything new in the browser's own UI (toolbar, panels, menus, notices, Settings, keiroid:// pages) follows it.
Neutral greys and ink, with very little colour, and small mono labels. The project page (`site/site.css`) uses the same fonts and its own warmer colours.
`npm run check` enforces the parts a script can check (`scripts/check-design.mjs`); `npm run shots` is how you look at the rest.

## Principles
- One purpose per surface. No taglines, no helper text under controls; fix the layout instead of adding a label.
  The About page's story and its one KeiroLabs ad are the only exceptions.
- Quiet by default. Show state only when it needs the user (an agent asking, a download finishing), never "busy" noise.
- Same recipe everywhere: a menu looks the same from the toolbar, a tab or a page.

## Colour
Only theme variables, set from `src/shared/themes.js`. Never a hex or rgb value in UI code; black or white with alpha is
allowed for shadows. Gradients only in the logo and the new tab backgrounds.

| Token | Role |
|---|---|
| `--strip` | Tab strip and the window buttons |
| `--bg` | Page background: Settings, the new tab, history |
| `--surface` | Toolbar, active tab, panels, cards, menus, notices |
| `--raised` | Inputs, code, chips, segmented control track, the chosen row |
| `--line` | Borders and separators (1px) |
| `--fg` / `--bg` | Text; swapped (ink with paper text) for the main button |
| `--muted` | Secondary text, idle icons (3:1 at least on every background) |
| `--on` / `--on-fg` | State: on, chosen, focused. Ink, or the accent colour the user picked |
| `--accent` / `--accent-fg` | Links, progress, drop marks, the bookmark star. Nothing else is orange |
| `--agent` | Anything an agent did or wants (the logo's blue) |
| `--good` / `--danger` | Shields and success / errors and destructive actions |
| `--hover` / `--press` | Row and button states (fg at 8% / 12%) |

## Spacing
4px grid: **4, 8, 12, 16, 24, 32** (plus 20, 40, 48, 64 for big layout). 1 and 2px are hairlines only.
Older CSS has some off-scale values, counted in `scripts/design-baseline.json`; the count may only go down.

## Sidebars
The sidebar of a page (Settings, History, Bookmarks) never goes away: 224px, 184px under 760px (Settings: 720px), and under
560px its icons only (56px), opening over the page on hover or keyboard focus.

## Type
Instrument Sans for text (`--sans`), Bricolage Grotesque for titles and big numbers (`--display`), JetBrains Mono for
labels, shortcuts and code (`--mono`). All three ship in `src/ui/assets/fonts` (OFL). A font chosen in Settings replaces
the first two.

| Token or size | Use |
|---|---|
| `--label` (11 mono, 0.06em; section labels uppercase) | Section labels, shortcuts, times |
| `--fs-xs` 11 | Hints under a row |
| `--fs-sm` 12 | Secondary text, chips |
| `--fs` 13 | Default UI text |
| 16 display | Panel titles, the brand name |
| 28 to 32 display, -0.035em | Page and step titles, big numbers |
| 40 display | Welcome, reader titles |

Use the tokens, not px, for 11 to 13, so the Text size setting moves them. Weights: 400 body, 500 buttons and labels,
600 to 700 titles.

## Shape and elevation
Few and small corners: `--r-sm` and `--radius` 4 (buttons, rows, inputs, switches, badges), `--r-lg` and `--r-xl` 8 (menus,
notices, panels, cards). Every curve is continuous (G2, `corner-shape: squircle` in `ui.css` and `pages.js`). Only status
dots are true circles. No pills.

| Level | Recipe |
|---|---|
| Flat | No border, sits on its parent |
| Raised | `--raised` background, or a 1px `--line` border |
| Pop | `--shadow-pop` (soft drop, 1px line ring), for menus, popovers, panels, the palette |

## Motion
Tokens in `ui.css`: `--ease` (out-expo, things arriving), `--spring` (toggles), `--t-fast` 120ms (hover, press),
`--t` 200ms (menus, chips, small moves), `--t-slow` 320ms (panels, notices, page entrance).
Press is `scale(.96)` (`.98` for big tiles). Everything stops under `prefers-reduced-motion`.

## Recipes
- **Row**: 32px (menus) or 36–48px (panels, Settings), 4px radius, 8–16px side padding, hover `--hover`.
- **Card / group**: `--surface`, `--r-xl`, rows inside separated by 1px `--line`.
- **Toggle**: the `switchButton()` in `controls.js`.
- **Segmented control**: `.seg`: `--raised` track with 2px padding, the chosen item on `--surface` with a ring.
- **Buttons**: 32px. `.btn` (outline), `.btn.primary` (ink), one per view, `.btn.danger`; `.icon` for 32px icon buttons.
- **Toolbar status**: `#status > .pill`: a plain 32px icon button. The icon's colour is the state (`--good` protecting,
  `--agent` connected, `--danger` page errors), a mono count beside it, a small blinking dot while an agent acts.
- **Menu**: `src/main/menus.js` + `src/ui/menu.*`. Build items like an Electron template (label, icon, accelerator,
  enabled, checked, danger, submenu, click) and call `menus.show(items, point)`. Never `Menu.popup()`; only the tray
  menu stays native.
- **Popover / palette**: pop elevation, `--r-lg`, `pop` entrance.
- **Panel (sheet)**: `#panel`: inset 4px from the window, `--r-xl`, pop elevation, `slide-in`.
- **Notice**: `Notices.show()`; kinds info, success, error, attention. A tinted 32px tile says the kind, title over body, one
  filled action. The same `key` changes the card in place. `quiet` when the window already shows it (the agent bar).
- **Agent bar**: what is needed on the first line, who and where under it, then time left, note and buttons; the line along
  the bottom runs out with the time.
- **Badge**: `badge(text, kind)` in Settings.
- **Empty state**: one short line in `--muted`, centred; no illustration.

## Checklist for anything new
1. Use the recipes and tokens above; add a recipe here if you need a new one.
2. Add the new surface to `scripts/shots.mjs`.
3. `npm run check` (types, tests, brand and design checks).
4. Start the test browser (see CLAUDE.md) and run `npm run shots`; look at every image at 375, 768, 1280 and 1920, dark and light.
5. Report what works, what isn't done and what wasn't checked.
