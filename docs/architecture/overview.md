# Deck Code — Deep Technical & Architectural Review (`v0.2.15`)

This document consolidates **five detailed technical review documents** examining Deck Code from product scope and monorepo architecture down to orchestration internals, frontend editor mechanics, and concrete engineering debt.

---

## Document 1: Executive Product & Platform Overview

### 1.1 Product Identity

**Deck Code** (`@deckcode/monorepo`) is a local-first, multi-provider AI coding workspace and agent orchestration platform. Unlike single-vendor CLIs or IDE extensions bound to one model family, Deck Code acts as a unified **agent control plane** that can run, stream, interrupt, checkpoint, fork, delegate, and visually inspect work across **12 built-in coding agent drivers** while providing full Git/worktree isolation, integrated browser/device previews, terminal sessions, PR/issue workflows, and third-party tool connectors.

### 1.2 Delivery Surfaces (`apps/*`)

| App              | Package Name          | Stack                                                                                            | Role                                                                                                                                                                                                                                                    |
| ---------------- | --------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desktop**      | `@deckcode/desktop`   | Electron (`boot.ts`, `main.ts`, `preload.ts`, `DesktopApp.ts`)                                   | Cross-platform desktop shell (Windows NSIS, macOS `.dmg` arm64/x64, Linux `.AppImage`) with window-controls overlay, auto-updater, CLI shim (`DesktopCliShim.ts`), macOS permission preloads, Linux secret storage, and bundled speech/server runtimes. |
| **Web UI**       | `@deckcode/web`       | React + Vite (`vite-plus`) + TanStack Router + Tailwind CSS v4 + `@effect/atom-react`            | Primary workspace UI shared by Electron and browser clients.                                                                                                                                                                                            |
| **Server / CLI** | `deck`                | Node.js `26.13.1` + Effect-TS + SQLite (`effect/sql`)                                            | Local daemon hosting `orchestration-v2`, RPC/WebSocket server, HTTP asset/preview endpoints, MCP HTTP server, Git/VCS operations, and provider child processes.                                                                                         |
| **Mobile**       | `@deckcode/mobile`    | Expo / React Native (`components`, `connection`, `features`, `native`, `persistence`, `widgets`) | Companion mobile client for remote thread monitoring, approvals, and prompt dispatch.                                                                                                                                                                   |
| **Marketing**    | `@deckcode/marketing` | Web                                                                                              | Product marketing site.                                                                                                                                                                                                                                 |

### 1.3 Core User Workflows

1. **Multi-Provider Thread Execution**: Start or resume coding threads against any enabled provider (`Claude`, `Codex`, `Cursor`, `OpenCode`, `Antigravity`, `Grok`, `Kiro`, `Pi`, `Muse`, `Fx`, `OpenAICompatible`, or `AcpRegistry` agents), switch models/providers mid-thread via automatic context handoff, and track per-provider usage/rate limits.
2. **Worktree-Isolated Parallelism**: Create threads bound to project root, an existing worktree, or a newly branched Git worktree (`vcsCreateWorktree`), and delegate subagent tasks into isolated worktrees without dirtying the user's working tree.
3. **Interactive Developer Tooling**: Built-in file browser, diff viewer (`@pierre/diffs`), multi-session PTY terminal (`terminal/`), live web preview (`preview/` with element picker & PiP preloads), mobile device/simulator control (`device/`), and inline `deck-ui` / `html_render` visuals.
4. **Extensibility & Memory**: Customize global and repository-scoped **Skills**, connect external SaaS tools via **Connectors** (Composio + Supabase edge proxy), expose toolkits over **MCP**, automate recurring tasks via **Scheduled Tasks** & webhooks, and retain durable **Project Memory** across threads.
5. **Remote & Collaborative Access**: Pair and control linked machines (`peerLinks.*` over SSH / Tailscale / cloud relay) and share read/interactive **Guest** sessions (`guestShare.*`).

---

