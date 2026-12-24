# Chat Side Build Report

Integration branch: `feat/chat-side` (worktree `D:\deckcode-worktrees\integration`).

## What shipped

- **Phase 0 (foundation)**: `packages/contracts/src/chatSide.ts` schemas, `Project.kind` (`"chat" | "code"`), SQLite migration `122_ChatSide.ts`, `chat_side` feature flag (default ON), `docs/notebooks-spec.md`, `docs/build-decisions.md`, `docs/build-state.md`.
- **Thread 1 (switch, sidebar, notebooks)** (`f14aac3a`): `[ Chat | Code ]` switch above New in the left sidebar (fresh installs default to Chat; existing installs keep last choice), mode-aware New button label, notebooks (`kind: "chat"`) reusing the project shell with folders under `%USERPROFILE%\Documents\Deck Code\<notebook>\`, sidebar shell and bottom bar unchanged.
- **Thread 2 (notebook conversation and composer)** (`7597f3db`): text-only conversation surface (`apps/web/src/chat-side/conversation/`) without branch/worktree/engine/folder controls, single plain `Created <filename>` line per document, orchestrator guard rejecting branch/worktree on notebook threads.
- **Thread 3 (document builders, storage, templates)** (`e64c91f7`): `create_document` MCP tool and pure builders for Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PDF, CSV, Markdown, HTML, charts, diagrams, and ZIP archives; templates (brief, report, deck, budget); `chat_documents` persistence with `logical_name` vs `file_name`.
- **Thread 4 (memory engine)** (`a3a10c73`): `apps/server/src/memory/` (`ChatMemoryStore`, `FactExtractor`, `Blocklist`), personal vs work scoping, decay, deduplication, master switch, secret/credential blocklist, `project.memory-fact-saved` event.
- **Thread 5 (right-hand document panel)** (`17fc331`): `apps/web/src/chat-side/panel/` docked right of notebook conversations, drag-resizable with persisted width, per-chat tabs, Download / Open in native app / Open folder / Close, overlay on narrow windows, `Created ...` line opens the document, pure unit-tested open/close/rebuild rules.
- **Thread 6 (memory settings UI and in-chat note)** (`c0764a1`): `apps/web/src/chat-side/memory-ui/` with `/settings/memory` route (`MemorySettingsPanel`), master switch, "About you" and expandable "In projects and notebooks" lists with counts, `learned in <source> · <date>` provenance, Remove, "Forget everything" with one confirm dialog, credential-content redaction, and the dismissible `Remembered: <fact>. Undo` in-chat line (`MemorySavedNote`).
- **Thread 7 (desktop shell)** (`4861fd6`): `DesktopTray` (`New chat`, `New conversation`, up to 5 recent items, `Quit`), close-to-tray on Windows and Linux (macOS unchanged), opt-in Start at login in General settings (`ElectronApp.getLoginItemSettings` / `setLoginItemSettings`), mode-aware OS notification click routing (`ThreadNotificationCoordinator`), and `Explain` / `Summarize` / `Fix this` capture quick actions in `SnapShotCoordinator` reusing the existing capture shortcut.
- **Thread 8 (sharing)** (`864df30`): one-click `Share` button in `ChatHeader` (`GuestShareIndicator`) reusing the existing guest-share mechanism (`GuestShareService`, `GuestPage`, `ReadOnlyThreadTimeline`, per-share session cookie), auto-copying the link, with `New link` (re-share) and `Stop sharing` (revoke).
- **Release notes**: added `0.3.0` curated release notes entry in `apps/web/src/components/releaseNotes.data.ts`.

## Merge order

All branches merged into `feat/chat-side` with `--no-ff` in thread order:

1. `chat-side/1-switch-notebooks` (`f14aac3a`)
2. `chat-side/2-notebook-chat` (`7597f3db`)
3. `chat-side/3-documents` (`e64c91f7`)
4. `chat-side/4-memory-engine` (`a3a10c73`)
5. `chat-side/5-document-panel` (`17fc331`)
6. `chat-side/6-memory-ui` (`c0764a1`)
7. `chat-side/7-desktop-shell` (`4861fd6`)
8. `chat-side/8-sharing` (`864df30`)

## Decisions made without asking

All binding decisions are recorded in `docs/build-decisions.md`. Additional implementation defaults applied during Waves 2 and 3:

- **Tray recent items cap**: capped at 5 most recently updated threads/chats, labeled with their mode (`chat` or `code`).
- **In-chat `Remembered` note auto-dismiss**: auto-dismisses after 8 seconds and tracks dismissed event IDs in component state so each save appears once.
- **Sharing in chat header**: reuses `canShareWithGuestAtom` and `GuestShareService` directly; clicking `Share` creates and copies the link in one step, falling back to the dialog only if creation fails.
- **Release notes**: added `0.3.0` curated entry in `releaseNotes.data.ts` without bumping `package.json` versions until an actual release is tagged.

## Verification status

Verified on `feat/chat-side` after all merges:

- Root typecheck: `pnpm typecheck` — 39/39 packages passed (`EXIT=0`).
- Root test suite: `pnpm exec vp test run --passWithNoTests` — 21 test files / 122 tests passed (0 failures, 0 skipped).
- Lint: `vp lint` clean (0 warnings, 0 errors) on all touched files across Waves 2 and 3.

## Not finished / Requires human verification

1. **OS permissions for screen capture** (macOS Screen Recording / Accessibility, Linux portal permissions, Windows capture verification).
2. **Code signing** (Windows Authenticode / macOS notarization).
3. **App store / release distribution** (and adding third-party license overrides for 5 transitive `@betteroffice/*` packages — `saxes`, `binary`, `buffers`, `chainsaw`, `https` — flagged by `vp build`'s `third-party-licenses` plugin).
4. **Live OS-level manual QA**: tray icon menu and close-to-tray on Windows/Linux, start-at-login toggle across reboot, OS notification click routing from background/tray, capture quick-action flow end-to-end, and live guest-share link in a private browser window over a Deck Connect tunnel.

## Exact commands to verify the build

```powershell
# Workspace-wide typecheck
pnpm typecheck

# Full test suite (shared, web, server, desktop)
pnpm exec vp test run --passWithNoTests

# Per-app checks
Set-Location apps/web; pnpm exec vp run typecheck; pnpm test
Set-Location apps/server; pnpm exec effect-tsgo tsrs --noEmit; pnpm test
Set-Location apps/desktop; pnpm exec effect-tsgo tsrs --noEmit; pnpm test
```
