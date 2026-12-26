# 9Router + Full OpenCode AI Loop — Implementation & Ship Plan

**Status:** Ready to execute after approval
**Deliverable:** One shippable Von update where the experimental AI Loop runs on a built-in 9Router engine and the loop has full OpenCode agent capabilities (tools, subagents, skills, MCP, and the rest).
**Reference sources:**

- `D:\Von desktop` (current Von code + in-progress 9Router prototype)
- `D:\Opencode` (`packages/core`, `packages/ai`, `packages/plugin` — source of truth for loop capabilities)
- `vendor/9router` (MIT-licensed headless 9Router backend)

---

## 1. Outcome in plain English

- There is **one user-facing switch**: the experimental AI Loop setting (`nativeAiLoopEnabled`).
- **Switch OFF:** Von behaves exactly as it does today. Existing provider list, existing sign-in, existing chats, existing legacy proxies. Nothing new runs.
- **Switch ON:**
  - 9Router starts automatically in the background (no separate toggle, no setup screen, no external install).
  - The **same Settings → Providers page** shows **9Router's full provider list** — all providers 9Router supports, including the ones Von has today plus OpenRouter, Groq, DeepSeek, Ollama, LM Studio, custom OpenAI/Anthropic-compatible endpoints, OAuth/free/cookie providers, etc.
  - **Signing in works the same way it does now:** click sign in → browser opens 9Router's login/authorization URL for that provider → finish → connected. API-key/local/custom providers use simple key/URL fields instead of a browser login.
  - Every request made by the loop goes through the managed 9Router engine. 9Router handles provider protocols (OpenAI, Anthropic, Gemini, etc.), translation, token refresh, and streaming.
  - The loop itself has the **full OpenCode agent toolkit**: built-in tools, subagents (background, nested, follow-ups), agents/personas, skills, MCP servers, todos, web tools, custom commands, `AGENTS.md` instructions, permissions, compaction, session persistence, attachments, and the platform tools that have a Von equivalent.
- **No Combos. No round-robin. No multi-account pooling.** One connection per provider, used directly. Any provider error surfaces normally as an error (no automatic fallback to another provider/key).
- Legacy provider proxy code is **not removed** in this update — it remains the feature-off path.
- Testing is executed **after implementation completes** (Phase 8).

---

## 2. Locked scope decisions

| Decision                 | Choice                                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single switch            | `nativeAiLoopEnabled`. 9Router is implicitly active only when this is on. Remove `NineRouterSettingsSection` and its extra toggles.                                                                  |
| Provider list            | Option A: the existing Providers page swaps contents based on the switch. Off = today's list; On = all 9Router-supported providers. Same layout/styling.                                             |
| Combos / fallback        | Not built, not exposed, disabled in the headless 9Router build. No combo API routes in Von.                                                                                                          |
| Round-robin / multi-key  | Not built. The Von bridge enforces one connection per provider. Adding again replaces the existing connection.                                                                                       |
| Sign-in                  | Same UX as today. Under the hood: 9Router OAuth endpoints/flows. Same for every provider 9Router supports.                                                                                           |
| API-key / local / custom | Same Providers page pattern; fields saved to 9Router as a provider connection or provider node.                                                                                                      |
| Loop transport           | All loop model calls go to the local 9Router OpenAI-compatible endpoint (`/v1`). 9Router translates to Anthropic/Gemini/others.                                                                      |
| Loop capabilities        | Full parity with OpenCode's core agent runtime (`D:\Opencode\packages\core`), mapped onto Von's existing event/turn-item contracts. Platform-specific tools map to Von equivalents where they exist. |
| Feature OFF              | Existing legacy flow untouched, including `LocalOAuthProxy` / `AntigravityOAuthProxy` and old driver packages.                                                                                       |
| Default                  | Experimental loop stays off by default (unless you say otherwise).                                                                                                                                   |
| Testing                  | Phase 8, after all implementation phases land.                                                                                                                                                       |
| Git tracking             | Vendor `vendor/9router` source into the main repo (remove nested `.git`, keep MIT license + upstream commit note). Build output is generated at build time, not committed.                           |

---

## 3. Definition of Done ("100% shippable")

The update can be released when all of the following are true:

1. All phases 0–7 exit criteria are checked.
2. `nativeAiLoopEnabled` OFF → zero behavior change; existing provider sign-in and normal chat regression tests pass.
3. `nativeAiLoopEnabled` ON → 9Router starts automatically, every 9Router-supported provider appears in Settings → Providers, every auth path (OAuth, key, cookie, no-auth/local, custom endpoint) can connect from inside Von, and the model picker lists live models from connected providers.
4. A full loop turn works against any connected provider: streaming text, reasoning blocks, tool calls, approvals, tool results, interruption, token usage, friendly errors.
5. Full OpenCode loop capability set works: built-in tools, subagents (background + follow-up + nested), agents (build/plan/custom), skills, MCP, todos, web tools, commands, instructions, permissions, compaction, persistent sessions, attachments, formatters, plugins/custom tools, and Von-mapped platform tools.
6. Packaged desktop installers (Windows first; macOS/Linux build-verified) include the 9Router engine, start/stop it cleanly, leave **no orphan processes**, and write **no state outside Von's state directory** (never `~/.9router` or `%APPDATA%\9router`).
7. Typechecks, unit tests, integration tests, 9Router smoke test, and full desktop build all pass.
8. Docs, release notes, and MIT license notice for 9Router are in place.

---

## 4. Target architecture

```
                       nativeAiLoopEnabled (Settings → Labs)
                                   │
              ┌────────────────────┴─────────────────────┐
              │ OFF                                      │ ON
              ▼                                          ▼
   Existing Von providers                    Settings → Providers (same page)
   legacy LocalOAuthProxy                    │  provider catalog + connections
   direct endpoints                          ▼
   normal chat                        /api/nine-router/* (authenticated bridge)
                                                     │
                                                     ▼
                                       NineRouterService (managed lifecycle)
                                                     │ spawn / auth / health
                                                     ▼
                                 Headless 9Router (127.0.0.1:<random>, DATA_DIR=<stateDir>/9router)
                                                     │
                       ┌─────────────────────────────┼──────────────────────────────┐
                       ▼                             ▼                              ▼
             Provider OAuth flows          /v1/chat/completions (all models)    /api/providers, /api/models, /api/usage
             (tokens stored in             protocol translation, streaming       connection state + model catalog
              9Router SQLite)               OpenAI/Anthropic/Gemini/...          (no combos, one connection/provider)
                                                     ▲
                                                     │ HTTP (OpenAI-compatible)
                                   @von/opencode-loop (ProviderAdapterV2 wrapper)
                                   ├─ Agent runtime (agents, prompts, instructions)
                                   ├─ Tool runtime (fs, shell, search, patch, todo, web, media)
                                   ├─ Subagents (child sessions, background jobs, notifications)
                                   ├─ Skills discovery + skill tool
                                   ├─ MCP clients (stdio / SSE / HTTP, OAuth)
                                   ├─ Commands / custom tools / plugins
                                   ├─ Permissions → Von approvals
                                   ├─ Compaction + persistent session store
                                   └─ Event bridge → Von orchestration events
                                        (subagent.updated, turn_item.updated,
                                         runtime_request.updated, background_work.updated, ...)
```

