# 9Router (Headless Vendor Build for Von)

This directory vendors a stripped, headless derivative of [decolua/9router](https://github.com/decolua/9router) under the MIT License (see [`LICENSE`](./LICENSE)).

- **Upstream repository:** `decolua/9router`
- **Upstream base commit:** `e6214d7` (`v0.6.5`, 2026-12-22)
- **License:** MIT (Copyright (c) 2024-2026 decolua and contributors)

## Von headless patch set (relative to `e6214d7`)

1. **Dashboard / CLI / docs stripped:** Removed dashboard UI pages/components, `cli/`, `gitbook/`, and extra UI dependencies (`@dnd-kit/*`, `@xyflow/react`, `monaco-editor`, `recharts`, `zustand`, `material-symbols`). Root route renders a minimal headless status page.
2. **Loopback-only binding & token guard:** `custom-server.js` defaults `HOSTNAME=127.0.0.1`. `src/dashboardGuard.js` fails closed when `VON_ROUTER_HEADLESS=1`: requires `VON_ROUTER_TOKEN` (constant-time comparison) on all routes except `/api/health` and `/callback`, and blocks `/dashboard`, `/login`, `/landing`, `/api/combos`, `/api/cli-tools`, `/api/tunnel`, `/api/proxy-pools`, `/api/headroom`, `/api/pxpipe`, and `/api/cloud` with 404.
3. **Strict `DATA_DIR` isolation:** `src/lib/dataDir.js`, `open-sse/utils/writableDataDir.js`, `src/lib/mitmAliasCache.js`, `src/mitm/paths.js`, `src/lib/updater/updater.js`, and `src/lib/appUpdater.js` fail closed in headless mode if `DATA_DIR` is unset, invalid on Windows, or resolves inside `~/.9router`, `%APPDATA%\9router`, or `%LOCALAPPDATA%\9router`.
4. **No combos, no round-robin, no cross-provider fallback, one connection per provider:**
   - `/api/combos*` routes return HTTP 410 in headless mode; `src/lib/db/repos/combosRepo.js` returns empty results in headless mode.
   - `src/sse/handlers/chat.js` skips combo expansion, skips capacity-adapter cross-provider fallback, and returns errors directly without rotating accounts.
   - `src/sse/services/auth.js` disables proxy pools and round-robin, requires explicit active connections even for `noAuth` providers in headless mode, records errors without locking out retries on the sole connection, and validates `VON_ROUTER_TOKEN` (via `x-von-router-token`, `Authorization: Bearer`, or `x-api-key`) with constant-time comparison inside `isValidApiKey()`.
   - `src/lib/db/repos/connectionsRepo.js` enforces one connection per provider (`PROVIDER_LIMIT_CONFLICT` -> HTTP 409 unless `allowOverwrite: true` or `id` is provided).
   - `src/app/api/providers/route.js` accepts `noAuth` providers without an API key and maps `PROVIDER_LIMIT_CONFLICT` to 409.
5. **Models & catalog:**
   - `src/app/api/von/catalog/route.js` exposes authenticated full registry metadata (`providers`, `customNodeTypes`, `counts`).
   - `src/app/api/v1/models/route.js` excludes combos and unconfigured providers in headless mode and supports optional `?kind=` filtering.
6. **Lossless tool results in headless mode:** `open-sse/handlers/chatCore.js` forces `tokenSaverEnabled = false` when `VON_ROUTER_HEADLESS=1` so RTK, Headroom, Caveman, and Ponytail never compress or alter `read`/`edit`/`bash` tool outputs.
7. **Startup guard:** `src/shared/services/initializeApp.js` keeps background OAuth token refresh active while skipping tunnels, MITM, DNS, and auto-ping in headless mode.

## Building

Always supply a temporary or Von-owned `DATA_DIR` so builds never touch user-home directories:

```bash
DATA_DIR=/tmp/9router-build npm run build
```

Generated build artifacts (`.next/`, `node_modules/`) must not be committed.
