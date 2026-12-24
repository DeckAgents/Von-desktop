# Build state — Chat side

Update this file at the end of every wave. A fresh session must be able to resume from it alone.

> NEXT ACTION: Phase 4 complete on `feat/chat-side`; see `docs/build-report.md` for verification results and human-only checks.

## Environment changes (2024 session, after Phase 0)

- The main checkout `D:\Deck code` was switched back to `main` by something outside this session (release commits
  `be16b72d`/`0510cc3a` are ahead; nothing of ours was lost — `feat/chat-side` retains all Phase 0 commits at `c076dd60`).
- To avoid fighting over the main checkout, integration merges now happen in a dedicated worktree:
  `D:\deckcode-worktrees\integration` checked out at `feat/chat-side`. Do not check `feat/chat-side` out in `D:\Deck code`.

## Where things are

- Integration branch: `feat/chat-side` (from `main` at `be16b72d`).
- Spec: `docs/notebooks-spec.md`. Binding decisions: `docs/build-decisions.md`.
- Worktrees (one per thread, node_modules junctioned to the parent checkout):
  - `D:\deckcode-worktrees\w1-1-switch-notebooks` branch `chat-side/1-switch-notebooks`
  - `D:\deckcode-worktrees\w1-2-notebook-chat` branch `chat-side/2-notebook-chat`
  - `D:\deckcode-worktrees\w1-3-documents` branch `chat-side/3-documents`
  - `D:\deckcode-worktrees\w1-4-memory-engine` branch `chat-side/4-memory-engine`
- Merge order is thread order (1, 2, 3, 4, then 5, 6, 7, then 8), never completion order.

## Commands

- Root typecheck: `pnpm typecheck` (workspace-wide).
- Web: `pnpm --filter @deckcode/web typecheck`, `pnpm --filter @deckcode/web test`.
- Server: `pnpm --filter @deckcode/server typecheck`, `pnpm --filter @deckcode/server test`.
- Desktop: `pnpm --filter @deckcode/desktop typecheck`, `pnpm --filter @deckcode/desktop test`.
- Single test file from repo root: `pnpm exec vp test run <path>`.

## Baseline

- Arrived RED: 2 errors in `scripts/build-desktop-artifact.ts`, 2 in `apps/mobile/src/features/threads/ComposerCommandPopover.tsx`,
  1 in `apps/server/src/speech/SpeechModelStore.ts`, plus contracts having no tests.
- All cleared in Phase 0 (documented suppressions only where justified; dead mobile `skill` trigger kind widened in
  `packages/shared/src/composerTrigger.ts`; `Config` used for the bundled speech dir).

## Phase 0 (landed on `feat/chat-side`)

- `packages/contracts/src/chatSide.ts`: notebook kind, mode, document formats/templates/content, document records,
  memory fact/settings, panel preference keys, feature flag name.
- `Project.kind` (`"chat" | "code"`, optional; absent = code).
- Migration `122_ChatSide.ts` (projection kind column, `chat_documents`, `memory_facts`, `memory_settings`) + manifest.
- `chat_side` feature flag, default ON.
- Docs: spec, decisions, this file; server `test` script added.

## Waves

| Wave | Thread                     | Worktree                | Status                                   |
| ---- | -------------------------- | ----------------------- | ---------------------------------------- |
| 1    | 1 switch/sidebar/notebooks | `w1-1-switch-notebooks` | MERGED (f14aac3a)                        |
| 1    | 2 conversation/composer    | `w1-2-notebook-chat`    | MERGED (7597f3db)                        |
| 1    | 3 documents/builders       | `w1-3-documents`        | MERGED (e64c91f7, orchestrator takeover) |
| 1    | 4 memory engine            | `w1-4-memory-engine`    | MERGED (a3a10c73)                        |
| 2    | 5 document panel           | `w2-5-panel`            | MERGED (17fc331)                         |
| 2    | 6 memory settings page     | `w2-6-memory-ui`        | MERGED (c0764a1)                         |
| 2    | 7 desktop shell            | `w2-7-desktop`          | MERGED (4861fd6)                         |
| 3    | 8 sharing                  | `w3-8-sharing`          | MERGED (864df30)                         |

## Failure log

- Thread 3 ran out of turns mid-task with all builders, storage, sanitizer, templates, and the MCP toolkit written
  but uncommitted. Peer `send_message` was unavailable (provider_unavailable), so one continuation delegate was
  spawned on the same worktree/branch scoped strictly to: finish tests, verify, commit. This is follow-up 1 of the
  permitted two attempts; a second failure means the orchestrator takes over the piece directly.
- Thread 4 also ran out of turns mid-task: apps/server/src/memory/ (store, extractor, blocklist, 22 tests) plus
  wiring in ProviderTurnStartService/runtimeLayer/server/ws and an additive applicationEvent.ts event were written
  but unverified and uncommitted. One continuation delegate spawned on the same worktree/branch (follow-up 1 of 2).

## Thread 2 result notes (merge-time)

- Commit `e7e519eb feat(notebooks): add text-only notebook conversation surface` on `chat-side/2-notebook-chat`.
- New module `apps/web/src/chat-side/conversation/` (capabilities model, empty state, created-document lines,
  notebook thread creation); integrates into `ChatView.tsx`, `ThreadRouteView.tsx`, `ChatComposer.tsx`,
  `ComposerControlsBar.tsx`, `ComposerModelEffort.tsx`, `TimelineWorkEntryRow.tsx`, `useComposerSend.ts`,
  and `apps/server/src/orchestration-v2/Orchestrator.ts` (rejects branch/worktree on notebook threads).