**Separation of concerns**

- **9Router** owns provider connections, OAuth/token refresh, protocol translation, streaming transport, model discovery, usage logs.
- **`@von/opencode-loop`** owns the agent loop and everything the model can do.
- **Von server** bridges settings, auth scopes, lifecycle, migration, and events.
- **Von web app** only swaps the provider list contents when the switch is on and consumes existing events/model data; no redesign.

---

## 5. Capability contract — what "everything OpenCode provides" means

Each row is a required deliverable of this update. Source of truth for behavior/schemas is the matching module in `D:\Opencode` (path noted). If a tool relies on an OpenCode-only backend that Von does not have, it is mapped to the equivalent Von service; if no equivalent exists, it is explicitly listed in the final parity report as unavailable and the tool is not advertised to the model.

### A. Loop runtime & tools

| #   | Capability            | Target behaviour                                                                                                                                     | Reference                                                                                     |
| --- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A1  | Agent loop            | Multi-step tool loop, step limits + final-step continuation prompt, output-limit continuation, empty-response continuation, abort/interrupt, retries | `packages/core/src/session/runner/llm.ts`, `step.ts`                                          |
| A2  | File tools            | `read`, `write`, `edit`, `patch` (apply_patch grammar), line-numbered output, truncation rules                                                       | `tool/plugin/read.ts`, `write.ts`, `edit.ts`, `patch.ts`, `file-diff.ts`, `patch-grammar.txt` |
| A3  | Search tools          | `glob`, `grep` (respect ignored dirs, limits), structured output                                                                                     | `tool/plugin/glob.ts`, `grep.ts`, `search.ts`                                                 |
| A4  | Shell tool            | `bash`/`shell` with timeout, truncation, non-zero exit handling, platform-correct shell (Windows PowerShell/cmd vs POSIX), background-capable        | `tool/plugin/shell.ts`                                                                        |
| A5  | Todo list             | `todowrite` / `todoread`; rendered through Von's existing `todo_list` turn item                                                                      | `tool/plugin/todo.ts`, `todowrite.txt`                                                        |
| A6  | Question tool         | Ask-the-user structured question rendered as a Von runtime request in the existing approval UI                                                       | `tool/plugin/question.ts`                                                                     |
| A7  | Web tools             | `webfetch` and `websearch` routed through 9Router's web/search endpoints when a provider is connected; cleanly disabled otherwise                    | `tool/plugin/websearch.ts`, 9Router `/v1/web/*`, `/v1/search`                                 |
| A8  | Skills                | See E                                                                                                                                                | `tool/plugin/skill.ts`                                                                        |
| A9  | Subagents             | See D                                                                                                                                                | `tool/plugin/subagent.ts`                                                                     |
| A10 | MCP tools             | See F                                                                                                                                                | `tool/mcp.ts`, `tool/plugin/mcp-resource.ts`, `mcp-events.ts`                                 |
| A11 | Media tools           | `image-generate`, `video-generate` via 9Router media endpoints when the connected provider supports them                                             | `tool/plugin/image-generate.ts`, `video-generate.ts`                                          |
| A12 | Custom / plugin tools | Load custom tools and hooks from workspace/user plugin definitions; custom tools appear alongside built-ins                                          | `packages/plugin`, `packages/core/src/tool/plugin/*`                                          |
| A13 | Composer attachments  | Images, PDFs, text/code files passed through to the model; graceful provider-capability errors                                                       | `packages/core/src/session/media-limit.ts`, `image.ts`, `pdf.ts`                              |
| A14 | References / mentions | `@file` / path references resolved into context                                                                                                      | `packages/core/src/reference.ts`, `tool/plugin/read.ts`                                       |
| A15 | Instructions          | Auto-load `AGENTS.md` / project instruction files with hierarchy and size limits; merge into system prompt                                           | `packages/core/src/instructions.ts`, `instruction-discovery.ts`                               |
| A16 | Commands              | Markdown-defined slash commands from project/user locations, usable in loop turns                                                                    | `packages/core/src/command.ts`                                                                |
| A17 | Formatters            | Run configured formatters after file mutations (OpenCode formatter parity)                                                                           | `packages/core/src/formatter.ts`                                                              |
| A18 | Plan mode             | Plan agent is read-only; produces plan artifact via existing `proposed_plan` / `plan.updated` events                                                 | `packages/core/src/agent.ts`, `session/execution`                                             |
| A19 | System prompts        | Build per-agent system prompt from prompt files, environment info (cwd, platform, git, date), instructions, skills list, agent/tool catalog          | `packages/core/src/session/system-prompt.ts`, `environment.ts`                                |

### B. Agents & subagents

| #   | Capability              | Target behaviour                                                                                                                                                                                            | Reference                                                                      |
| --- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| B1  | Agent definitions       | Built-in primary agents (`build`, `plan`) + `general` subagent; custom agents from project/user markdown and config; per-agent model, prompt, temperature, max steps, tool allow/deny, permission overrides | `packages/core/src/agent.ts`, `config.ts`                                      |
| B2  | Agent selection         | User's runtime mode / plan-vs-build maps to agent; subagent tool can request another agent; optional per-agent model override routed through 9Router                                                        | Von runtime modes + `agent.ts`                                                 |
| B3  | Subagent spawning       | `task`/`subagent` tool creates a child session with fresh context, runs its own full tool loop, supports background execution                                                                               | `tool/plugin/subagent.ts`, `session/subagent-job.ts`, `subagent-completion.ts` |
| B4  | Background + follow-ups | Call returns immediately; completion delivered as a background result; follow-up by child session id joins/continues that child                                                                             | `session/background.ts`, `background-result.ts`, `subagent-job.ts`             |
| B5  | Nesting & limits        | Configurable depth limit, concurrency control, clear error when exceeded                                                                                                                                    | `session/subagent-depth.ts`                                                    |
| B6  | Child lifecycle         | Child has own compaction, step limits, permissions, cancellation; cancelling parent/cancel propagates; children can outlive root failure when flagged                                                       | `session/compaction-subagents.ts`, `stop-tree.ts`                              |
| B7  | Subagent in Von UI      | Emit existing `subagent.updated` + `turn_item` + `background_work.updated` events; Von's existing subagent UI shows status, result summary, and link to child thread                                        | `ProviderAdapter.ts` event contract                                            |
| B8  | Usage rollup            | Parent turn usage includes subagent tokens/cost in accounting while keeping per-child detail                                                                                                                | `packages/core/src/usage.ts`                                                   |
| B9  | Agent/model catalog     | Loop knows available agents + models (from 9Router) and exposes them to the model (e.g., `subagent` valid agent list)                                                                                       | `tool/plugin/subagent.ts`                                                      |

