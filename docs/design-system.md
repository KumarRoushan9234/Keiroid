# Keiro design system

One page. Anything new in the browser's own UI (toolbar, panels, menus, notices, Settings, keiro:// pages) follows it.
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
| `--bg` | Window, tab strip |
| `--surface` | Toolbar, active tab, panels, cards |
| `--raised` | Inputs, code, menus, segmented control track |
| `--line` | Borders and separators (1px) |
| `--fg` | Text |
| `--muted` | Secondary text, idle icons (3:1 at least on every background) |
| `--accent` / `--accent-fg` | Primary action, focus ring, selection |
| `--agent` | Anything an agent did or wants |
| `--good` / `--danger` | Shields and success / errors and destructive actions |
| `--hover` / `--press` | Row and button states (fg at 6% / 10%) |

## Spacing
4px grid: **4, 8, 12, 16, 24, 32** (plus 20, 40, 48, 64 for big layout). 1 and 2px are hairlines only.
Older CSS has some off-scale values, counted in `scripts/design-baseline.json`; the count may only go down.

## Type
Geist for UI, Geist Mono for shortcuts, code and numbers in tables, Instrument Serif only for the new tab title.

| Size | Use |
|---|---|
| 11 | Section labels (600, uppercase, 0.06em), shortcuts in menus |
| 12 | Small secondary text, chips, segmented control |
| 13 | Default UI text |
| 14 | Settings rows |
| 16 | New tab search |
| 20 | Settings page titles |
| 28 | Setup steps |
| 44 | New tab title |

Weights: 400 body, 500 buttons and labels, 600 titles.

## Shape and elevation
Radius: `--r-sm` 6 (small buttons, chips in rows), `--radius` 8 (buttons, rows, inputs), `--r-lg` 12 (menus, notices,
cards), `--r-xl` 16 (panels, sheets). Pills use 999.

| Level | Recipe |
|---|---|
| Flat | No border, sits on its parent |
| Raised | `--raised` background, or a 1px `--line` border |
| Pop | `--shadow-pop` (inset highlight, soft drop, 1px line ring), for menus, popovers, panels, the palette |

## Motion
Tokens in `ui.css`: `--ease` (out-expo, things arriving), `--spring` (toggles), `--t-fast` 120ms (hover, press),
`--t` 200ms (menus, chips, small moves), `--t-slow` 320ms (panels, notices, page entrance).
Press is `scale(.96)` (`.98` for big tiles). Everything stops under `prefers-reduced-motion`.

## Recipes
- **Row**: 32px (menus) or 40–48px (panels, Settings), 8px radius, 12px side padding, hover `--hover`.
- **Card / group**: `--surface`, `--r-lg`, rows inside separated by 1px `--line`.
- **Toggle**: the `switchButton()` in `controls.js`.
- **Segmented control**: `.seg`: `--raised` track with 2px padding, the chosen item on `--surface` with a ring.
- **Buttons**: `.btn` (neutral), `.btn.primary` (accent), `.btn.danger`; `.icon` for 32px icon buttons; `.pill` for toolbar status.
- **Menu**: `src/main/menus.js` + `src/ui/menu.*`. Build items like an Electron template (label, icon, accelerator,
  enabled, checked, danger, submenu, click) and call `menus.show(items, point)`. Never `Menu.popup()`; only the tray
  menu stays native.
- **Popover / palette**: pop elevation, `--r-lg`, `pop` entrance.
- **Panel (sheet)**: `#panel`: inset 8px from the window, `--r-xl`, pop elevation, `slide-in`.
- **Notice**: `Notices.show()`; kinds info, success, error, attention.
- **Badge**: `badge(text, kind)` in Settings.
- **Empty state**: one short line in `--muted`, centred; no illustration.

## Checklist for anything new
1. Use the recipes and tokens above; add a recipe here if you need a new one.
2. Add the new surface to `scripts/shots.mjs`.
3. `npm run check` (types, tests, brand and design checks).
4. Start the test browser (see CLAUDE.md) and run `npm run shots`; look at every image at 375, 768, 1280 and 1920, dark and light.
5. Report what works, what isn't done and what wasn't checked.