- Depends on thread 1 landing `kind` in the project shell/projection for notebooks to activate; its parser is
  tolerant of several document-result shapes until thread 3 lands the real contract.
- Verified: web + server typecheck, 21 tests / 5 files, lint clean.

## Merge log (continued)

- Wave 3 thread 8 (`864df30`) merged into `feat/chat-side` with `--no-ff` (clean merge).
- Wave 2 thread 7 (`4861fd6`) merged into `feat/chat-side` with `--no-ff` (clean merge). Gates after
  thread 7 merge: root `pnpm typecheck` 39/39 successful (EXIT=0); desktop tests 3 files / 6 tests pass;
  web tests 9 files / 51 tests pass.

- Wave 2 thread 5 (`17fc331`) and thread 6 (`c0764a1`) merged into `feat/chat-side` with `--no-ff` (clean merges).
  Gates after thread 6 merge: root `pnpm typecheck` 39/39 successful (EXIT=0, after fixing `ws.memoryListFacts`
  to hoist `Effect.fn` out of object literal); server tests 8 files / 61 tests pass; web tests 9 files / 51 tests pass.

- Thread 3 takeover: two failed attempts (stall + continuation stall). Orchestrator fixed the test harness
  (@effect/vitest layer idiom, provideMerge so FileSystem/Path/HomeDirectory stay in context), removed dead
  ineffective @effect-diagnostics directives, fixed the lint batch (namespace imports, hoisted schema compiles,
  unused vars, divider comments, em dash), and split the document record into `logical_name` (rebuild identity,
  migration 123 + backfill) vs `file_name` (on-disk name, collision-aware). Commit `e64c91f7`; 37/37 tests pass.
- Merges of threads 3 and 4 on `feat/chat-side`: both clean, no conflicts. Gates after both merges: root
  `pnpm typecheck` EXIT=0; server typecheck 0 errors, 8 files / 61 tests pass; web typecheck 0 errors, 6 files
  pass; shared 4 tests pass; contracts typecheck 0 errors.

## Merge log

- `f14aac3a` merge thread 1 (`1e32bbb1`, `52a45e93`): clean merge. Gates after merge: shared typecheck+tests (4),
  contracts typecheck 0 errors, client-runtime typecheck 0 errors, web typecheck 0 errors + tests (19/5 files),
  server typecheck 0 errors under apps/server/src + tests (2), root `pnpm typecheck` EXIT=0 (the marketing/astro
  caveat from the thread-1 report did not reproduce here).
- `7597f3db` merge thread 2 (`e7e519eb`): clean merge, no conflicts. Gates after merge: web typecheck 0 errors +
  tests 6 files pass, server typecheck 0 errors under src + tests pass, root `pnpm typecheck` EXIT=0.
- Thread 1 report caveats: server package is named `deck`, not `@deckcode/server`; web typecheck must run as
  `pnpm exec vp run typecheck` inside apps/web (the bare `pnpm --filter @deckcode/web typecheck` fails oddly).

## Pending

- Merge 1→4 in order, re-running the gates after each merge; then spawn 5, 6, 7; then 8; then Phase 4 QA,
  release notes, `docs/build-report.md`, and the human-only checklist (OS capture permissions, code signing, store distribution).

## Wave 3 prep (thread 8 — sharing, do not spawn until wave 2 is merged)

- Worktree to create at spawn time: `git worktree add D:/deckcode-worktrees/w3-8-sharing -b chat-side/8-sharing feat/chat-side` (+ node_modules junctions like the others).
- Existing mechanism to reuse: guest shares (packages/contracts/src/guestShare.ts — ThreadGuestShare, GuestShareCreateInput, GUEST_SHARE_PARAM, per-share session cookie, guest pages/routes). One Share button in the chat header; read-only link; revocable; recipient sees the conversation only.
- Server package is `deck`; web typecheck via `pnpm exec vp run typecheck` inside apps/web.
- Done when: link opens in a private window, revoking breaks it, recipient sees nothing beyond the shared conversation, expiry and deleted-chat handling are graceful.

## Phase 4 QA checklist (run on the integrated build)

1. Fresh install opens on Chat mode; existing install keeps its last mode across restart.
2. Create notebook and chat; send a message; attach an image and a file; no coding controls anywhere.
3. Produce Word, Excel, and deck via create_document; verify files land in %USERPROFILE%\Documents\Deck Code\<notebook>\ and the panel auto-opens; rebuild keeps one file and the panel stays closed; a different file reopens it; the "Created …" line opens the panel.
4. Personal fact learned in notebook A applies in notebook B and a code project; a work fact never leaves its container; deleting a fact changes the next message; fake API key is refused (unit-tested; re-verify end-to-end).
5. Memory page: lists, counts, Remove, Forget everything (one confirm), master switch; first-use note appears once with working Undo.
6. Close window leaves the app in the tray (Windows); tray menu New chat / New conversation / recents / Quit work; notifications route to the right mode and item; capture produces a chat with the image attached.
7. Share link opens read-only in a private window; revoke breaks it; recipient sees only the conversation.
8. Switch to Code: projects, folders, branches, worktrees, diffs, terminals, PRs, devices, settings all unchanged; bottom bar and sidebar shell identical.
9. Human-only afterwards: OS permissions for screen capture, code signing, app store distribution.