### C. Context, sessions & permissions

| #   | Capability          | Target behaviour                                                                                                                                                                                                            | Reference                                           |
| --- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| C1  | Compaction          | Model-summarized compaction replacing the current fallback summary: auto (threshold), overflow recovery, idle, manual; preserves recent turns                                                                               | `session/compaction.ts`, `compaction-background.ts` |
| C2  | Session persistence | Loop transcripts (root + child sessions, tool calls/results, todos, compaction state) persisted under Von stateDir; resume across turns and app restarts                                                                    | `session/store.ts`, `session/info.ts`               |
| C3  | Interrupt / steer   | User abort stops in-flight upstream request; queued follow-up/steer messages delivered at step boundary                                                                                                                     | `session/inbox.ts`, `interaction-settlement.ts`     |
| C4  | Revert / undo       | Undo file changes from a turn using snapshots/diffs; restart conversation from a point                                                                                                                                      | `session/revert.ts`, `snapshot.ts`, `vcs.ts`        |
| C5  | Permissions         | OpenCode lattice (deny > ask > allow), per-agent rules, per-tool patterns (e.g., bash command prefixes, paths), session "allow for session", runtime-mode mapping (`read-only`, `supervised`, `auto-accept`, `full-access`) | `packages/core/src/permission.ts`, `tool/plugin/*`  |
| C6  | Approval cards      | Every `ask` decision becomes a Von approval runtime request (existing UI), including subagents, MCP tools, skills, custom tools; denial returns a clear tool error to the model                                             | `ProviderAdapter.ts` runtime requests               |
| C7  | Retry & errors      | Retry policy preserving existing `ModelRetry`; map 9Router/upstream errors to Von's `AIError` reasons with helpful user messages (auth expired, quota, rate limit, context overflow, provider down)                         | `session/model-retry.ts`, `error.ts`                |
| C8  | Token accounting    | Prompt/completion/cache/reasoning token usage per step, per child session, per turn; surfaced with existing usage UI                                                                                                        | `session/usage.ts`, 9Router `/api/usage/*`          |

### D. Skills, MCP, commands, tools

| #   | Capability                   | Target behaviour                                                                                                                                            | Reference                                                               |
| --- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| D1  | Skill discovery              | Scan project/user skill directories (`SKILL.md` with front-matter), build name/description catalog, list in system prompt, support explicit user references | `skill/discovery.ts`, `skill/instructions.ts`, `skill.ts`               |
| D2  | Skill tool                   | `skill` tool loads full instructions + supporting resource files into context with permission check                                                         | `tool/plugin/skill.ts`                                                  |
| D3  | MCP transports               | Local stdio and remote SSE/HTTP MCP servers, headers/env, timeouts, reconnect/health, pooled clients                                                        | `mcp/stdio.ts`, `mcp/connection.ts`, `mcp/pool.ts`, `mcp/resilience.ts` |
| D4  | MCP tools                    | Discover server tools on start, expose with namespaced names, invoke with permission + output truncation; list changes refresh tools                        | `tool/mcp.ts`, `mcp/lifecycle.ts`                                       |
| D5  | MCP resources/prompts/events | `list_mcp_resources`, `read_mcp_resource`, `list_mcp_events` (and prompt support where in reference)                                                        | `tool/plugin/mcp-resource.ts`, `mcp-events.ts`                          |
| D6  | MCP auth                     | Reuse Von's existing MCP sign-in contract for OAuth servers; per-agent/per-server enable flags                                                              | `mcp/oauth.ts`, `provider.ts` MCP sign-in types                         |
| D7  | MCP configuration surface    | Maintain server config in Von settings/project config using existing Settings patterns; minimal UI if Von has no MCP settings yet                           | `packages/core/src/config.ts`                                           |
| D8  | Custom commands              | Markdown command files with front-matter (description, agent, model), variable substitution, available through slash/command invocation                     | `command.ts`                                                            |
| D9  | Plugins / custom tools       | Load plugin tools/hooks from workspace; expose custom tools to the loop; failures isolated (one bad plugin does not break the turn)                         | `packages/plugin`, `tool/plugin/*`                                      |

### E. Platform tools mapped to Von

| #   | OpenCode capability                            | Von mapping                                                     | Requirement                                                         |
| --- | ---------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- |
| E1  | Worktree tools (`worktree_*`, shell worktrees) | Von worktree service                                            | Expose only when running in a repo; operations map to Von worktrees |
| E2  | Automations/scheduling tool                    | Von scheduled tasks/automations                                 | Create/list/update/remove Von scheduled tasks from loop             |
| E3  | Artifacts (`artifact_*`)                       | Von files/attachments if present; otherwise tool not advertised | Gap analysis in Phase 6; map or document                            |
| E4  | Cross-session search / session tools           | Von thread search/conversation store                            | Read-only search of user's threads where available                  |
| E5  | Model listing (`models` tool)                  | 9Router model catalog                                           | List connected providers/models and availability                    |
| E6  | Media generation                               | 9Router media endpoints                                         | Same as A11                                                         |

### F. 9Router provider/routing surface

| #   | Capability              | Target behaviour                                                                                                                                                                                                |
| --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Full provider catalog   | Every provider in 9Router's registry (free, free-tier, OAuth, API-key, web-cookie, custom nodes) appears with correct name/category/auth mode/risk notice                                                       |
| F2  | Auth modes              | OAuth (authorize URL + loopback callback, device-code polling, manual code paste, proxy-based providers as 9Router supports), API key, cookie/web login, no-auth local, custom OpenAI/Anthropic-compatible node |
| F3  | Connections             | List, create, test, delete, reconnect; one active connection per provider                                                                                                                                       |
| F4  | Models                  | Live/cached model discovery per connection; model picker groups by provider; selection uses the router model id                                                                                                 |
| F5  | Translation             | OpenAI, Anthropic, Gemini and other upstream formats handled entirely by 9Router; loop sends OpenAI-compatible requests                                                                                         |
| F6  | Usage & health          | Token/request usage from 9Router; connection test status; auth expiry surfaced                                                                                                                                  |
| F7  | No combos / no rotation | Combo routes disabled in headless build; one connection per provider; single provider directly used                                                                                                             |
| F8  | Isolation               | All 9Router state (DB, usage, logs, OAuth tokens) inside `<von stateDir>/9router`                                                                                                                               |

