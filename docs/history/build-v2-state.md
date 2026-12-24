# Build State - Deck Code v2 ("Chat becomes a product")

Base branch: `feat/chat-side` in `D:\deckcode-worktrees\integration`.
Prompt: `docs/build-v2-prompt.md`.

## Phase 0 (Orchestrator)

- **Status**: DONE (`7a18f7d8` on `feat/chat-side`; root typecheck 39/39 EXIT=0, 21 test files / 122 tests pass, lint clean)
- **What shipped**:
  - `apps/web/src/components/page-kit/`: extracted `PageShell`, `PageHeading`, `PillTabs`, `SearchField`, `SectionHeading`, `ListRow`, `HeroCard`, `EmptyCard`, `index.ts` from Customize; refactored `CustomizePage.tsx` and `SkillsTab.tsx` to consume `page-kit` with identical DOM/classes.
  - Route stubs: `apps/web/src/routes/_chat.schedules.tsx` and `apps/web/src/routes/_chat.artifacts.tsx` plus placeholder `SchedulesPage.tsx` and `ArtifactsPage.tsx` (`routeTree.gen.ts` regenerated via `vp build`).
  - Default chat container contract: `DEFAULT_CHAT_CONTAINER_TITLE = "Chats"`, `DEFAULT_CHAT_CONTAINER_FOLDER = "Chats"` in `packages/contracts/src/chatSide.ts`; `isDefaultChat?: boolean` in `packages/contracts/src/project.ts`, `orchestrationProject.ts`, `applicationEvent.ts`; migration `124_ChatV2.ts` adding `is_default_chat` to `projection_projects` + `Migrations.ts` entry; `ProjectStore.ts` + `ProjectCommands.ts` (rejects rename/archive/delete on `isDefaultChat`) + `ProjectService.ensureDefaultChatContainer` (idempotent, creates `<documents>/Deck Code/Chats`).
  - Per-mode default model contract: `chatDefaultModelSelection` and `codeDefaultModelSelection` on `ServerSettings` and `ServerSettingsPatch` in `packages/contracts/src/settings.ts`.
- **Decisions taken**:
  - `ensureDefaultChatContainer` lives on `ProjectService` (Effect service with FS/Path/Store access) while `ProjectCommands.ts` enforces the pure rename/archive/delete invariants on `isDefaultChat`, because `ProjectCommands.ts` is pure.
  - Regenerated `routeTree.gen.ts` by running `vp build` inside `apps/web`.
- **Conflicts with v1 spec (`docs/notebooks-spec.md`)**:
  - v2 replaces the v1 nested notebook tree and "New chat" sidebar row with a flat `Chats` list and `+ New notebook` action; v2 brief wins.

## Wave 1 - The Brain (MERGED)

- **T1 / U1 Free engine**: branch `chat-side-v2/1-engine` (`b5a1be78`), merged into `feat/chat-side` at `b767b760` (2026-12-04).
  - Shipped: `OpenCodeInstallation.ts` (detection order configured -> PATH -> bundled -> managed, SHA-256 verification before execution, offline fallthrough), `providerInstallation.ts` + `builtInDrivers.ts` integration, per-mode default model resolution in `serverSettings.ts`, optional bundled OpenCode resource staging in `scripts/build-desktop-artifact.ts`, web `apps/web/src/chat-side/free-engine/` chain/labels/notice/hook, `FirstRunGate.tsx` free-engine bypass to `"app"`, `ComposerControlsBar.tsx` unreachable-provider notice wiring in chat mode (`170330ae`).
  - Decisions: Bundled OpenCode staging is opt-in via `DECKCODE_BUNDLED_OPENCODE_PATH` (+ optional `DECKCODE_BUNDLED_OPENCODE_SHA256`) so CI builds stay +0 MB by default while release pipelines bundle with SHA-256 sidecar; upstream downloads verify against GitHub Releases `SHA256SUMS`; `ProviderInstallation.layer` provides `OpenCodeInstallation.layer` internally.
  - Deferred: none.
- **T2 / U2 Chat brain**: branch `chat-side-v2/2-chat-brain` (`7f25237a`), merged into `feat/chat-side` at `370fee8a` (2026-12-04).
  - Shipped: `chatPersona.ts` mode-aware preamble (code byte-for-byte unchanged, chat warm plain language without coding-harness prompts), adapter integration in `ClaudeAdapterV2`, `CodexAdapterV2`, `AntigravityAdapterV2`, `ProviderTurnStartService`, per-kind MCP tool allowlist (`chatToolPolicy.ts`) enforced across `McpSessionRegistry`, `McpToolExposure`, `McpHttpServer`, and `tool_search`, per-mode default model routing (`modeModelRouting.ts` + `notebookThreadCreation.ts` + `ChatView.tsx`), and chat chrome leak audit/gating in `ConversationCapabilities.tsx`, `ChatView.tsx`, and `ChatComposer.tsx`.
  - Decisions: Added `"chat-mode"` MCP capability and `projectKind` on `McpInvocationScope` rather than touching `packages/provider-core`. External provider packages (`packages/provider-opencode`, `packages/provider-acp`, etc.) receive the chat persona preamble via `ProviderTurnStartService` and restricted MCP tools via `McpHttpServer`.
  - Deferred: package-level runtime instructions inside third-party `packages/provider-*` remain untouched per ownership rules.
