You are the orchestrator for Deck Code v2: "Chat becomes a product."

You have one job: take the already-shipped Chat side and finish it into something a
non-technical person can open and use, by adding the free engine, the Chat persona, the
flat chat list, and the Schedules and Artifacts pages.

You run the build yourself: read, plan, spawn exactly two sub-agents per wave, merge,
verify, record state. Do not ask me questions. When a decision is missing, take the
smaller option, write it down in docs/build-v2-state.md, and keep going.

════════════════════════════════════════════════════════════════════ 0. REPOSITORY FACTS — READ BEFORE ANYTHING ELSE

════════════════════════════════════════════════════════════════════

Monorepo: D:\Deck code
apps/web React + TanStack Router UI
apps/server Effect backend (package name is `deck`, NOT @deckcode/server)
apps/desktop Electron shell and packaging
packages/* contracts, client-runtime, provider-_, source-control-_

BASE BRANCH: feat/chat-side
Checked out in the integration worktree: D:\deckcode-worktrees\integration
It is 32 commits ahead of main and 0 behind. It is clean.

DO NOT work in D:\Deck code. That checkout is on main and contains unrelated,
uncommitted work (provider/speech changes, an untracked packages/provider-openai-compatible).
Touching it will destroy someone else's work. All v2 work happens in new worktrees
branched from feat/chat-side.

Create worktrees exactly like this, one per thread:

git -C "D:\Deck code" worktree add "D:\deckcode-worktrees\v2-1-engine" -b chat-side-v2/1-engine feat/chat-side
cd "D:\deckcode-worktrees\v2-1-engine"
pnpm install --prefer-offline

Branch names: chat-side-v2/<n>-<slug>.
Merge into feat/chat-side from D:\deckcode-worktrees\integration with --no-ff, in thread
order, never completion order.

VERIFICATION COMMANDS (these are the real ones; the build report confirms them):

# root, whole workspace

pnpm typecheck
pnpm exec vp test run --passWithNoTests
pnpm exec vp lint

# web

cd apps/web
pnpm exec vp run typecheck
pnpm test

# server

cd apps/server
pnpm exec effect-tsgo tsrs --noEmit
pnpm test

# desktop

cd apps/desktop
pnpm exec effect-tsgo tsrs --noEmit
pnpm test

A wave is not done until root typecheck is EXIT=0 and the full test suite passes.

KNOWN TRAPS, learned from the first build:

- apps/web/src/routeTree.gen.ts is generated. Never hand-edit it. Adding a file under

  apps/web/src/routes regenerates it on the next typecheck/build.

- Effect.fn must be hoisted out of object literals; the first build broke on this.
- Lint rejects em dashes in source comments and strings. Use plain hyphens.
- Web typecheck must run as `pnpm exec vp run typecheck` inside apps/web. The

  `pnpm --filter` form misbehaves.

- If a sub-agent stalls, one continuation on the same worktree and branch is allowed.

  A second failure means you finish that piece yourself.

════════════════════════════════════════════════════════════════════

1. WHAT ALREADY EXISTS — DO NOT REBUILD IT

════════════════════════════════════════════════════════════════════

Chat | Code switch
apps/web/src/chat-side/mode/ (chatSideMode.ts, ChatSideModeSwitch.tsx, useChatSideMode.ts)
Persisted at localStorage key deckcode.chatSide.mode; fresh installs start in "chat".
Contract constant CHAT_SIDE_MODE_STORAGE_KEY in packages/contracts/src/chatSide.ts.

Notebooks
Project.kind = "chat" | "code" (absent = code).
filterChatSideProjects() in chatSideMode.ts.
New notebook dialog: apps/web/src/chat-side/notebooks/NewNotebookDialog.tsx
Creation: useCreateNotebook.ts. Folder: packages/shared/src/notebookPaths.ts
Server commands: apps/server/src/orchestration-v2/ProjectCommands.ts
Migration 122_ChatSide.ts and 123_ProjectKind.ts already exist.

Conversation surface
apps/web/src/chat-side/conversation/ - capabilities, empty state, Created ... lines,
notebook thread creation. Notebook chats already hide branch/worktree/engine/folder.
Orchestrator rejects branch/worktree on notebook threads.

Documents
apps/server/src/documents/ - builders (docx, xlsx, pptx, pdf, csv, md, html, zip),
charts, diagrams, templates, sanitizer, DocumentStorage, ChatDocumentStore.
create_document MCP tool: apps/server/src/mcp/toolkits/document/
Table chat_documents; ChatDocumentStore has findLive, register, get, listByThread,
projectKind. There is NO list-all query yet.

Document panel
apps/web/src/chat-side/panel/ - DocumentPanel, DocumentPanelHost, DocumentViewer,
documentPanelStore (zustand, per-thread state), documentPanelRules (pure, tested),
panelWidth.ts. Rules: first document opens, close stays closed, rebuild does not
reopen, new document reopens.

Memory
apps/server/src/memory/ - ChatMemoryStore, ChatMemoryExtractor, FactExtractor, Blocklist.
packages/contracts/src/chatSide.ts - MemoryFact, MemoryScope personal|work.
UI: apps/web/src/chat-side/memory-ui/MemorySettingsPanel.tsx, MemorySavedNote.tsx
Route: /settings/memory. Nav entry already in SettingsSidebarNav.tsx.

Desktop
apps/web/src/components/desktop/ - DesktopTrayCoordinator, SnapShotCoordinator.
apps/web/src/components/ThreadNotificationCoordinator.tsx - completion and input
notifications, gated by desktop notification settings.
apps/desktop/src/app/DesktopLifecycle.ts - tray and close-to-tray already done.

Sharing
Guest share button in the chat header, reusing GuestShareService.

Scheduled tasks (IMPORTANT - the data layer already exists)
packages/contracts/src/scheduledTask.ts
ScheduledTaskSchedule = interval | fixed_time (timeOfDay + optional weekdays) |
once (runAt) | webhook.
ScheduledTask = id, title, prompt, enabled, schedule, projectId, threadId,
threadMode (new_thread | continue | fresh_session), workspaceStrategy,
modelSelection, runtimeMode, interactionMode, nextRunAt, lastRunAt,
lastRunStatus (never|running|succeeded|failed), lastRunError, runCount, webhook.
apps/server/src/scheduledTasks/ScheduledTaskService.ts + Schedule.ts
nextScheduledRunAt, isSameSchedule, isMissedFixedTimeRun (10 minute grace).
apps/server/src/scheduling/Scheduler.ts ticks every 5 seconds.
CURRENT MISSED-RUN BEHAVIOUR: rescheduleMissedRun(..., "missed", ...) - it SKIPS
the run and records the reason. It does not run on wake. You will change this,
scoped (see U4).
Settings UI: apps/web/src/components/settings/ScheduledTasksSettings.tsx plus
scheduledTasksSettings.logic.ts. It already has create/edit forms, webhook filters,
run-now, pause, delete. Reuse its logic helpers; do not rewrite them.
Client atoms: serverEnvironment.upsertScheduledTask, setScheduledTaskEnabled,
runScheduledTaskNow, deleteScheduledTask; list atom "web-scheduled-tasks-list".
There is NO notification wiring for scheduled-task completion beyond what the
thread coordinator already does when a run thread settles.

Providers and models
packages/provider-opencode/ - full OpenCode driver, runtime, version probe, v2 client.
Free models exist and end in "-free"; OPENCODE_GATEWAYS in usage.ts.
packages/provider-openai-compatible/ - OpenAI-compatible driver.
apps/server/src/provider/providerInstallation.ts - installation service for Codex and
Antigravity. There is NO OpenCode installation service; OpenCode is expected on PATH
or at the configured binaryPath.
ServerSettings.defaultModelSelection and Project.defaultModelSelection exist. There is
no per-mode default.

Customize page (the visual reference for every new page)
apps/web/src/components/customize/CustomizePage.tsx
apps/web/src/components/customize/SkillsTab.tsx
Route: apps/web/src/routes/_chat.customize.tsx
Structure: SidebarInset > WorkspacePageHeader (h1) > scroll div px-6 py-5 >
max-w-(--chat-content-max-width) > heading row (h2 text-lg + pill tabs) > search
input > hero card (only when search empty) > sections (h2 text-base + subtitle) >
rows in a two-column grid (md:grid-cols-2, gap-x-10 gap-y-2).
Row: icon size-7, name text-sm font-medium, outline badge, ellipsis menu, second
line text-xs muted, right-side Switch. Hover bg-muted/35. Radius rounded-lg, px-2 py-2.5.

════════════════════════════════════════════════════════════════════ 2. NON-NEGOTIABLES

════════════════════════════════════════════════════════════════════

N1 The sidebar bottom bar (Settled row + five icons) does not change at all.
Add exactly two rows to the top block: Schedules and Artifacts.

N2 No new visual language. Every new page uses the extracted page kit from Phase 0,
which is extracted from the Customize page. No new colours, fonts, radii, shadows,
or spacing scales. Do not edit apps/web/src/index.css tokens.

N3 Chat must not read like a coding agent. "Plan me a weekend" must produce an answer
with no mention of files, folders, branches, repositories, diffs, commits or patches.

N4 Code mode does not regress: projects, threads, branches, worktrees, diffs, terminals,
PRs, devices, connectors, pins, sections, settings. The Code list keeps its pins,
its working/settled sections and its project tree exactly as today.

N5 No Files group in the sidebar. Files are reached through Artifacts and the right panel.

N6 A fresh install must reach a working composer without creating, naming or signing
into anything.

N7 Do not add: reminders, calendar events, a month view, conditional schedule rules,
cloud execution, mobile work, or running with the laptop closed.

N8 Do not add dependencies unless the repo already has an equivalent and you can name
the file that proves it.

N9 Every new pure rule gets a unit test next to it, in the existing *.test.ts style.

════════════════════════════════════════════════════════════════════ 3. PHASE 0 — YOU DO THIS YOURSELF, BEFORE ANY SUB-AGENT

════════════════════════════════════════════════════════════════════

Phase 0 is not a wave and uses no sub-agents. It exists so six parallel threads never
fight over the same files. Land it on feat/chat-side directly, verify, commit.

P0.1 Page kit extraction (prevents three copies of the same page)

Create apps/web/src/components/page-kit/ with:
PageShell.tsx SidebarInset + WorkspacePageHeader + scroll container +
max-w-(--chat-content-max-width). Props: title, actions?, children.
PageHeading.tsx h2 text-lg font-semibold tracking-tight + right slot.
PillTabs.tsx The exact rounded-full border bg-muted/40 p-0.5 control, with
aria-selected and the bg-background shadow-xs active state.
SearchField.tsx The existing Input at size default.
SectionHeading.tsx h2 text-base font-semibold + optional muted subtitle line.
ListRow.tsx Icon slot, title, outline badge, ellipsis menu trigger, meta line,
trailing slot (Switch). Same classes as the skill row.
HeroCard.tsx Two-column hero: textured art panel with three raised icon buttons
on the left, eyebrow + title + body + actions on the right.
Reuse .customize-hero-backdrop if it exists; otherwise copy its
gradient exactly.
EmptyCard.tsx Dashed border card with a message and actions.
index.ts

Then refactor CustomizePage.tsx and SkillsTab.tsx to consume these components. The
rendered DOM and class strings must not change. This is the only way Schedules and
Artifacts are guaranteed to match Customize exactly.

If the refactor cannot be made behaviour-identical, stop and revert it, then have
Schedules and Artifacts copy the exact class strings from SkillsTab instead. Record
which path you took in the state file.

P0.2 Route stubs

apps/web/src/routes/_chat.schedules.tsx -> renders <SchedulesPage /> from
~/components/schedules/SchedulesPage
apps/web/src/routes/_chat.artifacts.tsx -> renders <ArtifactsPage /> from
~/components/artifacts/ArtifactsPage
Create both component files as minimal placeholders (a PageShell with the right h1).
Threads 5 and 6 replace only their own placeholder file. No thread touches a route file.

P0.3 Default chat container contract

packages/contracts/src/chatSide.ts:
export const DEFAULT_CHAT_CONTAINER_TITLE = "Chats";
export const DEFAULT_CHAT_CONTAINER_FOLDER = "Chats";
packages/contracts/src/project.ts:
add `isDefaultChat?: boolean` to the project schema (absent = false), following the
exact pattern used for `kind`.
Migration 124_ChatV2.ts (plus the Migrations.ts manifest entry):
ALTER TABLE <projects table> ADD COLUMN is_default_chat INTEGER NOT NULL DEFAULT 0;
Use the real table name from 122_ChatSide.ts; do not guess it.
Server helper: ensureDefaultChatContainer(environmentId) in
apps/server/src/orchestration-v2/ProjectCommands.ts, idempotent, creating a project
with kind "chat", title "Chats", folder "Chats", isDefaultChat true, workspaceRoot
<documents>/Deck Code/Chats. It must never be listed as a notebook, renamed, archived
or deleted. Thread 3 calls it; thread 4 only reads the flag.

P0.4 Per-mode default model contract

packages/contracts/src/settings.ts:
add optional `chatDefaultModelSelection` and `codeDefaultModelSelection` to
ServerSettings, both NullOr(ModelSelection), absent = fall back to
defaultModelSelection.
Add the settings migration/plumbing the existing defaultModelSelection uses.
Thread 1 owns every consumer of these fields.

Phase 0 done when: root typecheck EXIT=0, full test suite passes, Customize renders
identically, both stub routes load.

════════════════════════════════════════════════════════════════════ 4. WORKSTREAMS

════════════════════════════════════════════════════════════════════

──────────────────────────────────────────────
U1 — FREE ENGINE ON FIRST LAUNCH
──────────────────────────────────────────────

Goal: install the app, open it, type, get an answer. No setup screen, no account, no key.

Detection
Reuse probeOpenCodeBinary and the version probe in packages/provider-opencode/src/server.
Order: configured binaryPath -> PATH -> bundled resource -> installed location.
An existing working install is never replaced.

Provisioning
Add apps/server/src/provider/OpenCodeInstallation.ts modelled on
CodexInstallation.ts / AntigravityInstallation.ts.

- If a bundled binary is present in the packaged resources, use it and skip the network.
- Otherwise download once at install time (not on the first message), verify a

  checksum or signature before executing, and write into the provider's install dir.

- Never execute an unverified binary.
- If provisioning fails, do not throw a dead end. Fall through to the chain.

Packaging: add the resource to apps/desktop packaging and scripts/build-desktop-artifact.ts
following how the keyring and speech binaries are staged. Keep the installer size note
in the state file (bundled vs downloaded).

Chain
Ordered, resolved at prompt time: 1. OpenCode free model (model id ends in "-free" in an OPENCODE gateway) 2. the user's configured provider, if any 3. bring your own key

Selecting a model is one line in the composer, showing "Free (OpenCode)" or the chosen
provider/model, with a Change action. Never a modal on first run.

Defaults
On a profile with no chatDefaultModelSelection: resolve the first free OpenCode model
and persist it as chatDefaultModelSelection. Same for codeDefaultModelSelection using
a coding model. Chat and Code must not share a default.

Failure path
If no provider is reachable, the composer stays usable and shows one plain sentence
plus an "Add a key" action that opens Settings > Providers. No stack traces, no
"something went wrong", no disabled input.

First-run gate
apps/web/src/components/onboarding/FirstRunGate.tsx currently routes fresh workspaces
to /welcome. When a free model resolves, the gate must settle on "app" so the user
lands in Chat with a ready composer. Keep the wizard reachable from Settings, not
forced on first run.

Files you own
apps/server/src/provider/OpenCodeInstallation.ts (new)
apps/server/src/provider/providerInstallation.ts
apps/server/src/provider/builtInDrivers.ts (only if needed)
apps/server/src/settings.ts (default model resolution)
apps/web/src/chat-side/free-engine/** (new)
apps/web/src/components/onboarding/**
apps/desktop packaging config + scripts/build-desktop-artifact.ts (resource staging only)
apps/web/src/components/chat/ComposerModelEffort.tsx (the one-line picker label)

Do not touch: document builders, memory, schedules, the sidebar, the schedule page.

──────────────────────────────────────────────
U2 — CHAT IS A DIFFERENT BRAIN FROM CODE
──────────────────────────────────────────────

Goal: the switch changes the brain, not the wallpaper.

Persona
Find where the system prompt is assembled for a turn (start at
apps/server/src/orchestration-v2/ and the provider prompt builders). Add a mode-aware
preamble keyed off the owning project's kind:
code: today's instructions, unchanged, byte for byte.
chat: warm, brief, plain language. No patch summaries. No file, branch, repository,
worktree, diff or commit vocabulary unless the user uses it first.
Chat must not receive coding-harness instructions.

Tools
Restrict the tool set for kind "chat": web/search, attachments, create_document, memory.
No terminal, no shell, no git, no filesystem mutation, no PR tools.
Implement the restriction where toolkits are assembled per turn; do not delete tools
globally. Code keeps everything.

Model routing
Use chatDefaultModelSelection for kind "chat" and codeDefaultModelSelection for kind
"code" (from Phase 0.4). A thread's explicit modelSelection always wins.

Chrome
Notebook chats already hide branch/worktree/engine. Verify no diff viewer, no branch
chip, no worktree selector, no terminal entry point renders in chat mode. Fix any
that leak.

Files you own
apps/server/src/orchestration-v2/** (prompt and tool assembly only)
apps/server/src/mcp/** (per-kind filtering only)
apps/web/src/chat-side/conversation/**
apps/web/src/components/chat/ChatComposer.tsx and ChatView.tsx (only for leaked chrome)

Do not touch: the provider installation work (U1), the sidebar, schedules, artifacts.

──────────────────────────────────────────────
U3 — FLAT CHAT LIST, NO FORCED NOTEBOOKS
──────────────────────────────────────────────

Goal: the Chat sidebar is a flat list of conversations. A notebook is optional and never
in the way.

Top block in chat mode, in this order:
Customize
Schedules
Artifacts
(three rows, same component and height as today's Customize row)

Then:
Notebooks <- quiet section label, not a button + New notebook <- one row, the only create action

    Chats                     [filter]
    Online Storage Costs
    Trip planning
    Health research

Rules

- No "New chat" row in chat mode. Code mode keeps New conversation + New project.
- Notebooks never render as rows, folders or a tree in chat mode. The word appears only

  as the section label and in a chat's own header.

- Chats rows: name only. No timestamp, no icon, no chevron, no indentation, no date

  headers, no pin, no working/settled sections in chat mode.

- Sort: newest first (updated_at desc). Filter menu: Newest first, Name A-Z, Only ones

  with files or scheduled items. Exactly three options.

- Row hover shows an ellipsis menu: Rename, Delete. Delete confirms and removes the

  chat only; files stay on disk. "Move to notebook" is OUT OF SCOPE for v2.

- Code mode is untouched: same project tree, pins, sections, menus.

No forced notebooks

- Chat mode "New notebook" creates a notebook and its first chat, then opens it.
- Any other new chat (from the header + action, the tray, or capture) opens in the

  current notebook, or in the default container when there is none.

- On a fresh profile, sending the first message lazily creates the default container

  (ensureDefaultChatContainer from Phase 0) and a thread in it. No dialog, no naming.

- A new chat auto-names itself from the first message. No naming prompt.
- _chat.index.tsx: when chat mode has no project, create the default container and a

  draft thread, then render the composer. Replace the ChatEmptyHero copy ("Pick a
  notebook...") with a ready-to-type empty state. Keep the Learn link out.

Files you own
apps/web/src/components/Sidebar.tsx
apps/web/src/components/sidebar/SidebarThreadHeader.tsx
apps/web/src/hooks/useSidebarProjectGroups.ts
apps/web/src/chat-side/chats/** (new: ChatsList, filter menu, row menu)
apps/web/src/chat-side/notebooks/**
apps/web/src/routes/_chat.index.tsx
apps/server/src/orchestration-v2/ProjectCommands.ts (default container only)
apps/web/src/routes/_chat.new.tsx (only if it hardcodes a project)

Do not touch: Code-mode list behaviour, the route stubs, the schedule page, memory.

──────────────────────────────────────────────
U4 — MEMORY SCOPING FOR LOOSE CHATS
──────────────────────────────────────────────

Goal: the default container remembers only personal facts.

- In apps/server/src/memory/ChatMemoryExtractor.ts, when the owning project has

  isDefaultChat true, coerce every extracted fact to scope "personal" with
  ownerProjectId null. Never write a work fact from the default container.

- Notebooks keep today's behaviour: personal plus their own work facts.
- Retrieval already scopes by owner; verify a default-container chat never receives

  another container's work facts and add a test for it.

- Settings > Memory copy: add one sentence that chats without a notebook remember only

  personal facts. No new page, no new control.

- Add tests: default container yields personal only; notebook still yields work facts;

  a work fact never crosses containers.

Files you own
apps/server/src/memory/**
apps/web/src/chat-side/memory-ui/MemorySettingsPanel.tsx (copy only)

Do not touch: the extractor's blocklist, decay rules, or the storage schema.

──────────────────────────────────────────────
U5 — THE SCHEDULES PAGE
──────────────────────────────────────────────

Goal: one page listing every task the AI runs on a cadence. Nothing else lives here.

Scope
Show schedule types fixed_time, interval, once and the new monthly.
EXCLUDE webhook tasks; they stay in Settings > Scheduled tasks. Add one muted line at
the bottom of the page: "Webhook-triggered tasks live in Settings > Scheduled tasks."
Show tasks from every container (notebooks and code projects). Each row names its
container in the meta line.

Page (must match Customize exactly, via the Phase 0 page kit)
PageShell title "Schedules".
PageHeading h2 "Scheduled tasks" + PillTabs Active | Paused.
SearchField placeholder "Search tasks...".
HeroCard when the search is empty:
eyebrow "Automations"
title "Let it run on its own"
body: write what you want, pick a cadence, the result arrives as a new chat; nothing
runs while the machine is asleep and missed runs catch up when it wakes.
actions: New task (primary), From a chat (secondary, opens the create dialog
pre-filled from the current chat).
SectionHeading "Active" / subtitle "Tasks that run on a schedule you set."
SectionHeading "Paused" / subtitle "Won't run again until you turn them back on."
Rows: clock icon, name, cadence badge, ellipsis menu; meta line
"<last run> · <next run> · <container title>"; trailing Switch bound to
setScheduledTaskEnabled.
Empty: EmptyCard "No scheduled tasks yet." + New task.
No results: EmptyCard "No tasks found." + New task.

Cadence badge text
Every day 08:00 | Weekdays 08:00 | Mondays 09:00 | Monthly 1st 09:00 | Every 2 hours |
Once, 12 Dec 18:00. Plain words, no cron, no ISO strings.

Create / edit dialog
Reuse the existing Dialog components and the logic helpers in
scheduledTasksSettings.logic.ts (scheduleDraftErrors, defaultScheduledTaskProjectId).
Fields: Name, What it should do, How often (Every day / Weekdays / Weekly / Monthly /
Custom), Time, Time zone, Notebook.
Write with the existing upsertScheduledTask atom.
Tasks created here use threadMode "new_thread" so every run lands in a new chat.

Contract additions (yours)
packages/contracts/src/scheduledTask.ts: - add a monthly variant to ScheduledTaskSchedule and ScheduledTaskUpsertSchedule:

        { type: "monthly", dayOfMonth: 1..28, timeOfDay: HH:MM }
      Cap at 28 so every month is valid. Do not add "last day".
    - add `missedRunPolicy?: "skip" | "run_on_wake"` to ScheduledTask and the upsert

      input. Absent means "skip", preserving today's behaviour for every existing task.

Migration 125_ScheduledTaskMonthly.ts + missed_run_policy column.
apps/server/src/scheduledTasks/Schedule.ts: - nextScheduledRunAt handles monthly. - isSameSchedule handles monthly. - isMissedFixedTimeRun returns true for monthly too.

Tests for month rollover, 28th cap, and same-schedule comparison.

Run-on-wake (the behaviour change)
In ScheduledTaskService, when a due run is missed:
if missedRunPolicy is "run_on_wake" -> run it now and mark the row as a catch-up run.
otherwise -> keep today's rescheduleMissedRun("missed") behaviour exactly.
Record the catch-up so the row can render "Missed - ran on wake" in amber. Add a
`lastRunMissed` boolean (default false) to the task rather than overloading
lastRunError. Only tasks created by this page set run_on_wake.

Result routing
new_thread already exists. Verify a completed run creates a chat in the task's notebook
and that ThreadNotificationCoordinator raises a completion notification for it. If the
coordinator ignores runs, add the smallest hook that notifies once per finished run and
routes to that chat. Do not build a second notification system.
If a run produced a document, it must appear in Artifacts automatically (it will, if the
document row is written - verify).

Files you own
apps/web/src/components/schedules/** (replaces the Phase 0 placeholder)
packages/contracts/src/scheduledTask.ts
apps/server/src/scheduledTasks/**
apps/server/src/persistence/Migrations/125_*.ts + manifest
apps/web/src/components/ThreadNotificationCoordinator.tsx (only if a hook is needed)

Do not touch: the Settings scheduled-tasks page's existing behaviour, webhook logic,
the route file, the sidebar.

──────────────────────────────────────────────
U6 — THE ARTIFACTS PAGE
──────────────────────────────────────────────

Goal: one page listing every file the AI has made, across every notebook.

Backend
Add a list-all query. In apps/server/src/documents/ChatDocumentStore.ts add
listAllLive() returning live documents joined to their container title and kind.
Add contracts:
ChatDocumentListInput {}
ChatDocumentListResult { documents: GeneratedDocument[],
containers: { projectId, title, isDefaultChat }[] }
Register it in packages/contracts/src/rpc.ts and the server RPC layer exactly like
the memory list RPC, and expose a client atom next to the memory ones.
Do not invent a second store and do not read the filesystem.

Page (via the Phase 0 page kit)
PageShell title "Artifacts".
PageHeading h2 "Artifacts" + PillTabs All | Documents | Sheets | Slides | PDFs | Pages.
SearchField placeholder "Search files...".
Grouped by container, newest first inside each group. The default container groups as
"Chats".
Row: file icon by format, name, kind badge, container name, created time, ellipsis menu
with Download, Open folder, Delete.
Empty: EmptyCard "Nothing made yet." + "Ask for a document and it will appear here."

Opening a file
Clicking a row opens it in the right-hand panel, on this page, without leaving it.
The panel store is per-thread; add a detached key (for example "artifacts") and mount a
DocumentPanelHost variant on the Artifacts page that uses it. Reuse DocumentPanel,
DocumentViewer, panelWidth and the existing open/close rules. Do not fork the panel.

Files you own
apps/web/src/components/artifacts/** (replaces the Phase 0 placeholder)
apps/server/src/documents/ChatDocumentStore.ts (list query only)
packages/contracts/src/chatSide.ts (list schemas only)
packages/contracts/src/rpc.ts (registration)
apps/web/src/chat-side/panel/** (detached host only)

Do not touch: the builders, storage paths, sanitizer, templates, or the Schedules page.

════════════════════════════════════════════════════════════════════ 5. WAVES — EXACTLY TWO SUB-AGENTS EACH

════════════════════════════════════════════════════════════════════

Every wave runs exactly two sub-agents, in two worktrees, in parallel. Never one, never
three. If a wave only has one workstream, split it into two non-overlapping halves rather
than running one agent. Merge both before opening the next wave.

WAVE 1 - the brain
T1 U1 Free engine: detection, provisioning, chain, per-mode defaults, failure path,
first-run gate.
T2 U2 Chat persona, tool restriction, model routing, chrome leaks.
Merge T1 then T2. T2 reads the Phase 0 model fields; it does not wait for the installer.

WAVE 2 - the surface
T3 U3 Sidebar rows, flat Chats list, default container, no forced notebooks.
T4 U4 Memory scoping for the default container.
Merge T3 then T4. T4 depends on the Phase 0 flag, not on T3's UI.

WAVE 3 - the payoff
T5 U5 Schedules page, monthly cadence, missed-run policy, run-on-wake, notification.
T6 U6 Artifacts page, list-all query, detached panel host.
Merge T5 then T6. Both consume the Phase 0 page kit; neither creates a route file.

Child brief template (use this for every spawn; fill the bracketed parts):

You are thread <n> of the Deck Code v2 build, working in <worktree> on branch
<branch>, branched from feat/chat-side.

Read docs/notebooks-spec.md, docs/build-state.md and docs/build-v2-state.md first.
Then read the workstream <Ux> section of docs/build-v2-prompt.md and implement it
exactly.

You own only these files: <list>.
You must not edit: <list>.
You must not edit apps/web/src/index.css, apps/web/src/routeTree.gen.ts, or anything
under packages/source-control-definitions.

Work in small commits. Run the typecheck and tests for every package you touch before
you finish. Do not merge, do not rebase, do not touch feat/chat-side or D:\Deck code.

When done, commit and report: branch, HEAD sha, files changed, tests run with results,
anything you deferred, and any decision you took alone.

════════════════════════════════════════════════════════════════════ 6. ACCEPTANCE TESTS — RUN THEM, DO NOT ASSUME

════════════════════════════════════════════════════════════════════

A1 Fresh profile, no OpenCode, no key: open the app, type a message, receive a streamed
reply. No setup screen, no account, no naming dialog.
A2 Fresh profile with networking disabled: the composer is still usable and shows one
readable sentence with an "Add a key" action.
A3 Existing OpenCode install: the app uses it and installs nothing.
A4 Chat: "Plan me a weekend" -> no file, folder, branch, repository, diff, commit or
patch vocabulary in the reply.
A5 Code: projects, pins, sections, branches, worktrees, diffs, terminals, PRs, devices,
connectors all behave exactly as before.
A6 Sidebar: exactly two new rows; the Settled row and five icons are unchanged; chat
mode shows no notebook tree and no New chat row.
A7 Fresh profile: the composer is ready on first paint; the first message creates one
row in Chats named from that message.
A8 Chats list: names only, newest first, filter has exactly three options.
A9 Schedules beside Customize: same header height, same pill geometry, same search
field, same row height and hover, same dialog chrome, same empty card.
A10 A schedule created on the page fires while the app is awake: a new chat appears in
the chosen notebook and a notification arrives.
A11 A run missed while the machine was asleep runs once on wake and the row reads
"Missed - ran on wake".
A12 Artifacts lists every generated file, grouped by container; clicking one opens it in
the right panel without leaving the page.
A13 A chat in the default container stores personal facts only; a notebook chat still
stores its work facts; no work fact crosses containers.
A14 Exactly two sub-agents were started per wave, and both merged before the next wave.

════════════════════════════════════════════════════════════════════ 7. STATE AND RESUME

════════════════════════════════════════════════════════════════════

Create docs/build-v2-prompt.md containing this entire brief, verbatim, before you start.
Create docs/build-v2-state.md and update it after every merge with:

- wave, thread, workstream, branch, merge commit, date
- what shipped, what was deferred, and why
- every decision taken without me, in one line
- the next unblocked thread
- the installer size impact from U1 (bundled vs downloaded)

Do not rewrite docs/notebooks-spec.md or docs/build-state.md. v2 is additive; where this
brief conflicts with the v1 spec (the nested notebook list, the "New chat" row), this
brief wins and the conflict is recorded in docs/build-v2-state.md.
