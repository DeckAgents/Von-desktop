---
colors:
  light:
    background: "#ffffff"
    chrome: "#f5f5f7"
    surface-raised: "#fafafc"
    foreground: "#1d1d1f"
    muted-foreground: "#7a7a7a"
    card: "#ffffff"
    popover: "#ffffff"
    primary: "#0066cc"
    primary-foreground: "#ffffff"
    border: "#e0e0e0"
    input: "#e0e0e0"
    ring: "#0071e3"
    message-surface: "#f5f5f7"
    sidebar: "#f5f5f7"
    sidebar-row-hover: "#f0f0f0"
    sidebar-row-active: "#e0e0e0"
    sidebar-row-selected: "#e0e0e0"
    error: "#c64545"
    warning: "#d4a017"
    success: "#5db872"
    info: "#3f6f8f"
    guest: "#9a5b82"
    update: "#5db8a6"
  dark:
    background: "#181715"
    chrome: "#1f1e1b"
    surface-raised: "#252320"
    foreground: "#faf9f5"
    muted-foreground: "#a09d96"
    card: "#1f1e1b"
    popover: "#252320"
    primary: "oklch(0.571 0.21 264)"
    primary-foreground: "#ffffff"
    border: "rgba(250, 249, 245, 0.12)"
    input: "#3a3733"
    ring: "oklch(0.571 0.21 264)"
    message-surface: "#252320"
    sidebar: "#1f1e1b"
    sidebar-row-hover: "#2a2825"
    sidebar-row-active: "#302d29"
    sidebar-row-selected: "#35322d"
    error: "#d96969"
    warning: "#e0b23c"
    success: "#6fcb84"
    info: "#7fb0cc"
    guest: "#b87aa0"
    update: "#5db8a6"
typography:
  display: '"Source Serif 4", "Source Serif 4 Variable", "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
  sans: '"Source Serif 4 Variable", "Source Serif 4", "Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
  mono: '"JetBrains Mono", "JetBrains Mono Variable", ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'
  splash-wordmark: '"Bodoni MT Condensed", "Bodoni MT", "Didot", "Source Serif 4 Variable", Georgia, serif'
  weights:
    normal: 350
    medium: 400
    semibold: 500
    bold: 600
  tracking:
    display-sm: "-0.01em"
    display-lg: "-0.02em"
rounded:
  base: 8px
  sm: 4px
  md: 6px
  lg: 8px
  xl: 12px
  "2xl": 16px
  "3xl": 20px
  control: 8px
  full: 9999px
spacing:
  workspace-topbar: 52px
  workspace-topbar-wco-min: 40px
  workspace-gutter-sm: 12px
  workspace-gutter-md: 20px
  sidebar-content-inset: 8px
  sidebar-row-content-inset: 10px
  sidebar-control-gap: 8px
  floating-content-inset: 12px
  command-shell-inset: 8px
  command-content-inset: 16px
  sidebar-default-width: 256px
  sidebar-min-width: 208px
  main-content-min-width: 640px
  chat-content-comfortable: 42rem
  chat-content-wide: 72rem
  thread-details-panel: 280px
  settings-page-padding-x: 20px
  settings-page-padding-x-sm: 24px
  settings-page-padding-top: 24px
  settings-page-padding-bottom: 48px
  settings-group-gap: 24px
components:
  button:
    radius: 8px
    height-xs: "28px (24px at sm+)"
    height-sm: "32px (28px at sm+)"
    height-default: "36px (32px at sm+)"
    height-lg: "40px (36px at sm+)"
    height-xl: "44px (40px at sm+)"
    icon-default: "36px (32px at sm+)"
    active-scale: 0.97
    coarse-hit-min: 44px
  composer-shell:
    radius: 16px
    glass-opacity-light: 80%
    glass-blur-light: 12px
    glass-saturation-light: 1.14
    glass-blur-dark: 16px
    glass-saturation-dark: 1.08
  user-message-bubble:
    radius: 16px
    background: "var(--message-surface)"
    max-width: 80%
  sidebar-row:
    radius: 6px
    height-compact: 32px
    height-regular: 36px
  mode-switch:
    radius-track: 8px
    radius-thumb: 6px
    thumb-width: 34px
    thumb-height: 30px
    track-padding: 2px
  app-route-modal:
    radius-sm+: 16px
    max-height-sm+: 60rem
    max-width-sm+: 80rem
    close-transition: 150ms
    close-scale: 0.985
  settings-group:
    radius: 12px
    border: "border-border/60"
    background: "bg-card/40"
  dialog-glass:
    backdrop-blur: 4px
    shadow-light: "0 24px 64px -24px rgb(0 0 0 / 65%)"
    shadow-dark: "inset 0 1px rgb(255 255 255 / 4%), 0 24px 72px -20px rgb(0 0 0 / 90%)"
---

# Von Design System

> Grounded in the current `apps/web` application at repository HEAD — the primary desktop/web surface — with notes on the Electron shell and boot splash where they affect what users see. Internal package and storage identifiers still say `deckcode` / `deck-code`; the product name users see is **Von**.

## Overview

**Von** is an AI workspace that comes in two modes from one shell: **Chat** (a notebook-oriented, everyday assistant) and **Code** (an agentic coding workspace with projects, worktrees, terminals, previews and diffs). The same design language carries both: an editorial serif interface over warm neutrals, glass surfaces that let the conversation scroll underneath, and restrained blue accents reserved for action and focus.

### Design character

- **Editorial, not enterprise.** UI text is set in **Source Serif 4** rather than a geometric sans, with a display cut and a condensed Bodoni splash. It reads closer to a publication or an Apple-native app than to a developer dashboard.
- **Warm light / warm dark.** Light is paper-white (`#ffffff`) with an Apple-style grouped gray chrome (`#f5f5f7`). Dark is not black: canvas is warm charcoal (`#181715`) with an espresso-tinted chrome (`#1f1e1b`) and cream text (`#faf9f5`).
- **Conversation is the page; chrome floats over it.** The chat lane is centered and narrow by default (42rem). The composer is a glass card docked at the bottom over the timeline. The sidebar and topbar are quiet, translucent, and collapse out of the way.
- **One liquid accent.** Blue (`#0066cc` in light, `oklch(0.571 0.21 264)` in dark) is used sparingly: primary actions, focus rings, selection, links and the active terminal cursor (which turns teal `#5db8a6` in dark). Semantic colors (error, warning, success, info, guest, update) are muted, never neon.
- **Compact, rounded controls.** Controls are 8px-radius, 28–36px tall, with 0.97 pressed scale and generous 44px touch hit areas. Cards and the composer step up to 12–16px; modals to 16px.
- **Motion is small and purposeful.** A decelerating drawer curve for slides/pops, stepped (duty-cycled) indicator animations, a soft character fade while replies stream, and full reduced-motion fallbacks.

### North star

> A calm reading surface for work with an assistant: the answer and the prompt are the hero, the interface gets out of the way, and the depth of Code mode only appears when the user asks for it.

### Scope of this document

| Surface                          | Role in this document                                                             |
| -------------------------------- | --------------------------------------------------------------------------------- |
| `apps/web`                       | **Canonical.** Tokens, components, layout and motion below are extracted from it. |
| `apps/desktop` (Electron)        | Brief notes: window chrome, titlebar height and background colors, WCO behavior.  |
| `apps/web/index.html` boot shell | Splash screen, theme pre-paint and boot error screen.                             |
| Marketing site / mobile          | Not covered; they may reuse tokens but are not the source of truth here.          |

---

## Colors

### How color works