- **Verification after Wave 1 merge**: root `pnpm typecheck` 39/39 EXIT=0; workspace `pnpm exec vp test run --passWithNoTests` 28 files / 167 tests passed.

## Wave 2 - The Surface (MERGED)

- **T3 / U3 Flat chat list & default container**: branch `chat-side-v2/3-flat-chats` (`491490a4`), merged into `feat/chat-side` at `717b2733` (2026-12-04).
  - Shipped: `SidebarThreadHeader.tsx` top block (`Customize`, `Schedules`, `Artifacts`, hiding `New chat` in Chat mode), `apps/web/src/chat-side/chats/` (`ChatsList`, `ChatListFilterMenu` with exact 3 options, `ChatRowMenu` with Rename/Delete only, `chatList.logic.ts` + 5 tests), `apps/web/src/chat-side/notebooks/` (`defaultChatContainer.ts` + 5 tests, `useEnsureDefaultChatContainer.ts`, updated `ChatEmptyHero.tsx` ready-to-type copy), `Sidebar.tsx` flat list in Chat mode while preserving Code mode and bottom bar unchanged, `_chat.index.tsx` and `_chat.new.tsx` lazy default container landing, `ProjectService.ts` `toProject` `kind` preservation, `ProjectCommands.test.ts` (5 new tests).
  - Merge-time seam fixes landed by orchestrator: fixed `ProjectStore.ts` `project.created` to persist `payload.kind`, and wired dedicated `projects.ensureDefaultChat` WS RPC + `projectEnvironment.ensureDefaultChat` atom backing `useEnsureDefaultChatContainer.ts` directly with `ProjectService.ensureDefaultChatContainer`.
  - Decisions: 3-option filter menu modeled as sort (Newest first / Name A-Z) + toggle (Only ones with files or scheduled items) so sorting and filtering compose without adding a 4th option; "files" filter currently reads `useDocumentPanelStore` and will be wired to T6's `listAllLive` atom at Wave 3 merge.
  - Deferred: feeding server-wide `listAllLive` thread IDs into the ChatsList file filter until T6 lands in Wave 3.
- **T4 / U4 Memory scoping**: branch `chat-side-v2/4-memory-scope` (`f22bf2ab`), merged into `feat/chat-side` at `6e4cbab4` (2026-12-04).
  - Shipped: `ChatMemoryExtractor.ts` pure helpers (`scopeExtractedFactForContainer`, `coerceFactsForContainer`) coercing all extracted facts in `isDefaultChat` containers to `scope: "personal"` (`ownerProjectId: null`), `ChatMemoryExtractor.test.ts` (4 unit + SQLite integration tests), `ChatMemoryStore.test.ts` retrieval isolation test, and copy-only note in `MemorySettingsPanel.tsx`.
  - Decisions: Exposed `capture` on `ChatMemoryExtractor.make` for deterministic integration testing without editing `server.ts`.
  - Deferred: none.
- **Verification after Wave 2 merge**: root `pnpm typecheck` 39/39 EXIT=0; workspace `pnpm exec vp test run --passWithNoTests` 31 files / 187 tests passed; lint 0 warnings / 0 errors on all seam files.
- **Next unblocked threads**: Wave 3 (T5: U5 Schedules Page, T6: U6 Artifacts Page).

## Wave 3 - The Payoff (MERGED)