## Document 2: Monorepo Architecture, Effect-TS Backend & Persistence

### 2.1 Workspace Package Topology (`packages/*`)

The monorepo uses **`pnpm@12.14.0`** workspaces, **`vite-plus`** (`vp`) for build/test/lint/fmt, and **`@effect/tsgo`** (`0.67.1`) for Effect-aware typechecking:

- **Core & Shared**:
  - `@deckcode/contracts`: Shared Effect Schema definitions, branded IDs (`EnvironmentId`, `ThreadId`, `ProjectId`, `RunId`, `MessageId`, `CommandId`, `ProviderInstanceId`, `RuntimeMode`, `ProviderInteractionMode`), and `WS_METHODS` RPC contracts (`packages/contracts/src/rpc.ts`).
  - `@deckcode/shared`: Cross-runtime utilities (`inlineSkills.ts`, `composerInlineTokens.ts`, `composerContextReferences.ts`, `searchRanking.ts`, `themePalettes.ts`, `themeCss.ts`, `orchestrationV2ThreadError.ts`, `databaseMigrationLog.ts`).
  - `@deckcode/client-runtime`: Client-side state atoms, provider skill/model resolution (`providerSkills.ts`, `composer-model-mentions`), and RPC client bindings.
- **Provider & Protocol Packages (13)**:
  - `provider-core`, `provider-acp`, `provider-acp-registry`, `provider-cursor`, `provider-fx`, `provider-grok`, `provider-kiro`, `provider-muse`, `provider-openai-compatible`, `provider-opencode`, `provider-pi`, `effect-acp`, `effect-codex-app-server`.
- **Source Control Packages (9)**:
  - `source-control-core`, `source-control-definitions`, `source-control-github`, `source-control-gitlab`, `source-control-bitbucket`, `source-control-azure-devops`, `source-control-forgejo`, `source-control-gitcafe`, `source-control-cursor-origin`, `source-control-tanstack-source`.
- **Issue Trackers, Secrets & Networking**:
  - `issue-tracker-linear`, `issue-tracker-jira`.
  - `secret-provider-core`, `secret-provider-definitions`, `secret-provider-onepassword`.
  - `ssh`, `tailscale`.
- **Native & Cloud Extensions**:
  - `native/resource-monitor`: Rust crate (`Cargo.toml`) for host/process resource telemetry (`serverGetHostResources`, `serverGetProcessResourceHistory`).
  - `supabase/functions/composio-proxy/index.ts`: Edge function proxying connector OAuth and tool execution.

### 2.2 `orchestration-v2` Engine (`apps/server/src/orchestration-v2`)

The heart of the backend is an **event-sourced, projection-backed orchestration engine**:

- **Command & Event Pipeline**:
  - `Orchestrator.ts` (~17.8k LOC) + `ThreadCommandExecutor.ts` + `CommandReceiptStore.ts` process `OrchestrationV2Command`s idempotently and append `OrchestrationV2StoredEvent`s to `EventStore.ts`.
  - `ProjectionStore.ts` + `ProjectionMaintenance.ts` + `WireProjection.ts` maintain denormalized SQLite read models (`threads`, `runs`, `turn_items`, `sessions`, `shell_summaries`) and support keyset-paginated history (`threadHistoryPaging.ts`).
  - `EffectOutbox.ts` + `EffectWorker.ts` drive reliable asynchronous side effects and reactors (`PullRequestSyncReactor.ts`, `PullRequestWatchReactor.ts`, `DelegatedTaskQuestionReactor.ts`).
- **Run Execution & Streaming**:
  - `RunExecutionService.ts`, `RunFinalizationService.ts`, `QueuedRunOrder.ts`, and `DispatchModeLimit.ts` coordinate queued vs. steering turns.
  - `ProviderTextDeltaCoalescer.ts` and `ThreadLiveEventCoalescer.ts` batch high-frequency token deltas within `LiveStreamBudget.ts` before pushing over WebSocket.