1. **Semantic CSS variables, not raw palette usage.** Components reference Tailwind utilities mapped to variables (`bg-background`, `text-foreground`, `bg-sidebar-row-hover`, `text-muted-foreground`, `border-border`, `ring-ring`). Raw zinc/white/black appears only inside token definitions, glass highlights and media edges.
2. **Light and dark share one role set.** `.dark` swaps the values (custom variant: `&:is(.dark, .dark *)`). `color-scheme` is set with the theme, and theme changes suppress transitions via `.no-transitions`.
3. **Themes are data.** Built-in theme id `deck-code` is labelled **Von** and lives in `packages/shared/src/themePalettes.ts`. It exposes **61 color roles** (`THEME_COLOR_ROLES`), with a light set and a `dark` variant. Custom themes saved on device (`deckcode:themes:v1`) or shipped by an environment override the same roles through `--app-theme-*` variables on `html[data-theme-id]`; theme halves can differ, and theme colors also repaint the boot splash and stage artwork where supported.
4. **Contrast is solved at runtime.** Contextual chips and other mixed surfaces pull `--contrast-*` variables computed from the active palette; the Appearance contrast setting layers `--appearance-contrast-*` on top.
5. **Contrast boost** is user-selectable in Appearance (see [Settings](#settings)). Variables: `--appearance-contrast-base: 100%`, `--appearance-contrast-boost`, `--appearance-contrast-border-boost`, `--appearance-contrast-target` (`black` in light, `white` in dark).

### Core palette (built-in Von theme)

| Role / CSS variable                   | Light                                                   | Dark                        | Used for                                    |
| ------------------------------------- | ------------------------------------------------------- | --------------------------- | ------------------------------------------- |
| `--background`                        | `#ffffff`                                               | `#181715`                   | Canvas, chat lane, page content             |
| `--app-chrome-background`             | `#f5f5f7`                                               | `#1f1e1b`                   | App frame, `html`/`body` background         |
| `--toolbar-background`                | `#f5f5f7`                                               | `#1f1e1b`                   | Top bar / titlebar strip                    |
| `--toolbar-foreground`                | `#333333`                                               | `#faf9f5`                   | Toolbar text and icons                      |
| `--toolbar-border`                    | `#e0e0e0`                                               | `rgba(250, 249, 245, 0.10)` | Toolbar hairline                            |
| `--toolbar-control`                   | `#f0f0f0`                                               | `#252320`                   | Toolbar buttons                             |
| `--toolbar-control-hover`             | `#e0e0e0`                                               | `#2a2825`                   | Toolbar button hover                        |
| `--surface-raised`                    | `#fafafc`                                               | `#252320`                   | Raised cards, dark composer glass fill      |
| `--foreground`                        | `#1d1d1f`                                               | `#faf9f5`                   | Primary text                                |
| `--card` / `--popover`                | `#ffffff` / `#ffffff`                                   | `#1f1e1b` / `#252320`       | Cards, menus, popovers                      |
| `--primary`                           | `#0066cc`                                               | `oklch(0.571 0.21 264)`     | Primary actions, links, selected indicators |
| `--primary-foreground`                | `#ffffff`                                               | `#ffffff`                   | Text on primary                             |
| `--secondary` / `--muted`             | `#f5f5f7`                                               | `#252320`                   | Subtle fills, chips, inactive controls      |
| `--secondary-foreground`              | `#333333`                                               | `#faf9f5`                   | Text on secondary                           |
| `--muted-foreground`                  | `#7a7a7a`                                               | `#a09d96`                   | Secondary text, metadata, icons             |
| `--placeholder` / `--secondary-label` | `#7a7a7a`                                               | `#8e8b82`                   | Placeholders, row metadata                  |
| `--icon-muted`                        | `#7a7a7a`                                               | `#a09d96`                   | Decorative / inactive icons                 |
| `--accent`                            | `color-mix(in srgb, var(--foreground) 7%, transparent)` | `… 8% …`                    | Hover/active wash for ghost controls        |
| `--border`                            | `#e0e0e0`                                               | `rgba(250, 249, 245, 0.12)` | Dividers and outlines                       |
| `--input`                             | `#e0e0e0`                                               | `#3a3733`                   | Input/select borders                        |
| `--ring`                              | `#0071e3`                                               | `oklch(0.571 0.21 264)`     | Focus rings                                 |

> Note: in `index.css` the dark `--card` is `#1f1e1b` while the palette file lists `surfaceOverlay`/`popover` as `#252320`; cards sit at chrome level and popovers one step above.

### Message, sidebar, mode switch

| Role / CSS variable                | Light                            | Dark                              |
| ---------------------------------- | -------------------------------- | --------------------------------- |
| `--message-surface` (`bg-message`) | `#f5f5f7`                        | `#252320`                         |
| `--message-foreground`             | `#1d1d1f`                        | `#faf9f5`                         |
| `--message-action`                 | `#333333`                        | `#a09d96`                         |
| `--message-action-hover`           | `#1d1d1f`                        | `#faf9f5`                         |
| `--sidebar`                        | `#f5f5f7`                        | `#1f1e1b`                         |
| `--sidebar-foreground`             | `#333333`                        | `#faf9f5`                         |
| `--sidebar-muted-foreground`       | `#7a7a7a`                        | `#a09d96`                         |
| `--sidebar-control-surface`        | `#f0f0f0`                        | `#252320`                         |
| `--sidebar-row-hover`              | `#f0f0f0`                        | `#2a2825`                         |
| `--sidebar-row-active`             | `#e0e0e0`                        | `#302d29`                         |
| `--sidebar-row-selected`           | `#e0e0e0`                        | `#35322d`                         |
| `--sidebar-border`                 | `#e0e0e0`                        | `rgba(250, 249, 245, 0.10)`       |
| `--mode-switch-track`              | foreground 6% mixed into sidebar | same formula                      |
| `--mode-switch-thumb`              | `#ffffff`                        | foreground 13% mixed into sidebar |
| `--mode-switch-thumb-border`       | foreground 10%                   | foreground 10%                    |
| `--mode-switch-foreground`         | `#333333`                        | `#faf9f5`                         |
| `--mode-switch-muted-foreground`   | muted 80%                        | muted 72%                         |

The sidebar is warm gray in light mode and espresso in dark mode, never pure white/black. A stage-artwork backdrop (nightly/dev builds) sits behind the top of the sidebar and fades to `--sidebar-stage-fade` (`--sidebar`) by ~92–93% down.

### Semantic accents

| Role                        | Light                          | Dark                | Notes                                    |
| --------------------------- | ------------------------------ | ------------------- | ---------------------------------------- |
| `--error` / `--destructive` | `#c64545`                      | `#d96969`           | Danger, failed runs, destructive buttons |
| `--error-foreground`        | `#a33636`                      | `#e58b8b`           | Error text/icon on tint                  |
| `--error-surface`           | error 8%                       | error `#c64545` 18% | Error banners/chips                      |
| `--warning`                 | `#d4a017`                      | `#e0b23c`           | Warnings, usage limits                   |
| `--warning-foreground`      | `#8a6a0f`                      | `#e8c46a`           | —                                        |
| `--warning-surface`         | warning 10%                    | warning 18%         | —                                        |
| `--success`                 | `#5db872`                      | `#6fcb84`           | Completed states, diff additions         |
| `--success-foreground`      | `#3f8a52`                      | `#9fe0ad`           | Diff addition text                       |
| `--info`                    | `#3f6f8f`                      | `#7fb0cc`           | Informational, modified-file tint        |
| `--info-foreground`         | `#2f5a75`                      | `#a9cfe4`           | —                                        |
| `--guest`                   | `#9a5b82`                      | `#b87aa0`           | Guest-link messages, Request status      |
| `--guest-foreground`        | `#7a4466`                      | `#d8a6c4`           | —                                        |
| `--guest-surface`           | guest 14% over message surface | same formula        | Guest message bubble tint                |
| `--update`                  | `#5db8a6`                      | `#5db8a6`           | App updates, dark terminal cursor        |
| `--update-foreground`       | `#3f8d7e`                      | `#8fd3c6`           | —                                        |

**Diffs:** `--diff-addition: var(--success)`, `--diff-deletion: var(--destructive)`, `--diff-addition-foreground: light-dark(#3f8a52, #9fe0ad)`, `--diff-deletion-foreground: light-dark(#a33636, #e58b8b)`. An alternate `data-diff-color-scheme="blue-orange"` maps additions to blue. Modified-file icons build from `info-foreground` mixed toward muted, staying blue in every theme.

### Code and terminal

| Role                                   | Light       | Dark       |
| -------------------------------------- | ----------- | ---------- |
| `--code-background`                    | `#f5f5f7`   | `#141312`  |
| `--code-foreground`                    | `#1d1d1f`   | `#faf9f5`  |
| `--terminal-background`                | `#ffffff`   | `#141312`  |
| `--terminal-foreground`                | `#1d1d1f`   | `#faf9f5`  |
| `--terminal-cursor`                    | `#0066cc`   | `#5db8a6`  |
| `--terminal-selection-background`      | primary 22% | update 30% |
| `--terminal-scrollbar` (palette)       | `#d2d2d7`   | `#3a3733`  |
| `--terminal-scrollbar-hover` (palette) | `#7a7a7a`   | `#55514a`  |

Terminals follow the page in light mode (white terminal on a white canvas) and drop to near-black in dark mode, one step darker than the canvas.

### Search highlights (in-thread find)

Rendered through the CSS Custom Highlight API, so markdown is never mutated:

| Highlight                              | Light                                                               | Dark                              |
| -------------------------------------- | ------------------------------------------------------------------- | --------------------------------- |
| `::highlight(deck-thread-find)`        | dark warm brown text on warm gold (`oklch(0.915 0.11 85)` fallback) | off-white on `oklch(0.55 0.1 85)` |
| `::highlight(deck-thread-find-active)` | `oklch(0.774202 0.151946 74.331)` background                        | same active gold                  |
| `::highlight(deck-assistant-citation)` | `primary` at runtime opacity                                        | same                              |

Theme roles `searchMatchBackground` / `searchMatchActiveBackground` override: light uses `color-mix(in srgb, #e8a55a 32%, #ffffff)` (active 58%); dark uses `color-mix(in srgb, #e8a55a 34%, #1f1e1b)` (active 60%).

### Glass and translucent materials

Glass utilities are defined in `apps/web/src/index.css` and are driven by three root knobs the user can tune in Appearance:

| Variable             | Light  | Dark   |
| -------------------- | ------ | ------ |
| `--glass-opacity`    | `80%`  | `80%`  |
| `--glass-blur`       | `12px` | `16px` |
| `--glass-saturation` | `1.14` | `1.08` |

| Utility           | Recipe                                                                                                                                                                                                                                        | Used by                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `surface-glass`   | `background` at `--glass-opacity` + blur + saturate; opaque fallback when `backdrop-filter` unsupported                                                                                                                                       | Composer context strip, floating chrome |
| `alert-glass`     | two 4% tint washes of the alert variant color over `surface-glass`; variants `error`, `info`, `success`, `warning`                                                                                                                            | Banners and attached alerts             |
| `dialog-glass`    | background at glass opacity, 10% foreground border, shadow `0 24px 64px -24px rgb(0 0 0 / 65%)`; dark adds `inset 0 1px rgb(255 255 255 / 4%)` and `0 24px 72px -20px rgb(0 0 0 / 90%)`; dark border is white 8%; opaque `--popover` fallback | Dialogs and large overlays              |
| `dropdown-glass`  | popover: 18% solid mixed into popover at glass opacity + blur, 10% foreground border                                                                                                                                                          | Menus, dropdowns                        |
| `dialog-backdrop` | `--background` 60% (dark 64%) + `backdrop-filter: blur(4px)`                                                                                                                                                                                  | Modal scrim                             |
| Composer shell    | `--chat-composer-glass-surface` (light `--card`; dark `--surface-raised`) at `--glass-opacity`, blur + saturate, 1px outline: light `rgb(0 0 0 / 8%)`; dark white 9% with a white 3% inset highlight                                          | Chat composer (see Components)          |

Glass is always over an opaque fallback path. On themes, the composer glass fill and outline remap to `--app-theme-surface-raised` / `--app-theme-toolbar-border`.

### Stage artwork and splash colors

- **Stage artwork** (nightly/dev environment identification in the sidebar, and boot splash): original Von artwork palettes live in `:root` and respond to dark mode and built-in/custom themes (`--stage-art-*`, `--stage-night-*`). They are saturated blue/violet orbital illustrations — the one place the system allows rich color, always masked out by a fade before it reaches content.
- **Boot splash artwork**: light `--boot-shell-bg: #ffffff`, shapes `#efa070` (opacity 0.72) and `#9f857e` (0.55), line `#aeadae` (0.6); dark `#181715`, shapes `#6e442c` (0.55) and `#473a36` (0.6), line `#3b3834` (0.75). The splash palette is overridden from the selected built-in or custom theme at boot (`--boot-*` variables).
- **Scrollbars**: `--app-scrollbar-width: 6px`. Light thumb `rgb(217 217 217)`, hover `rgb(191 191 191)`; dark thumb white 36%, hover white 45% (chosen to stay above 3:1 on `#000`).
- **Grain**: `surface-grain` applies `--surface-grain` as a repeating overlay texture (`background-image`, `repeat`, `--surface-grain-size`) for chrome surfaces that float above the body.

---

## Typography

### Families

| Token                      | Stack                                                                                                                                          | Role                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `--font-sans` (default UI) | `"Source Serif 4 Variable", "Source Serif 4", "Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif` | **Everything by default** — body, buttons, menus, inputs, sidebar, chat prose. The variable serif is the product's voice. |
| `--font-display`           | `"Source Serif 4", "Source Serif 4 Variable", "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`                                | Draft hero headlines, empty-state hero titles, triage hero                                                                |
| `--font-mono`              | `"JetBrains Mono", "JetBrains Mono Variable", ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace`        | Code blocks, inline code, terminals, diagnostics, keyboard hints where monospaced                                         |
| Splash wordmark            | `"Bodoni MT Condensed", "Bodoni MT", "Didot", "Source Serif 4 Variable", Georgia, serif`                                                       | The uppercase `VON` splash lockup only                                                                                    |

The fallbacks are deliberate: if Source Serif fails to load, the app degrades to Inter then the native UI stack rather than a default Times. Mono prefers concrete names because some engines map `ui-monospace` to a proportional face.

### Weights

The theme remaps Tailwind weight names so the serif sits lighter on screen than default CSS weights would:

| Utility name    | Value |
| --------------- | ----- |
| `font-normal`   | `350` |
| `font-medium`   | `400` |
| `font-semibold` | `500` |
| `font-bold`     | `600` |

Display headlines use `font-display font-normal` (350) — large sizes, light weight.

### Scale

- Tailwind's default scale is used for body/subheads: `text-xs` 12px → `text-sm` 14px (the dominant compact UI size; buttons are `text-base` then `sm:text-sm`) → `text-base` 16px → `text-2xl` 24px / `text-3xl` 30px for hero headlines.
- **Extra dense steps** registered in `@theme inline` and understood by `cn()`:
  - `text-2xs` = 11px (line-height `1 / 0.6875`) — metadata rows, badges, counters, keyboard hints, diagnostics tables, sidebar banners.
  - `text-3xs` = 10px (line-height `0.875 / 0.625`) — tiny badges and counters.
  - `text-4xs` = 8px — provider icon overlays.
  - `text-5xs` = 7px — smallest provider badge overlays.
- Display tracking: `tracking-display-sm: -0.01em`, `tracking-display-lg: -0.02em`. Hero headings use `tracking-display-sm` at base and `sm:tracking-display-lg` at `sm:text-3xl`.
- Hero rhythm (draft, empty states): `font-display font-normal text-2xl sm:text-3xl`, centered, with the Von logo mark at `size-8 sm:size-9` beside the draft headline.
- Splash wordmark: `font-size: clamp(80px, 26vw, 420px)`, weight 400, `letter-spacing: 0.015em`, `line-height: 0.9`, uppercase, non-selectable.

### Chat prose (`.chat-markdown`)

- Paragraphs, lists, blockquotes, `pre`, and table containers share `margin: 0.65rem 0`; first child `margin-top: 0`, last child `margin-bottom: 0`.
- Headings: weight 500, line-height 1.3, color `--contrast-foreground`, `margin: 1.25rem 0 0.5rem`; `h1` 1.25rem, `h2` 1.125rem, `h3` 1rem, `h4`–`h6` inherited steps.
- Tables: 100% width, collapsed borders, 0.875rem (one step under 15px prose), cells `padding: 0.45rem 0.75rem`, `text-wrap: pretty`, top-aligned; outer columns flush with prose; header cells weight 500 with a 60%-border bottom rule. Horizontal overflow scrolls rather than shrinking columns to single characters.
- Streaming: while `[data-streaming]`, new characters fade in over 220ms `cubic-bezier(0.22, 1, 0.36, 1)` (opacity only, one shot); code and Mermaid blocks fade as whole blocks over 600ms. Already-shown text never replays the fade when remounted.

### User-adjusted typography

Appearance exposes the font families plus sizes; the desktop/web app mirrors the default stacks in `appearanceFonts.ts`. Interface, prompt and code font sizes are clamped between contract `MIN_*`/`MAX_*` bounds. On phones the prompt font size is forced to `max(--font-size-prompt, 16px)` so iOS does not zoom on focus.

---

## Layout and Geometry

### Application shell

```
┌──────────────────────────────────────────────────────────────────────┐
│ Sidebar (glass/solid, resizable, collapsible) │  Workspace main       │
│  ▸ fixed toggle top-left                       │  ▸ topbar 52px        │
│  ▸ Von wordmark + Chat|Code switch             │  ▸ header/breadcrumb  │
│  ▸ New thread / New project / Plugins / …      │  ▸ chat lane (42rem)  │
│  ▸ Pinned / Projects / shelves …               │  ▸ composer overlay   │
│  ▸ avatar → Issues, Pull requests, Settings,   │  ▸ right panel        │
│    Usage limits                                │    (docs/preview/…)   │
└──────────────────────────────────────────────────────────────────────┘
```

- **Sidebar** is an off-canvas, resizable column. Default width **256px** (`16rem`), minimum **208px** (`13rem`, raised to fit the brand if needed), maximum `viewport − 640px` so the main column never drops below **640px**. Width persists in `localStorage` key `chat_thread_sidebar_width`; on narrow windows it becomes a sheet.
- A **fixed sidebar toggle** sits at the top-left over the workspace (`--workspace-controls-top`, inset by `--workspace-controls-left`/`right`, which account for safe areas and Electron window controls). On macOS desktop the toggle clears the traffic lights via `--desktop-window-controls-inset: 90px`.
- **Workspace topbar** is **52px** tall (`--workspace-topbar-height`). Under Electron's Window Controls Overlay (`.wco`) it becomes `max(40px, env(titlebar-area-height, 52px))`, with controls positioned from `env(titlebar-area-x/y/width)`. Windows/Linux Electron use `TITLEBAR_HEIGHT = 40` with a native overlay; macOS uses the 52px topbar.
- **Workspace gutter** shared by page headers and the chat lane: `0.75rem` on phones, `1.25rem` at `sm` and above, plus `env(safe-area-inset-*)`.
- **Chat lane** (`.chat-content-lane`): centered, `width: 100%`, `max-width: var(--chat-content-max-width)`.
  - _Comfortable_ (default): **42rem** (672px). Drives timeline, composer and the ChatCanvas width probe.
  - _Wide_ (`data-chat-width="wide"`): **72rem** (1152px).
  - _Full_ (`data-chat-width="full"`): **100%**.
  - Composer lane padding: `0.75rem` inline + safe areas at base, **`3rem`** inline at `sm+`.
- **HTML preview width** (`--html-preview-max-width`): defaults to the chat width; _Wide_ = 72rem, _Full_ = 100%. ChatCanvas measures it and never lays a preview out narrower than the chat column.
- **Right panel / thread details panel**: **17.5rem** (280px) default for thread details; the notebook document panel is **min 320px, 320px** default, resizable between persisted min/max (`panelWidth.ts`), and overlays the conversation below ~760px. On desktop Electron it starts below the workspace topbar (`wco:mt-(--workspace-topbar-height)`).
- **Content insets** used across chrome: sidebar content `0.5rem`, sidebar row content `0.625rem`, sidebar control gap `0.5rem`, command shell `0.5rem` / command content `1rem`, floating content `0.75rem`.

### Shape and radius scale

`--radius: 0.5rem` (8px). Tailwind radius utilities are derived in `@theme inline`:

| Utility       | Computed                     | Pixels |
| ------------- | ---------------------------- | ------ |
| `rounded-sm`  | `calc(var(--radius) - 4px)`  | 4px    |
| `rounded-md`  | `calc(var(--radius) - 2px)`  | 6px    |
| `rounded-lg`  | `var(--radius)`              | 8px    |
| `rounded-xl`  | `calc(var(--radius) + 4px)`  | 12px   |
| `rounded-2xl` | `calc(var(--radius) + 8px)`  | 16px   |
| `rounded-3xl` | `calc(var(--radius) + 12px)` | 20px   |

- **Controls** use `--control-radius: 0.5rem` (8px) via `rounded-[var(--control-radius)]`; the button's inner highlight pseudo-element uses `calc(var(--control-radius) - 1px)`.
- **Composer shell**, **user message bubbles**, **media attachments**, **app-route modal (sm+)** and **right-panel sheets** use **16px** (`rounded-2xl`). The composer's context strip stacks directly beneath the card and shares that radius.
- **Settings groups** use **12px** (`rounded-xl`); individual rows inside a grouped card are square (`rounded-none`) with `border-t border-border/50` separators so the card reads as one object.
- **Sidebar rows** use **6px** (`rounded-md`); the selected chat title's inline rename input uses 4px and a single inset ring.
- **Mode switch**: track `rounded-lg p-0.5` (2px padding), thumb `rounded-md` at **34×30px**, sliding by `translate-x-full` over 200ms ease-out.
- **Pills, avatars, presence dots, check marks** are fully rounded (`rounded-full`); avatars intentionally depart from the square-ish control language.

### Settings layout

- Settings and Usage open as **modal routes** over the app (`AppRouteModal`): a centered dialog up to **`sm:max-w-[80rem]`** and **`sm:max-h-[60rem]`**, `sm:rounded-2xl sm:border sm:shadow-2xl/40`, occupying the full viewport on phones with safe-area padding. Entry/exit: opacity and `scale-[0.985]` over **150ms ease-out**.
- Inside: a **240px** settings sidebar (`w-60`, border-e, `bg-sidebar`) that collapses to a **56px icon rail** (`max-md:w-14`); and a content column with a **48px** header (`h-12`, border-b, breadcrumb left, close/restore right).
- Page container (`WorkspacePageContainer`): `mx-auto flex w-full flex-col gap-6 px-5 pt-6 pb-12 sm:px-6`. Width presets: **readable = `max-w-4xl`**, **wide = `max-w-5xl`**, **expanded = `max-w-6xl`**.
- Settings content scrolls inside the modal; search jumps to a target, scrolls it to center, and pulses a `2px` primary inset ring for 650ms ×2 (reduced motion: focus outline only).

### Layer order (z-index)

| Layer                                             | z                               |
| ------------------------------------------------- | ------------------------------- |
| Sidebar controls / fixed toggle                   | 50 (within sidebar context)     |
| Composer overlay inside the chat column           | 20                              |
| Timeline minimap                                  | below bottom drawer             |
| Bottom terminal drawer                            | 45 (above the timeline minimap) |
| Docked sheets / right-panel overlay (`--z-sheet`) | 46                              |
| Floating preview mini-player                      | 47–49                           |
| `AppRouteModal` (Settings/Usage)                  | 50                              |
| Dialogs, popovers, menus, tooltips                | 50+                             |

### Safe areas and touch

- `pt-safe` / `pb-safe` / `pl-safe` / `pr-safe` utilities apply `max(env(safe-area-inset-*), 0px)` only on surfaces that opt into edge-to-edge rendering.
- Coarse pointers: `.pointer-coarse:after` hit expanders enforce a **minimum 44px** target on buttons; hover-only row actions switch to visible on `pointer-coarse` and `any-hover` is used for hover-reveal actions.
- `outline-offset: -2px` globally so 2px focus outlines stay inside clipped and scrollport edges.
- Viewport meta uses `viewport-fit=cover, interactive-widget=resizes-content`.

---

## Elevation and Depth

Depth is expressed with **translucency first, shadow second**. Surfaces stack: canvas → chrome/card → raised → overlay, each a single step.

### Shadow tokens

| Token                    | Value                                                                                                                               | Use                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `--shadow-composer`      | `0 1px 2px rgb(0 0 0 / 5%)`                                                                                                         | Composer card (suppressed in dark and when an attached banner carries the elevation)                               |
| `--shadow-composer-dark` | `0 14px 32px -18px rgb(0 0 0 / 75%)`                                                                                                | Documented dark composer elevation (the composer host also sets `dark:shadow-none` where glass + outline carry it) |
| `dialog-glass`           | light `0 24px 64px -24px rgb(0 0 0 / 65%)`; dark `inset 0 1px rgb(255 255 255 / 4%), 0 24px 72px -20px rgb(0 0 0 / 90%)`            | Glass dialogs/popovers                                                                                             |
| `ui/dialog` popup        | `shadow-2xl/40` (see `dialog-styles.ts`)                                                                                            | Standard dialogs                                                                                                   |
| Button                   | flat; `inset-shadow-control-highlight: 0 1px rgb(255 255 255 / 16%)`, pressed `inset-shadow-control-pressed: 0 1px rgb(0 0 0 / 8%)` | Tactile hint without a drop shadow                                                                                 |
| Settings group           | `shadow-xs/5`                                                                                                                       | Barely-there lift off the page                                                                                     |
| Mode-switch thumb        | `shadow-xs`                                                                                                                         | One-step lift inside its track                                                                                     |

### Edges and highlights

- Controls, composer shells and the modal use **1px outlines** instead of heavy borders. Dark glass surfaces add a faint top inset highlight (`white 3%` for composer, `white 4%` for dialog glass) to read as a lit edge.
- Media (images, videos in user messages) gets a `ring-1 ring-inset` edge: `black/9` in light, `white/12` in dark, so dark screenshots keep a boundary on the dark canvas.
- **Composer seam**: attached banners and the context strip meet the composer with a **10px fading shadow** over a `1rem` seam (`--background-image-composer-seam-below/above`, using `--chat-composer-attached-tint`), and the main surface overlaps the seam so the stacked pieces read as one floating glass object.
- **Topbar scroll fade**: `topbar-scroll-fade` masks the top `1.5rem` of scrolling content with a multi-stop alpha gradient plus a separate scrollbar lane so the titlebar dissolves content beneath it without a hard line.
- **Stage backdrop fade**: `sidebar-stage-backdrop` masks artwork to transparent from 55% → 92% down, with a gradient overlay that resolves to the sidebar color by 93%.

---

## Motion

### Curves and utility animations

| Token                                           | Value                                  | Notes                                                                                                                            |
| ----------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `--ease-drawer`                                 | `cubic-bezier(0.32, 0.72, 0, 1)`       | Decelerating curve for surfaces that slide or pop in (composer context, pills)                                                   |
| `--animate-skeleton`                            | `skeleton 2.4s infinite`               | One opacity breath per container, 1 → 0.55 → 1 with `steps(4)` in hold segments                                                  |
| `--animate-status-pulse`                        | `status-pulse 2s infinite`             | Long hold, stepped ramp (`steps(6)`), for live status dots                                                                       |
| `--animate-status-ping`                         | `status-ping 2s infinite`              | Burst to `scale(2)` then hold invisible (`steps(8)`)                                                                             |
| `--animate-stash-pulse-row` / `-alt` / `-count` | 1400ms                                 | Sidebar stash highlight holds 1.2s then eases back 200ms; alternating duplicate keyframes let each stash restart without remount |
| `--animate-step-in`                             | `step-in 180ms ease-out`               | One-off arrival in workflow-run timelines (fade + 4px rise); nothing loops                                                       |
| `--animate-step-ping`                           | `step-ping 520ms ease-out`             | `scale 0.7 → 1.45`, fade out                                                                                                     |
| `--animate-check-draw`                          | `check-draw 200ms ease-out`            | Stroke-dashoffset draw-in                                                                                                        |
| `live-tool-shine`                               | `2.2s steps(30) infinite`              | Text shimmer on a live tool, background-position sweep; paused unless visible; disabled for reduced motion / forced colors       |
| `live-activity-focus`                           | `2.2s steps(30) infinite`              | Soft focus sweep across the active timeline row; none under reduced motion / forced colors                                       |
| Character stream fade                           | `220ms cubic-bezier(0.22, 1, 0.36, 1)` | Per-character opacity for streaming assistant text                                                                               |
| Code/diagram reveal                             | `600ms cubic-bezier(0.22, 1, 0.36, 1)` | Opacity only on `@starting-style` while streaming                                                                                |
| Mode switch thumb                               | `200ms ease-out`                       | `translate-x`                                                                                                                    |
| Button press                                    | `scale 0.97`                           | Transform only; not applied to `aria-haspopup` triggers                                                                          |
| Modal enter/exit                                | `150ms ease-out`                       | opacity + `scale 0.985`                                                                                                          |
| Sheet / dialog backdrop                         | `200ms`                                | opacity, `bg-background/60 backdrop-blur-xs`                                                                                     |
| Mobile composer route transition                | View Transitions API                   | Shared wrapper slides with `cubic-bezier(0.4, 0, 0.2, 1)`; old/new crossfade 35–65%; draft headline exits up 6px                 |

### Motion principles

1. **Duty-cycled, not per-frame.** Indicators use long holds and stepped ramps so the compositor paints a handful of discrete frames instead of updating every vsync (the skeleton comment cites ~14 vs ~288 updates per second on 120Hz).
2. **One-shot arrivals only.** Timeline step arrivals never loop; `--visible-animation-state` pauses offscreen loops.
3. **Nothing moves layout.** Streaming, skeleton, status and press animations are opacity/transform only.
4. **Preference respected.** `prefers-reduced-motion: reduce` disables preview progress animations, live activity sweeps, stream fades and smooth settings scroll (falls back to `auto`); `forced-colors` also disables shimmer and sweep.
5. **Theme changes are instant.** `.no-transitions` zeroes transition/animation durations while the theme swaps.

---

## Components

### Boot splash (`apps/web/index.html`)

- An inline pre-React screen painted before the bundle loads: a full-viewport `#boot-shell` with an SVG background (`viewBox 0 0 1440 900`, slice-preserving) of orbit rings and soft shapes in the boot palette, and a centered card holding the **`VON`** wordmark in the condensed Bodoni stack and a thin orbit/ring loader.
- Theme is resolved before paint from stored custom themes, environment themes and follow-system preference, setting `--boot-*` variables on `<html>`/`<body>`; inline boot CSS knows light and dark backgrounds, text (`#1d1d1f` / `#faf9f5`) and shape pigments.
- Boot progress text: `min(360px, 80vw)`, 13px system UI, 70% opacity. On fatal failure the same shell swaps to a scrollable `#boot-error` screen.
- The splash hides as soon as the app marks the theme selected (`html[data-theme-selected="true"] #boot-shell`).

### App shell and sidebar

- **Brand row**: the Von wordmark in Source Serif 4 sits at the top of the sidebar, with the **Chat | Code** segmented icon switch immediately to its right (two icons: custom chat-bubbles SVG and Lucide `CodeXmlIcon` at 16px, stroke 1.9). The switch is a `role="radiogroup"` with arrow-key navigation and `aria-checked`; it slides a white (light) / lifted (dark) thumb over a tinted track. It is visible while the `chat_side` server flag is enabled.
- **Mode vocabulary** (`chatSideMode.ts`):
  - **Chat** (default on fresh profiles where enabled): `New chat`, `New notebook`, section labels `Notebooks` / `Chats`, empty notebook option `No notebook` (or start without a notebook), empty hero “Ready when you are.”, no branches/worktrees/engine approvals/folders/terminals. Messages, attachments, slash commands and the model picker remain. Notebooks get a right-hand document panel for generated documents.
  - **Code**: `New conversation`, `New project`, `Projects` / `Conversations`, plus workspace controls, engine approvals, folder attachments, terminals and the work panel.
  - Code's original wording is preserved exactly; Chat only renames the actions.
- **Sidebar thread header** (`SidebarThreadHeader`): compact action rows with Lucide icons — New thread / New conversation (`SquarePenIcon`), New project / New notebook (`FolderPlusIcon` twice or `FolderPlusIcon`/notebook), **Plugins** (`PlugIcon`) and **Artifacts** (`FileTextIcon`) are present in both modes. Labels come from `resolveChatSideActionLabels`.
- **Rows**: 32px-high (`h-8`) single-line thread/chat rows, `rounded-md`, title 14px (`text-sm`), muted by default, `bg-sidebar-row-hover` on hover, `bg-sidebar-row-selected` + `font-medium` + sidebar foreground when active. Row actions appear on hover/focus or are always visible on coarse pointers. Chat lists support inline rename (selected row swaps its title for an input with a primary-ish inset ring), row menus and multi-select.
- **Shelves** (`Sidebar.tsx`): threads group into **Working**, **Snoozed** and **Settled** shelves with persisted expand/collapse; Working is hidden in “boring” folder mode; the Settled shelf grows in pages (`SETTLED_TAIL_INITIAL_COUNT`). Section headers are ~28px (`h-7`) with `px-2`, `text-xs font-medium text-sidebar-muted-foreground`. Empty list states are quiet, `px-2 py-4 text-xs text-muted-foreground/60`.
- **Sidebar chrome footer**: avatar opens a menu with **Issues**, **Pull requests**, **Settings**, **Usage limits**; back-navigation and a usage chart icon appear in context. Settings and Usage are modal routes, not separate pages.
- **Stage identification**: on `nightly` / `dev` builds, artwork and a small `Dev`/`Nightly` pill identify the environment (mode can be `artwork`, `nightly-artwork`, `dev-artwork`, `pill`/`off` via environment identification settings), unless a theme/pill combination hides artwork.
- **Sidebar resize rail**: `SidebarRail` drag handle, clamped between the brand-derived minimum and `viewport − 640px`.

### Draft hero and empty states

- **Draft hero** (`DraftHeroHeadline`): a centered serif headline row above the composer — `font-display font-normal text-2xl sm:text-3xl text-foreground tracking-display-sm sm:tracking-display-lg`, with the Von `DeckLogoMark` (`size-8 sm:size-9`) beside a rotating first-person phrase from `DRAFT_HERO_PHRASES` (e.g. “Let's noodle”, “Ready when you are”); phrases cycle while the draft is empty. A project/notebook picker sits in the same zone (shows the current project, `No notebook`/scratch, and an “Add project”/“New notebook” action), implemented as a combobox trigger inside a tooltip with keyboard navigation.
- **Triage hero** (`TriageDraftHero`): replaces the regular heading during triage sessions; same heading-plus-one-line rhythm in `max-w-5xl`, shows the machine label, server version, and a copyable CLI command (`TRIAGE_CLI_COMMAND`) with copy state.
- **Chat empty hero** (`ChatEmptyHero`): when no chat exists yet, a full-height `SidebarInset` with `<Empty size="hero">`: hero title in display serif 24→30px, description, primary action button (“Ready when you are.”), and a WorkspacePageHeader for Electron.
- `<Empty>` sizes: `compact` (min-h-64, gap-4, p-6 → md:p-10, title 17px/24px, description 13px/18px); `default` (gap-6, p-6 → md:p-12); `hero` (gap-6, p-6 → md:p-12, display serif title 24→30px, centered, `text-balance`).

### Chat workspace

**Header (`ChatHeader`)**

- Sits inside the workspace topbar as a breadcrumb: project icon + project name (`/`) optional parent thread (`/`) current thread title, rendered in serif, truncated; thread actions appear on hover/focus. It respects Electron drag regions and provides an inset for the right-panel toggle. The header is transparent over the canvas and masked/faded by `topbar-scroll-fade` when content scrolls beneath it.
- On Electron, the top strip is a drag region; interactive controls opt out with `[-webkit-app-region:no-drag]`.

**Timeline (`ThreadTimeline` → `MessagesTimeline`)**

- Virtualized list (LegendList) inside the centered `.chat-content-lane`; inline scroll padding equals the lane padding minus the timeline gutter. `.messages-timeline-row-frame` pads rows horizontally at zero (the lane supplies the gutter). A timeline minimap runs along the scrollbar lane; the bottom terminal drawer (z 45) sits above it.
- **User messages** (`TimelineUserMessageRow`): right-aligned, `max-w-[80%]`, `rounded-2xl`, `bg-message` (`#f5f5f7` light / `#252320` dark) with `text-message-foreground`, compact `px-3 py-2`-class padding on the text; guest-link messages use `guestBubbleClassName` (tinted with `--guest-surface`). Media and file cards use `rounded-2xl` with the inset media edge ring; media-only messages drop the bubble background. Hover/focus reveals timestamp and actions on the left (`text-xs opacity-0 → 100 over 200ms`; always visible on coarse pointers).
- **Assistant messages**: no bubble — full-lane markdown (`ChatMarkdown`) directly on the canvas, with tool calls, work logs, subagent rows and workflow steps interleaved as timeline rows. Tool rows show live shimmer while running, icon + label, error tint via `--tool-error-icon`, and collapsed-by-default detail cards.
- **Timeline overlays** (`TimelineOverlays`): scroll-to-end button (pill, appears when scrolled away), workspace file drop overlay (dashed/average wash, centered label), and the thread-find bar (`ThreadFindBar`) with highlights painted through the Highlight API.
- **Banners** (`ChatBannerLane`): usage-limit recovery, feedback, fresh-session, held-send and clone banners stack above the composer in the composer stack; attached banners share the composer's glass and seam treatment.

**Composer (`ChatComposer` + `ComposerSurface`)**

- Docked at the bottom of the chat column inside a `pointer-events-none absolute inset-x-0 bottom-0 z-20` layer (on phones / empty drafts the layer can also center the expanded composer via `inset-0` flex before-spacer); the interactive stack is `pointer-events-auto max-w-(--chat-content-max-width) mx-auto`.
- **Shell** (`data-slot="composer-shell"`): `rounded-2xl`, `max-w-(--chat-content-max-width)`, glass fill `--chat-composer-glass-surface` (light `--card`, dark `--surface-raised`, theme-aware) at `--glass-opacity` with `--glass-blur` + `--glass-saturation`, 1px outline `rgb(0 0 0 / 8%)` (dark: white 9% + white 3% inset highlight), `shadow-composer` (light) and `dark:shadow-none`. With a context strip, the host paints the glass and the strip stays bare; with an attached banner, the shell hides its glass and the banner+main surface share it.
- **Main editing surface** (`data-chat-composer-main-surface`): `rounded-2xl p-px`; Tiptap rich-text editor (`composer-tiptap`) storing markdown but rendering live formatting, with markdown markers shown as non-editable widgets while the caret is on styled text. Padding switches between expanded and compact: expanded `px-2.5 pt-3 pb-2`, compact `px-2 py-1.5`; the control row uses `gap-x-0.5`.
- **Footer controls** (`ComposerFooterControls`): model picker trigger (classic pill with provider/model label and effort), attachments, slash/command trigger, mode/runtime selector, voice input indicator, send/stop button. The composer grows to fit multiline prompts; on phones the expanded hero composer morphs into the compact docked one when a chat starts (View Transitions).
- **Context strip** beneath the card: environment, worktree, branch, project, etc., in `text-muted-foreground`, `surface-glass px-2 pt-2` (or `bare`), scrollable horizontally with edge clipping.
- **States**: disabled/locked environment, starting provider, queued-run edit blocking, fresh-session armed banner, held send while images prepare, usage-limit recovery, and guest/attachment-only variants.

**Model picker (`ModelPickerContent` + sidebar + list rows)**

- Classic centered popover (≈`max-w-90`) when triggered from the composer on desktop, or a docked panel (≈`max-w-116`) where configured; glass/dropdown surface styling with 16px radius.
- Two-pane structure: left provider/favorites sidebar (provider icons, search, favorites), right virtualized model list with rows showing provider icon, model name, capability badges and check marks for the selected model; a hover/flyout effort selector (Low/Medium/High etc., rendered as label or bars per the `effortDisplay` setting); keyboard navigation with highlighted item tracking (`onItemHighlighted`).
- Provider icons use `text-4xs`/`text-5xs` overlay badges for tiny provider glyphs.

### Right panel, documents, preview, terminal and diff

- **Work panel tabs** (`RightPanelTabs`): sortable, closable tabs (dnd-kit) for preview/browser, terminal, diff, files, pull requests, devices, side chat, subagents and linked threads; a tab close button and context menu (mute/unmute, move to main screen) are provided. Tabs live in a `bg-background` surface with a subheader row; the inline preview mode shrinks the subheader to 28px (`h-7`) and removes its border.
- **Right panel sheet** (`RightPanelSheet`): on narrow windows the panel is a right-side sheet `w-[min(42vw,28rem)] min-w-80 max-w-[28rem]`, below 760px `w-[min(88vw,24rem)]`, backdrop `bg-background/60 backdrop-blur-xs`, sheet layer `--z-sheet`. In Electron WCO it starts below the topbar.
- **Notebook document panel** (`chat-side/panel/DocumentPanel`): right-hand panel for notebook chats with one tab per open generated document, filename header with **Download**, **Open in native app**, **Open folder**, **Close**, a format icon (`DocumentFormatIcon`), resizable width persisted via `panelWidth.ts`, and `DocumentViewer` / `DocumentFallbackCard` for unsupported formats. Docked beside the conversation or overlaying it on narrow windows.
- **Terminal** (`ThreadTerminalDrawer`, `PersistentThreadTerminals`): bottom drawer at z 45, light surface in light mode (`#ffffff` with `#1d1d1f` text) and `#141312` in dark; toolbar actions add tab, split horizontally/vertically, stop and trash sessions; terminal sessions persist per thread. Uses `--terminal-*` tokens so themes recolor it cleanly.
- **Diff panel** (`DiffPanelShell`): modes `inline`, `sheet`, `sidebar`, `embedded`. Header is `h-10` (`px-4`, border-b border-border/60, bg-background) in normal modes; in Electron non-sheet/sidebar/embedded modes it doubles as a drag region at `var(--workspace-topbar-height)` with `wco:pr-(--workspace-native-controls-inset)`. Inline mode uses the compact 28px transparent-border header.
- **Preview**: `ChatCanvas` measures the HTML preview lane (`--html-preview-max-width`), can render HTML artifacts wider than the chat lane via `.html-preview-lane` offsets, and a floating mini-player occupies z 47–49. Preview loading uses a 5.3s cubic-bezier progress sweep that is disabled under reduced motion.

### Settings and usage modals

- **Shell**: `AppRouteModal` (see Layout). Open state is owned by the route so Esc, close button or backdrop click returns to the previous page and keyboard guards exempt `[data-app-modal]`.
- **Sidebar nav** (`SettingsSidebarNav`): width 240px on `md+`, 56px icon rail below; grouped links with hidden headings when compact; search opens with `/` and shows a compact search overlay on narrow rails; footer at bottom. Active item uses the sidebar selected treatment.
- **Search** (`settingsSearch.ts`): indexes setting titles/descriptions/keywords; selecting a result navigates to the section, expands any collapsed panel, scrolls to center (smooth unless reduced motion) and pulses `settings-search-target-pulse` (2px primary inset ring, 650ms ×2).
- **Scope and inheritance**: settings can be device, environment, or project scoped; the scope sentence explains what the page changes, and per-row `SettingInheritance` shows where a value comes from with an option to clear a project override. Managed/remote settings render read-only with an explanatory tooltip (`PolicyTooltip`). Unavailable primary or disconnected environments show an inline notice instead of controls.
- **Grouped cards** (`SettingsGroup`): `rounded-xl border border-border/60 bg-card/40 shadow-xs/5`; rows divided by `border-t border-border/50`. A `plain` variant (`space-y-1`, no border/background) is used inside provider detail (`[data-provider-detail]`) so cards don’t nest. A provider-detail page flattens nested settings groups entirely.
- **Rows** (`SettingsRow`): title + description on the left, control on the right (`w-full sm:w-40` for selects), an optional reset button (`SettingResetButton`, undo icon, 3.5 size) shown only when the value differs from default. Selects reuse the composer picker styling constrained to bordered select dimensions (`SETTINGS_PICKER_TRIGGER_CLASSNAME`: `border-input bg-background text-sm shadow-xs/5 hover:bg-accent/50 dark:bg-input/32`).
- **Controls**: Base UI Select / Switch / Slider / Tabs / Collapsible; sliders (`.settings-slider`) draw a filled progress track offset by a `0.5rem` fill offset; collapsible panels animate height and respect reduced motion; switches and checkboxes use the primary color when on.
- **Appearance panel** (`AppearanceSettingsPanel` + `ThemeSettings`):
  - **ThemeLibrary** — theme cards with preview circles/wireframe (`STANDARD_THEME_CARDS`, `ThemePreviewCircles`, `ThemeWireframe`); modes **System / Light / Dark**; custom themes from device/environment; theme **halves** (separate light/dark selections); saving failures surface a stacked toast (“Couldn’t save theme selection — Try again.”).
  - **Colors & themes**, typography (interface/prompt/code families and sizes; advanced typography storage key `deckcode:typography-advanced`; code vs terminal font preference), **chat width** (Comfortable/Wide/Full) and **HTML preview width**, **panel animations**, **glass opacity**, **contrast** boost, effort display (label vs bars), thread details panel items, and other device-level preferences.
- **Usage limits** opens in the same modal shell; usage-limit banners and recovery flows in chat stay in sync.

### Dialogs, menus, sheets, tooltips, toasts

- **Dialog** (`ui/dialog.tsx`): Base UI Dialog + custom `useRender` helpers; managed visually by `dialog-styles.ts` (`DIALOG_POPUP_CLASS`, `DIALOG_BACKDROP_CLASS`, `DIALOG_MOBILE_SHEET_CLASS`, media variants). Backdrop uses `dialog-backdrop`; popup uses glass styling and respects Electron titlebar insets on mobile/small windows. Close button is a ghost icon button with Lucide `XIcon`.
- **Sheet** (`ui/sheet.tsx`): side sheets built on Base UI Dialog with `SheetBackdrop` (`fixed inset-0 z-(--z-sheet) bg-background/60 backdrop-blur-xs transition-all duration-200`, starting/ending opacity 0), keep-mounted option, `showCloseButton` toggle, and a right-side variant used by the work panel.
- **Menus, popovers, selects**: `dropdown-glass` surface, 10% foreground border, `rounded-xl`-class radii, keyboard-first (Base UI), with focus outline removed on the popup itself while items keep their own focus rings.
- **Tooltips** (`ui/tooltip.tsx`): Base UI tooltip with a shared hover tracker (`createTooltipHoverTracker`) so only one tooltip is open at a time; default open delay 0, provider collision padding 5px; positioned under/above with Electron titlebar awareness. Tooltips show shortcut labels where available.
- **Toasts** (`ui/toast.tsx`): stacked thread toasts; error variant used for theme-save and similar failures; auto-dismiss and manual close; glass/solid card styling consistent with popovers.
- **Command palette**: a global launcher (store + shortcut) using the command shell geometry (`--command-shell-inset`, `--command-content-inset`) over a glass backdrop; opens from the sidebar, keybindings, or the command palette store; items are 32–36px rows with icon, label and shortcut hint.

### Buttons

- `buttonVariants` (CVA): base `relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[var(--control-radius)] border font-medium text-base outline-none transition-[box-shadow,scale] sm:text-sm`.
- Press: `active:scale-[0.97]` for non-popup triggers; `will-change-[scale]` only during interaction; inner 1px highlight via `before:*` inset pseudo-element.
- Focus: `focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background`.
- Disabled: `opacity-64`, `pointer-events-none` / `aria-disabled:cursor-not-allowed`.
- Coarse pointers: `pointer-coarse:after` minimum 44px hit box.
- Sizes step down at `sm+` so touch layouts get taller targets: `xs` `h-7 → sm:h-6`, `sm` `h-8 → sm:h-7`, `default` `h-9 → sm:h-8`, `lg` `h-10 → sm:h-9`, `xl` `h-11 → sm:h-10`; icon sizes follow (`icon` 36px → 32px, `icon-sm` 32px → 28px, `icon-lg` 40px → 36px, `icon-xs` 28px → 24px, `icon-xxs` 20px, `icon-tiny` 16px). Pills (`sm-pill`) and `sm-touch` variants are fully rounded; compact `badge`-like sizes use `h-5` with 11px text.
- Variants seen in app code: default/primary, secondary, outline, ghost, destructive, link, plus `InlineButton` (borderless inline action used in prose/toasts). Provide a visible tooltip or `aria-label` for icon-only buttons.

---

## Accessibility, Internationalization and Input

- **Focus**: every interactive control has a visible `focus-visible` ring in `--ring` (2px, inset or ring-offset-1); global `outline-offset: -2px`. Search targets get a focus outline fallback if the pulse is suppressed for reduced motion.
- **Semantics**: mode switch is a `role="radiogroup"` with arrow-key handling; dialogs/sheets use Base UI Dialog with labels (`AppRouteModal` takes a label, e.g. “Settings”); tooltips are paired with accessible names; sidebar has a complementary/mobile sheet with `aria-label`.
- **Workspace focus regions**: `workspaceAreaProps(area, order, label)` tags main areas (home, settings, etc.) so F6 cycles between sidebar, main, right panel, terminal and composer. Dialog guards skip `[data-app-modal]` because those pages own their shortcuts.
- **Shortcuts**: a central keybinding registry (`shortcuts/dispatcher`, `keybindings`) drives labels, sidebar toggle, new thread, command palette, find, settings search (`/`) and navigation history; labels are formatted per platform (Mac vs Windows/Linux).
- **Hit targets**: 44px minimum on coarse pointers; hover-only actions are always shown on touch-primary devices.
- **Contrast**: contextual chips solve text contrast against mixed backgrounds at runtime; the contrast-boost setting exists because custom themes can reduce headroom; idle scrollbar thumbs are chosen to stay above 3:1.
- **Reduced motion and forced colors**: honored in CSS animations, live-tool shimmer, settings scroll, preview progress, and streaming fades.
- **Internationalization**: all UI strings go through `gt-react` (`T`, `Var`, `useGT`, `useMessages`, `msg`); strings live in `i18n/messages`. Avoid concatenating translated fragments or baking English into layout widths; use logical properties (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start`/`end`, `border-e`) and `markdownProseDirection` for RTL.

---

## Do’s and Don’ts

### Do

- Use semantic tokens (`bg-background`, `text-foreground`, `bg-sidebar-row-selected`, `border-border`, `text-muted-foreground`) rather than raw hex or Tailwind palette colors. The only sanctioned exceptions are inside token definitions, translucent glass highlights, and media edge rings.
- Keep the serif default: headings and UI use the inherited serif; reach for `font-mono` only for code, terminal, diagnostics and keyboard-hint content.
- Use `font-display` for hero/empty-state titles and draft headlines, with `font-normal` (350) and `tracking-display-sm/lg`.
- Compose the composer with `ComposerSurface.Shell / Host / Main / ContextStrip` and let the glass variables and seam styles do the work rather than hand-rolling blur or shadow.
- Respect `--chat-content-max-width` for anything in the chat lane (composer, banners, timeline width probes) so Comfortable/Wide/Full stay coherent.
- Use logical properties and `gt-react` for every visible string.
- Give icon-only controls an accessible name and tooltip; keep 44px coarse hit areas; check keyboard navigation and focus-visible rings.
- Use opacity/transform animations, pause offscreen loops with `--visible-animation-state`, and provide reduced-motion fallbacks.
- Use `rounded-2xl` for floating conversation objects (composer, bubbles, media), `rounded-xl` for grouped settings cards and popovers, `rounded-lg`/`rounded-md` for compact controls and rows.

### Don’t

- Don’t introduce pure black (`#000`) as the dark background or pure white as the dark card; dark is warm charcoal `#181715` with espresso `#1f1e1b` chrome and cream `#faf9f5` ink.
- Don’t use the blue accent as decoration or large fills; it marks primary actions, focus, selection and links. Success/warning/error/info colors are for state, not branding.
- Don’t add drop shadows to flat controls or stack multiple shadows on the same object; depth comes from surface steps, glass and a single shadow/outline pass.
- Don’t use heavy or bold serif weights: weight 350 is “normal”, 600 is the maximum bold; display titles stay at 350.
- Don’t create new arbitrary font sizes when `text-2xs`/`3xs`/`4xs`/`5xs` or the standard scale fit; don’t add raw px text sizes in components.
- Don’t nest cards inside cards in settings or provider pages (flat/plain variants or transparent nested groups exist for that).
- Don’t use hover-only affordances on touch-primary devices, and don’t abbreviate or hide labels in ways that break `gt-react` translations or RTL.
- Don’t animate `width`, `height`, `top`, or `left` for indicators (height transitions are limited to collapsible panels via AnimatedHeight); don’t leave looping animations running offscreen.
- Don’t hard-code English labels for Chat vs Code actions; use `resolveChatSideActionLabels(mode)` and `chatSideModeLabel`.
- Don’t assume the product is called “Deck Code” in user-facing copy — visible branding is **Von**; internal ids (`deck-code`, `deckcode:*` storage keys, `@deckcode/*` packages) stay as-is for compatibility.

---

## Source Map

| Area                                                                          | Where to look                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tokens, glass utilities, radius, motion keyframes, markdown prose, chat width | `apps/web/src/index.css`                                                                                                                                                                                                                                                                                                             |
| Built-in palette (61 roles, label “Von”)                                      | `packages/shared/src/themePalettes.ts`                                                                                                                                                                                                                                                                                               |
| Runtime theme application (`--app-theme-*`, contrast)                         | `apps/web/src/themePalette.ts`, `apps/web/src/appearanceContrast.ts`                                                                                                                                                                                                                                                                 |
| Font stacks and size bounds                                                   | `apps/web/src/appearanceFonts.ts`, `packages/contracts` (font-size constants)                                                                                                                                                                                                                                                        |
| Branding strings and wordmark                                                 | `apps/web/src/branding.ts`, `apps/web/src/components/DeckWordmark.tsx`, `DeckAppIcon.tsx`                                                                                                                                                                                                                                            |
| Boot splash, theme pre-paint, boot error                                      | `apps/web/index.html`                                                                                                                                                                                                                                                                                                                |
| App shell, sidebar width, topbar variables                                    | `apps/web/src/components/AppSidebarLayout.tsx`, `components/threadSidebarWidth.ts`, `components/ui/sidebar.tsx`                                                                                                                                                                                                                      |
| Sidebar content, shelves, row styles, chrome footer                           | `apps/web/src/components/Sidebar.tsx`, `components/sidebar/SidebarChrome.tsx`, `SidebarThreadHeader.tsx`, `SidebarStageBackdrop.tsx`                                                                                                                                                                                                 |
| Chat vs Code mode vocabulary and switch                                       | `apps/web/src/chat-side/mode/chatSideMode.ts`, `ChatSideModeSwitch.tsx`                                                                                                                                                                                                                                                              |
| Draft / triage / empty heroes                                                 | `apps/web/src/components/chat/DraftHeroHeadline.tsx`, `draftHeroPhrases.ts`, `TriageDraftHero.tsx`; `chat-side/notebooks/ChatEmptyHero.tsx`; `components/ui/empty.tsx`                                                                                                                                                               |
| Chat workspace, composer, timeline rows                                       | `apps/web/src/components/ChatView.tsx`, `chat/ChatComposer.tsx`, `chat/ComposerSurface.tsx`, `chat/ComposerFooterControls.tsx`, `chat/ThreadTimeline.tsx`, `MessagesTimeline.tsx`, `TimelineUserMessageRow.tsx`, `TimelineAssistantRows.tsx`, `TimelineRowParts.tsx`, `chat/ChatHeader.tsx`                                          |
| Model picker                                                                  | `apps/web/src/components/chat/ProviderModelPicker.tsx`, `ModelPickerContent.tsx`, `ModelPickerSidebar.tsx`, `ModelListRow.tsx`                                                                                                                                                                                                       |
| Right panel, tabs, documents, terminal, diff                                  | `apps/web/src/components/RightPanelTabs.tsx`, `RightPanelSheet.tsx`, `ThreadTerminalDrawer.tsx`, `DiffPanelShell.tsx`; `apps/web/src/chat-side/panel/DocumentPanel.tsx`, `panelWidth.ts`; `apps/web/src/components/chat/ChatCanvas.tsx`                                                                                              |
| Settings shell, groups, rows, appearance                                      | `apps/web/src/routes/_chat.settings.tsx`, `components/AppRouteModal.tsx`, `components/settings/settingsLayout.tsx`, `SettingsGroup.tsx`, `SettingsSidebarNav.tsx`, `AppearanceSettingsPanel.tsx`, `ThemeSettings.tsx`, `ThemePreviewCircles.tsx`, `ThemeWireframe.tsx`, `settingsSearch.ts`, `components/WorkspacePageContainer.tsx` |
| Dialogs, sheets, popovers, tooltips, toasts, buttons                          | `apps/web/src/components/ui/dialog.tsx`, `dialog-styles.ts`, `sheet.tsx`, `tooltip.tsx`, `toast.tsx`, `button.tsx`                                                                                                                                                                                                                   |
| Desktop window chrome                                                         | `apps/desktop/src/window/DesktopWindow.ts`                                                                                                                                                                                                                                                                                           |
| Component config / stack                                                      | `apps/web/components.json` (shadcn `base-mira`, Tailwind v4, zinc), `apps/web/package.json`                                                                                                                                                                                                                                          |

### Stack at a glance

React 19 + TypeScript, TanStack Router (file routes under `apps/web/src/routes`), Tailwind CSS v4 with CSS-first `@theme`, shadcn/ui on **Base UI** (`@base-ui/react`) with `base-mira` style, `lucide-react` icons, `gt-react` i18n, Tiptap rich-text composer, LegendList virtualized timeline, Zustand for UI stores, Effect atoms/state for data, and Electron for the desktop shell.

### Known gaps / caveats

- Theme colors are defined in two places that must stay in sync: the canonical `themePalettes.ts` (used for theme editing/preview/splash) and the computed CSS defaults in `index.css` (used for paint before/without JS theme application). When changing a default color, update both.
- `apps/web/public/design-skill.md` is a generic product-design checklist shipped with the app, **not** documentation of Von’s own visual system; this file is the app-specific reference.
- Mobile and marketing-site implementations were not audited for this document; some tokens are shared, but do not treat their layouts as canonical for desktop/web.
- Values here reflect repository HEAD at the time of writing (commit `717b6a7a`); if tokens diverge, the source files above win over this document.
