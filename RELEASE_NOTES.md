## What's New in v1.0.3

### Tool Call & AI Answer UI Redesign

- **OpenCode-inspired timeline and motion:** Rebuilt tool rows, work groups, assistant responses, shell cards, error cards, and file accordions with crisp transitions, shimmer/radar activity indicators, animated word-by-word adaptive streaming, and smooth critically damped height folds (`apps/web/src/components/chat/opencode/`).
- **Live token-by-token streaming by default:** Re-enabled the `token` response streaming mode with smooth adaptive drip (`paragraph` and `turn` remain selectable in Threads settings).
- **Improved markdown and code presentation:** Updated markdown tables, command output panels, message copy buttons, and live streaming prose rendering to match the new motion system.

### Inline Diff Pipeline Fix

- **Full diffs for large edits:** Fixed Antigravity edits on files larger than 8 KB losing their change when `oldText`/`newText` were tail-truncated before diffing. Compact unified patches (up to 30 KB, CRLF-normalized, 3-line context) are now computed from full content before truncation.
- **No fake or corrupted diffs:** Stopped the ACP adapter and `WireProjection` from synthesizing diffs out of `[Earlier output truncated]` tails, removed HTML entity unescaping that corrupted literal `&lt;`/`&gt;`/`&amp;` in HTML files, and enabled checkpoint diff recovery even when older saved items contain identical truncated snippets.
- **Cleaner split diff rendering:** Rewrote inline file diffs around `@pierre/diffs` split view with full-width red/green highlights, word-level emphasis, a compact file header with `+N -M` counts, and automatic line wrapping (`overflow: "wrap"`) so long lines never clip horizontally.

### Provider Management & Reliability

- **Account management actions:** Added inline **Add another account** and **Disconnect** actions to connected provider cards with confirmation and clean error reporting.
- **Web search detection in ACP:** Broadened ACP web search detection so native and natural-language web search calls classify correctly.
- **Typecheck fixes:** Resolved strict `exactOptionalPropertyTypes` and Effect error-channel issues in `WorkflowStore`, `TanStackSourcePullRequestProvider`, `tanStackSourceJson`, `OcFold`, and `opencode` test imports (`vite-plus/test`).