- **Checkpointing & Context Handoff**:
  - `CheckpointCaptureService.ts` and `CheckpointRollbackService.ts` capture Git/file diff blobs (`003_CheckpointDiffBlobs.ts`) per turn so threads can rewind safely (`CheckpointRestoreSafety.ts`).
  - `ContextHandoffService.ts` + `ContextHandoffDelivery.ts` + `ProviderSwitchService.ts` summarize and transfer conversation state (`full_thread_summary` / `ContextSourcePoint`) when switching providers/models mid-thread or compacting (`IdleCompactionService.ts`).

### 2.3 SQLite Persistence (`apps/server/src/persistence/Migrations.ts`)

Storage uses SQLite via `effect/sql/Migrator` with **123 sequential migrations**:

- **Core Event & Projection Tables (`001`–`055`)**: `OrchestrationEvents`, `OrchestrationCommandReceipts`, `CheckpointDiffBlobs`, `ProviderSessionRuntime`, `Projections`, `OrchestrationV2` (`055`), `RemoveRedundantProjectionIndexes` (`056`), `DropUnusedV1Projections` (`063`).
- **Search, Indexing & Counts (`069`–`107`)**: Full-text/message search (`069_ThreadMessageSearch`, `081_ProjectionMessageSearchText`), keyset & active-turn indexes (`073`, `082`, `086`, `094`, `098`–`102`), and `105_TaskFolders`.
- **Recent Platform Features (`108`–`123`)**: `108_AgentFeedback`, `109_IssueTrackerAccounts`, `110_Workflows` (plus `113`–`119` for tags, mail, pools, subjects), `120_ProjectMemory`, `121_ConnectorsAndSkills`, `122_ChatSide` (`/side` / `/btw` side chats), and `123_ChatDocumentLogicalName`.

### 2.4 RPC & WebSocket Surface (`WS_METHODS` in `packages/contracts/src/rpc.ts`)

The server exposes a strongly typed RPC surface grouped by domain:

- **Projects & Workspace**: `projects.*` (file read/write/search, scratch/notebook creation), `workspace.*` (folder scanning, task folders, layout commands).
- **VCS, Git, PRs & Review**: `vcs.*` (pull, status, refs, worktrees), `git.*` (stacked actions, PR resolution), `review.*` (branch commits, diff previews), `pullRequests.*` (list, stack, checks, review guides, inline comments, thread resolution, reactions), `sourceControl.*` (lookup, clone, publish).
- **Issues**: `issues.*` & `issueTrackers.*` (Linear/Jira account connection, project binding, issue creation/comments/state transitions).
- **Interactive Surfaces**: `terminal.*` (open, attach, observe, write, resize), `preview.*` (open, resize, close, profiles, status), `device.*` (configure, list, open, action, EAS/simlock).
- **Orchestration, Workflows & Automation**: `workflows.*`, `scheduledTasks.*` (upsert, enable, runNow, webhook token rotation & delivery logs), `peerLinks.*` (pair, link, subscribeThread, historyPage).
- **Extensibility & Memory**: `connectors.*` (catalog search, OAuth connect/poll, permissions), `skills.*` (list, read, create, update, toggle, import, delete), `memory.*` (listFacts, deleteFact, forgetEverything, setEnabled, subscribeSaved), `mcpApps.*`.
- **Diagnostics & Telemetry**: `server.*` (config, provider install/auth/limits, storage cleanup & DB space reclaim, trace/process diagnostics, host/process resource history, OTLP check, usage summary).

---

## Document 3: AI Provider, Orchestration & Extensibility Layer

### 3.1 Provider Driver Abstraction (`packages/provider-core` & `apps/server/src/provider`)

`apps/server/src/provider/builtInDrivers.ts` registers **12 built-in drivers** in `BUILT_IN_DRIVERS`:

