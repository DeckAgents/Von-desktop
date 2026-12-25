## What's New in v1.0.4

### Composer & Queued Prompts Redesign

- **OpenCode-style two-row composer:** Refined the composer with a `10px` radius, single hairline ring, soft dark top-lit inner bevel, glass blur, crisp `28×28` send/stop button, and smooth native line-wrap height transitions (`useSmoothEditorHeight`).
- **Cleaner control layout:** Removed the bar below the composer (`Local checkout · main · Full access`), placed `+` and voice dictation on the left, and moved the model selector, effort bars, and send/stop button to the right.
- **Fixed width in wide/full modes:** Locked the composer to `--chat-composer-max-width: 42rem` so it stays comfortable and compact even when chat messages expand in wide or full width mode.
- **Queued prompts drawer:** Stacked queued messages cleanly flush on top of the composer without an extra dark backing halo, matching the tasks menu design.

### Context Usage Sidepanel

- **Top-bar context button:** Added an OpenCode-style progress ring and compact token count button on the top bar immediately left of the terminal toggle.
- **OpenCode context breakdown panel:** Ported OpenCode's Context panel (`tab.js`, `tab_charts.js`, `tab_ledger.js`, `palette.js`) using Von's semantic theme tokens:
  - Header with progress ring, `%`, `used / max`, clickable `Cache hit %`, **Raw** JSON inspector, and download button.
  - Segmented needle rail with auto-compact threshold tick.
  - Bruls-Huizing-van Wijk squarified treemap with diagonal-hatch `Unattributed` remainder and hover tooltips.
  - Temporal dot-grid bar chart with **Added / Total / Cache** modes.
  - **Session** and **Setup & rules** ledger cards with bidirectional hover/selection linking and expandable item drilldowns.

### Instant Revert, Animations & AI Working Titles

- **Universal instant prompt revert:** Enabled the Revert/Undo button on every user message across all chats (even when checkpoints or baselines are missing). Clicking reverts instantaneously in `0ms`, restores the prompt into the composer with zero confirmation modal, leaves files untouched (`restoreFiles: false`), and drops AI context in the background.
- **Smooth send & revert animations:** Refined message send entrance (`.oc-user-send-enter` with clock-skew tolerance) and replaced abrupt removals with a smooth `grid-template-rows: 1fr → 0fr` fade-and-lift collapse (`.oc-revert-exit`).
- **Collapsed AI working groups by default:** Live and finished AI working groups now stay collapsed until clicked, with smooth `OcActivityLabel` / `OcDrum` / `OcInlineSwap` transitions whenever labels or icons update.
- **AI-generated 2–4 word titles:** Added the `server.summarizeWorkGroup` RPC reusing `TextGeneration.generateThreadTitle` to generate crisp 2–4 word action titles (for example `searching sports news`, `fixing the auth`) that crossfade smoothly onto collapsed working rows.