---

## 6. Phase-by-phase implementation plan

Phase order is a build order. Each phase ends with its exit criteria met before the next begins; testing execution is deferred to Phase 8 as agreed, but each phase keeps its own unit checks compiling/passing as you go.

---

### Phase 0 — Foundations, cleanup of the prototype, repo hygiene

**Goal:** A clean, buildable base with the final scope encoded (single switch, no combos, vendored 9Router).

**Work items**

1. Audit current uncommitted prototype files (`NineRouterService.ts`, `nineRouterHttp.ts`, `NineRouterSettingsSection.tsx`, `ProviderAdapterRegistry.ts`, `settings.ts`, `server.ts`, `NineRouterService.test.ts`) and record what is kept/rewritten/removed.
2. Remove user-facing 9Router settings:
   - Delete `NineRouterSettingsSection.tsx` and its mount/search registration.
   - Remove combo routes/handlers from `nineRouterHttp.ts` and `NineRouterService.ts`.
   - Remove `managed`/`baseUrl`/`apiKey`/`port`/`rtkEnabled` user toggles from the UI path; keep schema keys only for migration compatibility.
3. Make `nativeAiLoopEnabled` the single source of truth:
   - `ProviderAdapterRegistry` (and any server logic) activates the router when `nativeAiLoopEnabled === true` only.
   - Add settings migration: legacy `nineRouter.enabled` is ignored/cleared; `nativeAiLoopEnabled` keeps its current value.
4. Vendor `vendor/9router` into the main repo:
   - Remove nested `.git`; keep `LICENSE`, upstream commit hash + provenance note in `vendor/9router/README.md` (Von section).
   - Ensure headless changes are documented as a patch set against upstream `e6214d7` (`v0.6.5`).
   - Add build scripts and lockfile handling that work with the pnpm workspace.
5. Patch 9Router state isolation:
   - Audit every path in `vendor/9router` and `open-sse` that resolves `~/.9router` or `APPDATA` (DB, usage DB/logs, OAuth sessions, cloud sync, etc.).
   - Make all of them honor `DATA_DIR` (passed by Von); add a startup assertion/fail-closed check when `VON_ROUTER_HEADLESS=1` and `DATA_DIR` is unset or points to a home dir.
   - Make build scripts pass a temp `DATA_DIR` so builds never touch user profile state.
6. Headless single-connection / no-combo mode:
   - In `VON_ROUTER_HEADLESS=1`: disable `/api/combos` endpoints (404/410) and ensure chat routing never expands combos.
   - Reject creating a second connection for a provider (replace or 409) so no account rotation is possible; ensure request routing uses the provider's single connection.
   - Add an authenticated internal catalog endpoint (e.g. `GET /api/von/catalog`) returning provider metadata from the 9Router registry: id, alias, name, category, auth modes/flags, display fields, risk notices, custom-node types, and API-key-optional info.
   - Keep OAuth endpoints and token refresh active (`initializeApp.js` headless guard already skips tunnels/MITM/DNS).