- `CodexDriver`, `ClaudeDriver`, `CursorDriver`, `GrokDriver`, `FxDriver`, `OpenCodeDriver`, `OpenAICompatibleDriver`, `AntigravityDriver`, `KiroDriver`, `PiDriver`, `MuseDriver`, `AcpRegistryDriver`.
- **8 usage-reader drivers** (`BUILT_IN_USAGE_DRIVERS`: `Claude`, `Codex`, `Grok`, `Pi`, `OpenCode`, `Muse`, `Antigravity`, `Cursor`) feed unified usage and rate-limit telemetry (`UsageLimitRecoveryWorker.ts`).
- `ProviderAdapterRegistry.ts`, `ProviderSessionManager.ts`, `ProviderTurnStartService.ts`, `ProviderTurnControlService.ts`, and `ProviderEventIngestor.ts` normalize heterogeneous provider protocols (ACP, Codex app-server, Claude CLI/SDK, OpenCode, Antigravity, OpenAI-compatible HTTP) into a single `orchestration-v2` turn/item stream.
- Provider installation, authentication, and OAuth/profile handoff are first-class RPCs (`provider.install.*`, `provider.auth.*`, `provider.chatgpt.*`, `server.*AcpRegistry*`).

### 3.2 Subagents, Workflows & Scheduled Tasks

- **Subagent Delegation**: Supports both provider-native subagents and Deck-managed `delegate_task` children across different providers/models or isolated `worktree` checkouts, tracking delivery state (`075_SubagentDeliveryState`) and child question routing (`DelegatedTaskQuestionReactor.ts`).
- **Workflows (`apps/server/src/workflows`)**: Supports multi-agent workflow definitions (`workflows.saveDefinition`), run execution, pools (`118_WorkflowPools`), inter-agent mail (`117_WorkflowMailSender`), and user-answer/resume controls.
- **Scheduled Tasks (`apps/server/src/scheduledTasks`)**: Supports cron schedules, one-shot timers, and inbound webhooks (`057_ScheduledTaskWebhooks`, `058_WebhookRelayDeliveries`, `067_WebhookDedupe`).

### 3.3 Skills, Connectors & MCP Server

- **Skills (`apps/server/src/skills/SkillRegistryService.ts`)**:
  - Scans global roots (`~/.agents/skills`, `~/.claude/skills`, `~/.gemini/config/skills`) and project roots (`<project>/.agents/skills`, `<project>/.claude/skills`).
  - Parses `SKILL.md` frontmatter/body, enumerates supporting `scripts/` files, stores enable/disable & source metadata in `skill_preferences`, and deduplicates by `(scope, normalizedName)` so copied skills across multiple agent folders appear once per scope.
  - Supports creating, editing, toggling, deleting, and importing skills from GitHub URLs.
- **Connectors (`apps/server/src/connectors/`)**:
  - `ConnectorCatalog.ts`, `ConnectorService.ts`, and `ComposioClient.ts` (backed by `supabase/functions/composio-proxy`) manage third-party integrations with per-connector permissions, OAuth polling, and in-chat auth prompts (`ConnectorAuthAction.tsx`).
- **MCP Server (`apps/server/src/mcp/McpHttpServer.ts`)**:
  - Exposes internal `connectors` and `skills` toolkits over HTTP MCP to running agent sessions.

### 3.4 Project Memory (`apps/server/src/memory/`)

- `ProjectMemoryExtractor.ts` and `ProjectMemoryStore.ts` extract and persist durable project facts, conventions, architecture notes, and decisions (`120_ProjectMemory`), surfaced in Settings → Memory and injected into subsequent threads.

---

## Document 4: Frontend UX, Composer & Workspace Design

### 4.1 Routing & Shell (`apps/web/src/routes`, `apps/web/src/components/sidebar`)