- **T5 / U5 Schedules page**: branch `chat-side-v2/5-schedules` (`f9e8d721`), merged into `feat/chat-side` at `8b36281e` (2026-12-04).
  - Shipped: `packages/contracts/src/scheduledTask.ts` (`monthly` schedule variant capped at `dayOfMonth` 1..28, `missedRunPolicy?: "skip" | "run_on_wake"`, `lastRunMissed?: boolean`), migration `125_ScheduledTaskMonthly.ts` + `Migrations.ts` entry, `apps/server/src/scheduledTasks/Schedule.ts` + `Schedule.test.ts` (8 tests for monthly rollover, 28th cap, `isSameSchedule`, `isMissedFixedTimeRun`), `ScheduledTaskService.ts` + `ScheduledTaskService.test.ts` (2 tests for `run_on_wake` catch-up + `lastRunMissed` vs `skip`), `apps/web/src/components/schedules/SchedulesPage.tsx` (using `page-kit`, Active/Paused tabs, search, HeroCard with "From a chat", plain-word cadence badges, "Missed - ran on wake" amber state, webhook footer note), `ScheduleEditorDialog.tsx`, `schedulesPage.logic.ts` + `schedulesPage.logic.test.ts` (12 tests), and `scheduledTasksSettings.logic.ts` `monthly` handling.
  - Merge-time seam fixes landed by orchestrator: updated `apps/mobile/src/features/settings/SettingsScheduledTasksRouteScreen.tsx` and `scheduledTaskDraft.ts` to handle the new `monthly` schedule union variant.
  - Decisions: `ScheduleEditorDialog` sets `threadMode: "new_thread"` and `missedRunPolicy: "run_on_wake"` for tasks created from the Schedules page, leaving Settings tasks defaulting to `"skip"`. `ThreadNotificationCoordinator` already fires completion notifications for settled `new_thread` runs without extra hooks.
  - Deferred: none.
- **T6 / U6 Artifacts page**: branch `chat-side-v2/6-artifacts` (`080c3f4d`), merged into `feat/chat-side` at `839bdfda` (2026-12-04).
  - Shipped: `packages/contracts/src/chatSide.ts` (`ChatDocumentListInput`, `ChatDocumentListResult`, `ChatDocumentDeleteInput`, `ChatDocumentDeleteResult`) + `rpc.ts` registrations, `apps/server/src/documents/ChatDocumentStore.ts` (`listAllLive`, `softDelete`) + `ChatDocumentStore.test.ts` (3 SQLite tests), WS handlers + `RpcAuthorization.ts` + `RpcInstrumentation.ts`, `packages/client-runtime/src/state/server.ts` + `apps/web/src/state/chatDocuments.ts`, detached panel support (`ARTIFACTS_PANEL_KEY`, `DetachedDocumentPanelHost` in `DocumentPanelHost.tsx`, `documentPanelStore.ts`, `documentPanelRules.test.ts`, shared `useDocumentFileActions.ts`), and `apps/web/src/components/artifacts/ArtifactsPage.tsx` + `artifactsPage.logic.ts` + `artifactsPage.logic.test.ts` (4 tests).
  - Merge-time seam fixes landed by orchestrator: wired `serverEnvironment.chatDocumentsList` into `apps/web/src/chat-side/chats/ChatsList.tsx` (`threadKeysWithFiles`) so the Wave 2 "Only ones with files or scheduled items" filter includes persisted server documents across all chats.
  - Decisions: Added `chatDocuments.delete` RPC alongside `chatDocuments.list` so the Artifacts row ellipsis menu's Delete action soft-deletes cleanly without touching filesystem storage.
  - Deferred: none.
- **Verification after Wave 3 merge**: root `pnpm typecheck` 39/39 EXIT=0; workspace `pnpm exec vp test run --passWithNoTests` 36 files / 217 tests passed; `vp lint` 0 warnings / 0 errors on all modified seam and Wave 3 files.
- **Next unblocked threads**: All waves complete (Phase 0 + Waves 1-3 merged into `feat/chat-side`).

## Waves

| Wave | Thread | Workstream        | Branch                        | Merge Commit | Date       | Status |
| ---- | ------ | ----------------- | ----------------------------- | ------------ | ---------- | ------ |
| 1    | T1     | U1 Free engine    | `chat-side-v2/1-engine`       | `b767b760`   | 2026-12-04 | MERGED |
| 1    | T2     | U2 Chat brain     | `chat-side-v2/2-chat-brain`   | `370fee8a`   | 2026-12-04 | MERGED |
| 2    | T3     | U3 Flat chat list | `chat-side-v2/3-flat-chats`   | `717b2733`   | 2026-12-04 | MERGED |
| 2    | T4     | U4 Memory scoping | `chat-side-v2/4-memory-scope` | `6e4cbab4`   | 2026-12-04 | MERGED |
| 3    | T5     | U5 Schedules page | `chat-side-v2/5-schedules`    | `8b36281e`   | 2026-12-04 | MERGED |
| 3    | T6     | U6 Artifacts page | `chat-side-v2/6-artifacts`    | `839bdfda`   | 2026-12-04 | MERGED |

## U1 Installer Size Impact

- **Downloaded at install time (default, `DECKCODE_BUNDLED_OPENCODE_PATH` unset)**: **+0 MB** installer delta; `OpenCodeInstallation` downloads and SHA-256 verifies the platform archive once into `<baseDir>/tools/opencode/<version>/`.
- **Bundled in desktop installer (`DECKCODE_BUNDLED_OPENCODE_PATH` set)**: **+45-65 MB** compressed (~90-130 MB uncompressed per platform+arch) staged into `prod-resources/opencode/<exe>` + `.sha256` sidecar, eliminating first-launch network download.