7. Add `"type": "module"` fix or equivalent to remove the standalone Node warning; verify `node:sqlite` availability and `sql.js`/`better-sqlite3` fallback packaging.
8. Define/extend contracts in `packages/core/contracts/src/settings.ts` (if not already): internal router config (`port`, `dataDir`, `defaultModel` optional), loop capability settings, MCP server config (if Von doesn't already have it), while preserving backward compatibility of existing settings.
9. Establish verification commands (scripts or doc): contracts typecheck, loop typecheck, server typecheck, web typecheck, loop tests, server tests, 9Router build + smoke test.

**Exit criteria**

- [ ] Prototype combo/settings UI removed; single switch compiles end-to-end.
- [ ] `vendor/9router` tracked in main repo; clean build from fresh checkout possible.
- [ ] 9Router writes only to `DATA_DIR`; startup rejects unsafe data dirs; build smoke writes nothing to home.
- [ ] Headless 9Router exposes catalog, rejects combos, enforces one connection per provider.
- [ ] All existing packages still typecheck at baseline.

---

### Phase 1 — Managed 9Router runtime & desktop packaging

**Goal:** 9Router reliably starts, stays healthy, shuts down, and ships inside the desktop app.

**Work items**

1. Harden `NineRouterService`:
   - Startup is triggered by `nativeAiLoopEnabled` (lazy: first loop request, provider page open, or explicit ensureRunning when switch turns on).
   - Stop on switch off and on server shutdown; kill process tree (Windows `taskkill`/Job object, POSIX process group) so no orphan Next.js workers.
   - Electron-safe spawn: when running under Electron, set `ELECTRON_RUN_AS_NODE=1` and spawn `process.execPath`; in dev use the configured Node executable. Never relaunch the app.
   - Resolve engine location: dev `vendor/9router/.next/standalone/custom-server.js`; packaged `process.resourcesPath/9router/...` (fallback source mode for dev).
   - Allocate loopback port, generate per-launch bearer token, pass `DATA_DIR=<stateDir>/9router`, headless env flags, sanitized environment (no accidental global proxy/home leakage).
   - Readiness: poll `/api/health` with timeout; capture recent stderr/stdout for diagnostics; exponential-backoff restart with cap; surface terminal error state with actionable message.
   - Update restart count/state consistently; ensure `restart()` works from UI/API; `stop()` resolves even if child ignores SIGTERM.
2. Packaging pipeline (`apps/desktop` + root build scripts):
   - Add a build step that builds `vendor/9router` and copies `.next/standalone` (including its bundled `node_modules`, `.next/static` if required by server, `package.json`, license) into desktop resources (e.g., `resources/9router`), handling Electron asar unpacking for executable/JS tree.
   - Include 9Router MIT license in app notices.
   - Add engine presence check in build verification and a friendly runtime error if the resource is missing.
3. Migration from existing Von providers/env into 9Router:
   - One-time, idempotent import with marker file; handles Von drivers mapping to 9Router providers; imports legacy API-key credentials where available; handles `openaiCompatible` custom URLs as provider nodes (not skipped); skips unsupported silently and reports in migration marker/diagnostics.
   - Ensure dedupe by provider + key fingerprint; enforce single connection (latest wins / merge).
   - Explicitly do **not** migrate OAuth-protected providers' tokens (they reconnect via sign-in); list them as "sign in again" in provider state.
4. Loop endpoint resolution:
   - `NineRouterService.resolveEndpoint(modelRef)` returns the local router base URL, bearer token, and the canonical router model id.
   - `ProviderAdapterRegistry` uses this whenever loop is on; remove direct env fallback in loop-on mode.
   - Define canonical model reference format between Von UI and 9Router (provider + model id), including local/custom provider prefixes.
5. Runtime diagnostics (minimal, existing settings patterns):
   - Expose engine status (running/starting/error + message), data dir, port, restart button only where a developer/diagnostics view already exists; no new top-level clutter.

**Exit criteria**

- [ ] Toggle on starts 9Router on loopback within the readiness budget; toggle off stops it; process tree gone (verified on Windows; code path covers POSIX).
- [ ] Packaged desktop build contains engine and spawns it with `ELECTRON_RUN_AS_NODE=1`; no second app instance.
- [ ] All 9Router files (DB, usage, logs, token state) land under `<stateDir>/9router`; home dir untouched.
- [ ] Crash/restart and shutdown paths covered by tests.
- [ ] Migration imports API keys/custom nodes idempotently; second boot skips.

---

### Phase 2 — Providers page swap & sign-in for every 9Router provider

**Goal:** With the switch on, Settings → Providers shows all 9Router providers and every auth type can be connected from inside Von with the same look and feel as today.

**Work items**

1. Server bridge (`/api/nine-router/*`) — rewrite/expand `nineRouterHttp.ts`:
   - `GET /catalog` (from 9Router catalog endpoint; cached, refreshable).
   - `GET /connections`, `POST /connections` (API-key), `POST /connections/:id/test`, `POST /connections/:id/delete`.
   - Provider nodes: `GET/POST/DELETE /nodes` for custom OpenAI-compatible / Anthropic-compatible endpoints; node create payload matches 9Router `/api/provider-nodes` (`name`, `prefix`, `apiType`, `baseUrl`, `type`).
   - Models: `GET /providers` (connections + node names), `GET /models` (grouped live/cached models, refresh param), `POST /models/refresh`.
   - Usage: `GET /usage` (if surfaced).
   - OAuth proxy: `POST /oauth/:provider/start`, `GET /oauth/:provider/status`, `POST /oauth/:provider/complete`, `POST /oauth/:provider/cancel`, plus passthroughs for device-code, manual code, start/stop proxy as required by provider flow metadata.
   - All routes authenticated with `EnvironmentAuth` scopes (read vs manage), same pattern as existing prototype.
2. OAuth flow driver:
   - Port the flow state machine from 9Router's original dashboard `OAuthModal.js` (available in vendor git history) + provider metadata into a server-side driver behind `/api/nine-router/oauth/*`.
   - Supported flows: browser authorize URL with automatic loopback callback; device-code flow with polling; manual authorization-code paste; proxy-based provider login (start-proxy/stop-proxy where 9Router requires it); IDE auto-import shortcuts where trivially supported.
   - Open system browser (desktop) or new tab (web) with the provider URL; show waiting state in existing Von sign-in surface; on success refresh connections/model list; on cancel stop proxy/session.
   - Handle reconnect for an expired connection (update existing connection, keep id).
3. UI — router provider list (shown only when `nativeAiLoopEnabled`):
   - In `ProviderSettingsPanel.tsx`, branch on the setting: OFF renders existing provider components untouched; ON renders a new `NineRouterProvidersPanel` (new files) using the same `SettingsSection`/`SettingsRow`/card styling and settings search entries.
   - List every catalog provider, grouped/labeled the way the page already groups (connected vs available, categories). Show icon/name/description/risk notice from catalog (fallback to Von's existing icon/name for overlapping providers).
   - Per provider row/card states: Not connected → Connect; Connected → account label/email, status, Test, Reconnect/Sign out, Delete; Needs attention → error + retry.
   - Connect surfaces:
     - OAuth providers → existing-style sign-in modal/flow (start → browser → waiting → done; manual code/device code fields only when flow needs them).
     - API-key providers → key field + optional name + Test/Save; validation errors inline.
     - No-auth/local providers (e.g., Ollama, LM Studio) → base URL field + Test + Save.
     - Web-cookie/free providers → follow 9Router flow; risk notices where catalog marks them.
     - Custom endpoint → name, prefix, API type (chat/responses), base URL, API key → creates node + connection.
   - Single connection policy in UI: adding when one exists replaces/reconnects; no account lists, no priorities, no combos, no proxy-pool/round-robin controls.
4. Model picker wiring:
   - Feed provider list/models from `/api/nine-router/models` when loop on; group by provider/connection; keep existing picker UI and behavior (search, favorites/recents as currently supported).
   - Refresh models on provider connect/disconnect and on manual refresh; map selected model to canonical router model ref used in loop turns.
   - Include only chat-capable models for chat picker; exclude combos entirely.
   - Existing model selection gracefully falls back when the selected provider is disconnected (clear notice in existing style).
5. Settings search/labs copy:
   - Update the experimental loop setting description to say providers and sign-in now run through the built-in router.
   - Remove references to the old 9Router section from `settingsSearch.ts`.

**Exit criteria**

- [ ] OFF renders byte-for-byte existing provider flow (no new network calls to `/api/nine-router/*`).
- [ ] ON lists every catalog provider; each auth type completes a connection from the UI against a real or mock endpoint.
- [ ] Model picker shows live models for connected providers and selection reaches the loop as a router model ref.
- [ ] No combo or multi-account UI/endpoints remain.
- [ ] OAuth cancel/error paths leave no running proxy sessions.

---

### Phase 3 — Loop ↔ 9Router request pipeline

**Goal:** Every loop turn goes through 9Router with correct streaming, tool calling, usage, errors, and interruption for all providers.

**Work items**

1. Loop transport unification:
   - In loop-on mode, the loop uses the OpenAI-compatible streaming client against 9Router for every model (no direct provider protocols needed in this path). Keep protocol-specific clients for non-router/legacy uses if they already exist, but loop-on must always route through 9Router.
   - Send required headers (bearer token from service, request ids optional) and canonical model id.
2. Streaming/tool-call fidelity:
   - Verify SSE parsing for text deltas, reasoning/thinking deltas, tool-call argument accumulation, multiple parallel tool calls, finish reasons, usage frames.
   - Normalize provider quirks returned by 9Router (e.g., tool-call ids, empty deltas, reasoning signatures, finish reason mapping) in the loop's stream client.
   - Ensure tool definitions (name/description/JSON schema) serialize compatibly for 9Router translation to Anthropic/Gemini.
3. Error handling and retries:
   - Map 9Router/upstream failure shapes into loop `AIError` reasons; retry per existing policy (e.g., 429/timeout/5xx) against same connection only (no provider fallback).
   - Friendly messages: missing connection, expired auth, invalid key, quota exhausted, context overflow, provider unavailable.
   - Context-overflow recovery path triggers compaction/continuation as OpenCode does.
4. Abort and interruption:
   - AbortController cancels upstream request; 9Router closes provider stream; loop settles with interrupted terminal state like current behavior.
5. Usage accounting:
   - Use usage frames from 9Router; surface per-turn usage to Von via existing events; persist 9Router usage stats for diagnostics if needed.
6. Session model switching:
   - Per-turn and mid-session model selection uses canonical refs; verify switching across providers mid-thread works with history replay.

**Exit criteria**

- [ ] A loop turn against at least a mock 9Router and one real provider streams text, calls a tool, returns result, and finishes with correct terminal event and usage.
- [ ] Parallel tool calls and reasoning content render via existing Von events.
- [ ] Abort mid-stream stops upstream and terminal status is `interrupted`.
- [ ] Error mapping shows actionable messages; no legacy proxy is spawned while loop is on.

---

### Phase 4 — OpenCode loop core parity: runtime, tools, context, permissions

**Goal:** The loop matches OpenCode's core agent runtime and built-in tools (capability rows A1–A19, C1–C8 minus subagent/skills/MCP parts done later).

**Work items**

1. Refactor `@von/opencode-loop` into host-injected runtime:
   - `HostServices` interface: filesystem/workspace, shell, search, web (via 9Router), permissions/approvals, event emitter, session store, config/agent loaders, MCP/skills/subagent registries, 9Router client.
   - Keep `runTurn` effect-based; add tool registry instead of fixed tool array; tool definitions filtered per agent + availability.
2. Built-in tools (port behavior/schemas/descriptions from `D:\Opencode`):
   - Upgrade existing `read`, `write`, `edit`, `glob`, `grep`, `bash` to OpenCode parity (truncation, diff output, timeouts, binary handling, skip dirs).
   - Add `patch`, `todowrite`/`todoread`, `question`, `webfetch`, `websearch`, plus hooks for `skill`, `subagent`, `mcp`, `media`, platform tools.
   - Tool result formatting matches OpenCode (structured output, truncation notice shown to model, error strings).
3. Permissions:
   - Implement full pattern-aware permission evaluation (bash command globs, path patterns, per-agent matrix), merge rules with precedence, session approvals persisted per thread.
   - Map Von runtime modes (`read-only`/`plan`, supervised, `auto-accept-edits`, `full-access`/`yolo`) to OpenCode-equivalent rule sets.
   - Wire approvals for every gated tool via existing `runtime_request.updated` approval events; support allow once / allow session / decline.
4. Events bridge:
   - Replace the prototype's ad-hoc event emission with a typed mapper to Von's `ProviderAdapterV2` contract: message updates, `turn_item.updated` (tool, todo_list, background items), `runtime_request.updated`, `turn.terminal`, `plan.updated`.
   - Verify item ids, ordering, and terminal error shapes match what Von's orchestration expects (existing non-loop providers are the reference).
5. Context management:
   - Replace naive fallback summary with model-driven compaction via 9Router (same loop transport); threshold based on model context window; preserve recent messages/tools per OpenCode; handle compaction failure gracefully.
   - Context window/max output from 9Router model metadata when available.
   - Implement auto-compaction, overflow recovery, manual compaction hook, idle compaction if Von has idle trigger.
6. Session persistence:
   - Persist per-thread loop state (history, summaries, todos, approvals, active child sessions) under stateDir keyed by Von thread/session; rehydrate on session open/resume; clear on thread deletion.
   - Keep history rebuild consistent with Von's own message store (avoid divergence).
7. Instructions, commands, formatters:
   - Load `AGENTS.md` hierarchy + project config; merge into system prompt; cache per cwd with invalidation.
   - Markdown commands with front-matter; expose command invocation path compatible with Von composer slash-command UI existing mechanics (if Von's composer doesn't support provider commands, minimally route commands through loop tool/selector without redesign).
   - Run formatters after writes/edits based on project config (best effort, failures non-fatal).
8. Attachments/references:
   - Pass Von attachments (images/PDF/text) into model messages in OpenAI-compatible format; handle media limits and provider rejection gracefully.
   - Resolve `@file`/path references in user messages into read context within limits.

**Exit criteria**

- [ ] Every core built-in tool has unit tests and works through a loop turn (mock upstream).
- [ ] Approval flow works for ask decisions incl. session allow; deny returns clean tool error.
- [ ] Compaction triggers on threshold/overflow; persisted history survives app restart; thread delete clears loop state.
- [ ] Instructions, commands, and formatters verified on a sample workspace.

---

### Phase 5 — Subagents, agents, and skills

**Goal:** Full OpenCode agent/subagent/skills behavior (capability rows A8, A9, A18, B1–B9, D1–D2).

**Work items**

1. Agent system:
   - `AgentRegistry`: built-in `build` (primary), `plan` (primary, read-only), `general` (subagent); load custom agents from project/user markdown + config (name, description, mode, model, temperature, prompt, tools, permissions, max steps).
   - Compose agent system prompts (port `agent.ts` + `system-prompt.ts`): base prompt, environment info, instructions, skills list, agent list, tool guidance.
   - Agent selection: map plan/build mode from Von runtime mode/thread mode; allow explicit agent pick if Von exposes mode selector today; subagent tool picks by agent name.
2. Subagent runtime:
   - Child session store (separate history, parent link, prompt, agent, model, status, usage); execution via same runtime with background job scheduler.
   - `subagent` tool schema: `agent`, `description`, `prompt`, optional `model`, optional `sessionID` for follow-up (port exact semantics: returns immediately in background; follow-up joins existing child).
   - Completion pipeline: when child finishes (success/failure/cancel), inject `<background-result kind="subagent">` style message into parent at next safe step; wake parent turn if idle only where Von's orchestration supports background resumption (otherwise queue for next user turn and show result in UI).
   - Depth limit, max concurrency, cancellation tree, child failure isolation; nested subagents allowed within depth.
   - Child compaction and token usage rollup.
3. Von event/UI mapping for subagents:
   - Emit `subagent.updated` with `OrchestrationV2Subagent` fields (id, parent, agent, description, status, timestamps, result, child thread link) so existing Von subagent UI renders; emit child `turn_item`s/messages so opening the child shows its work; emit `background_work.updated` while children run.
   - If Von's UI expects child runs as separate turns/threads, wire through existing orchestration APIs rather than inventing events.
   - Verify minimal/no visual change needed beyond what existing subagent UI already supports; any missing piece is done in existing style.
4. Skills:
   - Discovery across workspace + user skill dirs (OpenCode locations/rules, front-matter parsing, dedupe precedence).
   - Prompt catalog inclusion; `skill` tool loads instructions + resource files with permission check; explicit skill mention from user works.
   - Tests with sample skills (single file, resources, invalid skill).
5. Agent/model catalog tooling:
   - Ensure model list from 9Router is available for subagent `model` validation; reject unknown models with helpful error.

**Exit criteria**

- [ ] User asks agent to delegate → child runs, appears as subagent in UI with status, completes, parent receives result and continues; token usage rolled up.
- [ ] Follow-up to child session id resumes that child; nested subagent works to depth limit and fails clearly beyond it.
- [ ] Cancel stops parent and running children; child failure doesn't crash parent.
- [ ] Plan agent is read-only and produces plan artifact via existing event.
- [ ] Skill discovery/tool works with a sample skill; unavailable skill returns clean tool error.

---

### Phase 6 — MCP, web/media, and Von-mapped platform tools

**Goal:** Complete the remaining capability catalog (A7, A11–A12, D3–D9, E1–E6).

**Work items**

1. MCP:
   - Config model: server entries (type stdio/remote, command/args/env or url/headers, auth, enabled, per-agent allow list) in Von settings and/or project config (reuse existing config location; if Von has MCP settings elsewhere, reuse it).
   - Clients: stdio spawn lifecycle, SSE/HTTP with headers, session init, tool/prompt/resource listing with refresh on notifications, timeouts, reconnect, pooled per-server singleton per loop host.
   - Expose tools with namespaced names (`server_tool` or OpenCode convention) and sanitized schemas; expose `list_mcp_resources`, `read_mcp_resource`, `list_mcp_events` equivalents.
   - Permission integration: MCP tool calls follow agent permission rules and ask by default; approval cards show server+tool.
   - OAuth: reuse Von's provider MCP sign-in contract where its orchestration supports MCP sign-in; otherwise surface auth-required tool error and reuse existing UI pattern.
   - Settings: minimal management inside the existing Settings structure (list servers, add local/remote, enable/disable, test connection) using existing form components; no redesign.
2. Web search/fetch:
   - Wire `webfetch`/`websearch` to 9Router `/v1/web/fetch` and `/v1/search` with configured search provider; if none connected, tool is not advertised (or returns clear error).
   - Map successful/error responses into OpenCode-equivalent tool outputs.
3. Media tools:
   - Connect `image-generate`/`video-generate` tools to 9Router media endpoints when a capable provider connection exists; output saved to workspace (temp or specified path) consistent with OpenCode behavior.
4. Custom commands + plugins/custom tools:
   - Finish command markdown execution parity (front-matter, variables).
   - Port OpenCode plugin/custom-tool loading for workspace plugins: load JS/TS plugin definitions that register tools/hooks; run in isolated context with host services; tool errors isolated; document supported subset if some OpenCode plugin APIs are TUI-specific.
5. Von-mapped platform tools (audit each first, then implement or explicitly exclude):
   - Worktrees → Von worktree service (already exists: `packages/...` worktree APIs/tools).
   - Automations → Von scheduled tasks/automations.
   - Cross-session search/session tools → Von thread/conversation search if available.
   - Artifacts → map to Von attachment/file features if an equivalent exists; otherwise omit tool and record in parity report.
   - Model list tool → 9Router catalog.
   - Session interrupt/steer/model listing equivalents wired to Von orchestration where supported.
   - Produce `docs/specs/opencode-parity-report.md` listing every reference capability with status: implemented / mapped / excluded-with-reason.

**Exit criteria**

- [ ] A local stdio MCP server (and a remote mock) exposes tools in loop, invokes with approval, surfaces output; resources list/read works; reconnect tested.
- [ ] Web search/fetch works via 9Router when configured and disables cleanly otherwise.
- [ ] Custom plugin tool loads and runs; a faulty plugin doesn't break turns.
- [ ] Every row of Section 5 has an implementation or an explicit, documented exclusion mapped to a Von equivalent decision.

---

### Phase 7 — Hardening, polish, release readiness

**Goal:** Everything above is safe, stable, cross-platform, and release-ready.

**Work items**

1. Security review:
   - Loopback binding only; per-launch bearer token never exposed to web renderer (server proxies all calls); constant-time token checks; auth scopes on every bridge route.
   - No secrets in logs/telemetry/errors; redact keys/tokens in diagnostics.
   - Validate all node/proxy/model inputs; SSRF considerations for custom base URLs and MCP remote URLs (at least explicit user intent, no hidden fetch); shell permission rules honored by all tools incl. plugins/subagents.
   - Confirm 9Router headless guard blocks dashboard/login/landing and unauthenticated API access (existing tests) + catalog endpoint protected.
2. Robustness:
   - Port conflicts, port reuse after crash, rapid toggle on/off, concurrent first requests, server restart, corrupt 9Router DB recovery, missing engine resource message.
   - Clean shutdown ordering: stop active turns → abort loop requests → stop engine → remove temp/child processes. Windows job-object/taskkill verification.
   - Disk space/state growth: usage/log rotation or cap inside DATA_DIR; reset connections cleans DB rows properly.
3. Cross-platform:
   - Paths (spaces, backslashes), spawn args on Windows, shell tool differences, line endings, signals.
   - Ensure desktop builds for macOS/Linux include engine path resolution; document any packaging differences (asar unpack rules).
4. Settings & defaults:
   - Ensure default OFF behavior identical; labs copy updated; remove dead settings UI; keep settings schema backward compatible (decoding defaults, optional legacy keys).
   - Add any needed environment override for developers only (e.g., `VON_NINEROUTER_DIR`) documented internally, not user-facing.
5. Diagnostics & support:
   - Engine status available to existing diagnostics surfaces; last error readable; restart action; log location under stateDir; support bundle redaction.
   - Friendly failure strings for common cases (engine missing, port failure, OAuth failure, key invalid, quota).
6. Docs & release:
   - Update architecture docs (`docs/architecture/*`) with new loop/router design.
   - Write release notes (what changed, that feature is behind the experimental switch, how sign-in differs when on, combos/round-robin explicitly not included).
   - Third-party license notice for 9Router (MIT) + upstream commit; note stripped UI/headless modifications.
   - Clean up leftover prototype code, TODOs, unused imports, dead routes; ensure repo has no nested git repo; `git status` clean of artifacts.

**Exit criteria**

- [ ] Security review checklist signed off.
- [ ] Cross-platform build scripts succeed; packaged app starts/stops engine cleanly.
- [ ] No dead code/routes from prototype; docs + release notes + license present.
- [ ] Typechecks (contracts, opencode-loop, server, web) pass with zero errors; builds succeed.

---

### Phase 8 — Post-implementation testing & verification (executed after Phases 0–7)

**Goal:** Prove the feature and the whole update are genuinely shippable.

**8.1 Automated**

- Unit tests:
  - 9Router service lifecycle (start/stop/restart/crash/toggle/port), auth, migration, catalog mapping, single-connection enforcement.
  - OAuth driver state machine per flow type (authorize/callback/device code/manual code/proxy, cancel, reconnect).
  - Loop runtime: tool schemas, permissions lattice, approvals, compaction, session persistence, error mapping, stream parsing (text/reasoning/parallel tools/usage).
  - Subagents: spawn/background/completion/follow-up/nesting/cancel/usage rollup.
  - Skills discovery/tool; MCP client with mock stdio/HTTP servers; commands; instructions; plugins; platform tool adapters.
- Integration tests (mock upstream behind 9Router):
  - Create API-key connection → discover models → loop turn with tools.
  - Custom OpenAI-compatible node → connect → models → loop turn.
  - Mock OAuth provider flow → connection created → model call.
  - Provider HTTP 429/401/500/timeout → friendly error, no cross-provider fallback.
  - Engine down mid-turn → turn fails gracefully, engine restarts.

**8.2 Live/manual matrix (after implementation)**

- Providers: at least one OAuth provider (e.g., Antigravity/Codex/Claude subscription), one API-key provider, one local endpoint (Ollama or LM Studio), one custom OpenAI-compatible endpoint, and one free/web-cookie provider if available.
- For each: connect from Settings → Providers, see models in picker, run loop turn with streaming + tool call + approval card, verify usage and error cases (invalid key, disconnected provider).
- Loop capabilities end-to-end: subagent spawn/background/follow-up/nested; plan mode read-only; skills; local MCP server tools + approval; web search/fetch; todo list; command; `AGENTS.md`; attachments (image/PDF); compaction on long thread; abort/interrupt; app restart resumes session/child state.
- Feature OFF regression: existing providers sign-in and normal chat/paths unchanged; no 9Router process spawned; no `/api/nine-router` calls from web.
- Packaged app: clean install test on Windows (primary) and build smoke on macOS/Linux; verify engine bundled, starts on switch, stops on quit (no orphan node processes), nothing written to `~/.9router` or equivalent; toggle off stops engine.
- Stability: idle CPU/RAM of engine, repeated toggles, long session, crash-recovery.

**Exit criteria**

- [ ] All automated suites green.
- [ ] Live provider matrix and capability checklist pass (or any external-provider failures triaged as non-code with evidence).
- [ ] Feature-off regression clean.
- [ ] Clean-machine packaged app test passes.
- [ ] Release checklist complete → update shippable.

---

## 7. File & module map (where work lands)

| Area                     | Paths                                                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings contracts       | `packages/core/contracts/src/settings.ts`, related provider/runtime contracts                                                                                                                                  |
| Loop package (expand)    | `packages/providers/opencode-loop/src/` → add `runtime/`, `tools/`, `agents/`, `skills/`, `mcp/`, `session/`, `config/`, `events/`, `platform/` (mirroring `D:\Opencode\packages\core\src`)                    |
| Loop adapter / transport | `packages/providers/opencode-loop/src/adapter.ts`, `llm.ts`, `stream-client.ts`, `step.ts`, `tools.ts`, `permission.ts`, `compaction.ts`, `types.ts`                                                           |
| Router service           | `apps/server/src/provider/NineRouterService.ts` (+ split: `NineRouterRuntime.ts`, `NineRouterCatalog.ts`, `NineRouterOAuth.ts`, `NineRouterMigration.ts`)                                                      |
| Router HTTP bridge       | `apps/server/src/provider/nineRouterHttp.ts` (+ OAuth routes module)                                                                                                                                           |
| Registry wiring          | `apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts`, `apps/server/src/server.ts`                                                                                                                     |
| Settings UI              | `apps/web/src/components/settings/providers/ProviderSettingsPanel.tsx`, new router panel components beside existing ones, remove `NineRouterSettingsSection.tsx`, update `settingsSearch.ts`, labs toggle copy |
| Model picker             | existing picker sources under `apps/web/src/models/*`, `useScopedModelAvailability.ts`, picker components                                                                                                      |
| Vendored engine          | `vendor/9router/` (source; patched state isolation, headless single-connection/no-combos, catalog endpoint), vendored into main repo                                                                           |
| Desktop packaging        | `apps/desktop` build scripts/resources config; root build scripts                                                                                                                                              |
| Tests                    | `apps/server/src/provider/*.test.ts`, loop tests under `packages/providers/opencode-loop`, web logic tests                                                                                                     |
| Docs                     | `docs/specs/9router-opencode-loop-ship-plan.md` (this file), `docs/specs/opencode-parity-report.md`, release notes, architecture updates                                                                       |

---

## 8. Key risks & mitigations

| Risk                                                                              | Mitigation                                                                                                                                                                   |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9Router writes usage/logs to `~/.9router` ignoring `DATA_DIR`                     | Phase 0 path audit + fail-closed assertion when headless; verify in smoke and packaged app                                                                                   |
| 9Router's built-in multi-account/fallback semantics leak through                  | Headless mode disables combos + enforces one connection/provider; Von never calls combo routes; verify request routing uses only the single connection                       |
| OAuth flows vary heavily by provider (device code, manual code, proxies, cookies) | Port generic flow driver from 9Router's original dashboard modal; rely on 9Router backend endpoints; test each flow type; catalog metadata drives which UI path is shown     |
| Electron spawn/package issues                                                     | `ELECTRON_RUN_AS_NODE=1`; resource path resolution; asar unpack; automated packaged app smoke test                                                                           |
| Node version / SQLite driver differences in Electron's Node                       | Verify `node:sqlite` availability in Electron's Node; rely on 9Router's sql.js fallback; bundle required deps in standalone output                                           |
| Scope of OpenCode parity is large                                                 | Phases split by capability groups; source-of-truth port from `D:\Opencode`; parity report tracks every row; platform tools map to Von equivalents or are explicitly excluded |
| Loop state loss / in-memory history on restart                                    | Phase 4 persistent session store; child sessions persisted; rehydration tests                                                                                                |
| Security exposure from local engine                                               | Loopback only, random port, per-launch bearer token, server-side bridge with Von auth scopes, redaction                                                                      |
| Vendor build output bloats repo / nested git                                      | Source-only vendoring; build artifacts generated in packaging step; ignore output                                                                                            |
| Existing unrelated web type errors block release                                  | Phase 7 requires zero errors; fix pre-existing errors in affected build path as part of hardening                                                                            |

---

## 9. Release checklist (end of Phase 7 + Phase 8)

- [ ] Single switch verified; OFF path unchanged.
- [ ] 9Router vendor tracking clean; license/provenance included.
- [ ] Desktop installers built for Windows/macOS/Linux with engine bundled.
- [ ] All automated tests green; clean-machine packaged smoke passed.
- [ ] Live provider + capability test matrices passed.
- [ ] No orphan processes / no writes outside stateDir after quit.
- [ ] Parity report complete; release notes + architecture docs updated.
- [ ] Version bumped and release notes published.