- **TanStack Router** routes cover the main thread view (`_chat.$environmentId.$threadId.tsx`), new thread (`_chat.new.tsx`), drafts (`_chat.draft.$draftId.tsx`), Customize (`_chat.customize.tsx`), Usage (`_chat.usage.tsx`), Workflows (`_chat.workflows.tsx`), Issues (`_chat.issues.tsx`), Pull Requests (`_chat.pull-requests.tsx`), Linked remote threads (`_chat.linked.$viaEnvironmentId.$linkedEnvironmentId.$linkedThreadId.tsx`), Guest/Pair/Approve flows, and **23+ Settings sub-routes**.
- **Sidebar (`Sidebar.tsx`, `SidebarThreadHeader.tsx`, `SidebarThreadRow.tsx`, `SidebarSectionLabel.tsx`)**:
  - Virtualized/content-visibility-optimized thread rows (`card`, `folder`, `folder-multiline`, `slim` variants) with drag-and-drop sorting (`@dnd-kit`), hover detail cards, live-activity indicators, unread/draft states, pinning, snoozing, and a collapsible `Settled` shelf.

### 4.2 Rich-Text Tiptap Composer (`ComposerPromptEditorTiptap.tsx` & `ChatComposer.tsx`)

The composer architecture preserves **plain Markdown/prompt text as the single source of truth** while rendering rich interactive inline nodes:

- **Token Pipeline**:
  - `composer-editor-mentions.ts` + `@deckcode/shared/composerInlineTokens` detect inline tokens (ignoring code blocks and math ranges) into `ComposerPromptSegment`s.
  - `composer-rich-text-doc.ts` converts segments into Tiptap `atom: true` inline nodes and round-trips them via `serializeEditorDoc` / `readAtomSource`:
    - `composer-mention` (`@path/to/file`)
    - `composer-skill` (`$skill-name` → `SkillChipPopover`)
    - `composer-model` (`model:<instance>/<model>` → `ModelMentionChip`)
    - `composer-slash-command` (`/<cmd>` at prompt start → `SlashCommandChipPopover`, e.g., `⏱ goal`)
    - `composer-connector` (`Use <Name>:` → `ConnectorChipPopover`, e.g., Gmail icon + `Gmail`)
    - `composer-citation` & `composer-context-reference`
  - `skillChipReplacements` dynamically reconciles text ↔ chips when provider skills, models, slash commands, or connectors finish loading.
- **Command Menu (`ComposerCommandMenu.tsx`, `useComposerMenuItems.ts`)**:
  - `@` triggers files, models, threads, and environments; `#` triggers pull requests; `/` triggers connectors, built-in commands (`/model`, `/side`, `/btw`, `/clear`), provider slash commands (`/goal`, `/compact`, etc.), and skills—with matching icons and descriptions.
- **Additional Composer Features**: Draft persistence (`useComposerDraftStore`), undo grouping (`composer-undo-grouping.ts`), prompt stashing, voice dictation (`ComposerSpeechButton.tsx`), image/file attachment strips, and mobile collapsed/expanded transitions.

### 4.3 Timeline, Visuals & Developer Panes

- **Timeline & Markdown (`ChatMarkdown.tsx`, `DeckUiBlock.tsx`, `deckUiSpec.ts`)**:
  - Supports streaming Markdown, syntax highlighting, `@pierre/diffs` patches, Mermaid diagrams, and **`deck-ui`** fenced JSON blocks (`stat`, `bars`, `table`, `callout`, `list`, `divider`, `tabs`) validated by a total parser (malformed specs gracefully fall back to code blocks).
- **Browser Preview, Device & Terminal**:
  - Embedded browser preview (`components/preview/`) with element-selection/annotation preloads, mobile simulator controls (`components/device/`), and multi-tab terminals (`components/terminal/`).
- **Theming (`apps/web/src/index.css`, `themePalettes.ts`, `themeCss.ts`)**:
  - Tailwind v4 `@theme inline` tokens with `--contrast-*` `color-mix()` boosting, glassmorphic composer surfaces (`ComposerSurface.tsx`), light/dark variants, and custom theme palette overrides.

---

## Document 5: Engineering Quality, Strengths, Gaps & Recommendations

### 5.1 Tooling & Verification Posture

- **Typechecking**: `@effect/tsgo` provides fast Effect-aware diagnostics (including Effect-specific rules like `processEnvInEffect` and `schemaClassMissingBrand`).
- **Formatting & Linting**: `vite-plus` (`vp fmt` and `vp lint` with 206 rules including `react/*` and custom `deckcode/*` rules such as `no-native-title-tooltip` and `no-unreasoned-state-sync`) runs cleanly as a pre-commit hook.
- **Testing**: Vitest via `vp test` across unit and browser projects, plus Rust `cargo test` for `native/resource-monitor`.

### 5.2 Key Architectural Strengths

1. **Protocol-Agnostic Rich Composer**: Keeping canonical prompt strings as the source of truth while rendering Tiptap atom chips avoids brittle dual-state synchronization and keeps undo/redo, copy/paste, mobile preview, and multi-provider dispatch simple.
2. **Effect-TS Discipline on the Server**: Explicit dependency injection, SQLite migrations, outbox-driven reactors, and typed `WS_METHODS` contracts make a very large feature surface (12 drivers, 9 VCS hosts, MCP, workflows, peer links) coherent and debuggable.
3. **Graceful Degradation**: Features like `deck-ui` visual blocks and unknown inline tokens fall back cleanly to plain text/code blocks when validation fails or a provider lacks support.

### 5.3 Observed Technical Debt & Gaps

1. **Pre-Existing Server Typecheck Errors (6 errors)**:
   - `effect-tsgo tsc -p apps/server/tsconfig.json --noEmit` currently fails on 6 pre-existing diagnostics:
     - `apps/server/src/speech/SpeechModelStore.ts:102` (`processEnvInEffect` — direct `process.env` access inside Effect)
     - `apps/server/src/workflows/WorkflowStore.ts:938, 945` (`unknown` error channel & overload mismatch)
     - `packages/source-control-tanstack-source/src/server/TanStackSourcePullRequestProvider.ts:380, 417` and `tanStackSourceJson.ts:288` (`exactOptionalPropertyTypes: true` mismatches)
2. **Monolithic UI & Orchestrator Files**:
   - Several core files have accumulated substantial size: `Orchestrator.ts` (~17,785 lines), `ChatComposer.tsx` (~4,344 lines), `Sidebar.tsx` (~3,326 lines), `ComposerPromptEditorTiptap.tsx` (~2,379 lines), `SidebarThreadRow.tsx` (~2,005 lines), and `index.css` (~2,650 lines). This increases merge conflict risk and cognitive load when modifying composer or sidebar behavior.
3. **Theme Token Layering**:
   - Some visual tweaks (such as dark-mode sidebar white text and light-mode `--message-surface: #ffffff`) live as late CSS overrides in `apps/web/src/index.css` rather than in `packages/shared/src/themePalettes.ts`. Over time, late CSS overrides can diverge from user-selectable custom themes.
4. **Provider Feature Asymmetry in `/` Menu**:
   - Because slash commands and skills come from each provider's live workspace snapshot, providers that do not advertise commands/skills (e.g., certain Antigravity configurations) show a minimal `/` menu compared to Claude/Codex, even when Deck-level skills exist on disk.

### 5.4 Recommended Next Actions

1. **Clear the 6 server `tsc` errors** and enforce `tsc --noEmit` for both `apps/web` and `apps/server` in CI.
2. **Decompose `ChatComposer.tsx` and `Orchestrator.ts`** incrementally into focused sub-modules (e.g., separating composer submission/draft hooks from layout JSX, and splitting thread-lifecycle vs. run-execution handlers in `orchestration-v2`).
3. **Consolidate theme palette tokens** into `themePalettes.ts` / `themeCss.ts` so light/dark sidebar and message-bubble contrast rules apply uniformly across all built-in and custom themes.
4. **Expand browser/component test coverage** around Tiptap inline chip interactions (`Backspace` deletion, paste boundaries, provider switching) and `DeckUiBlock` rendering.
