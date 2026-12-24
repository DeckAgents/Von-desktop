# Notebooks (Chat side) — specification

Status: binding. Written before any Chat-side code landed. If a merge conflicts with this file, this file wins.

## 1. Why this shape

Deck Code's unit of durable work is already a _project_ that owns _threads_, messages, attachments,
model selection, sharing, notifications and a workspace folder. A notebook is exactly that unit with
three differences: it is created and listed under the Chat side, it owns a folder in the user's
Documents directory instead of a repository, and its threads never branch or create worktrees.

Therefore:

- A notebook is a `project` record with `kind = "chat"`. There is no second project entity.
  `kind` is absent on older rows and is read as `"code"`, so every existing row keeps its meaning.
- A notebook chat is a `thread` in that project. Message rendering, attachments, model selection,
  guest sharing, notifications and the composer are the existing thread machinery.
- Notebook chats use environment mode `local`; no branch, no worktree, no folder registry entry.
- Documents produced in a chat are files in the notebook folder plus a `chat_documents` row.
- Memory facts live in `memory_facts`; the existing per-project episodic summaries stay as they are.

## 2. Modes and the switch

`ChatSideMode = "chat" | "code"`.

- The switch is a two-segment control `[ Chat | Code ]` rendered at the top of the left sidebar,
  above the New button, always visible (also before any project/notebook exists).
- It is a radio-like group: roving tabindex, Arrow Left/Right moves selection, Enter/Space select,
  `aria-label="Switch between Chat and Code"`, each segment `role="radio"` inside `role="radiogroup"`.
- The chosen mode is persisted per client (`localStorage`, key `deckcode.chatSide.mode`).
  A client with no stored value starts in `chat`.
- Switching never destroys state: chat drafts, panel state and open routes are preserved per mode.
- The left sidebar, header, footer and bottom bar are the same component in both modes.
  The ONLY structural difference is the list area's contents:
  - `chat`: notebooks and their chats (New button = "New chat"; a notebook's own menu has "New conversation").
  - `code`: projects and threads exactly as today (New button = "New thread").
- Route guard: `chat` routes require mode chat, `code` routes require mode code. Entering a route of the
  other mode switches the persisted mode (it does not redirect to a different URL).

## 3. Notebook model

```ts
ProjectKind = "code" | "chat"
ServerProject.kind: ProjectKind (default "code")
```

Notebooks are created with:

- `title`: user-entered, trimmed, 1..128 chars; duplicates allowed.
- `folderName`: display title sanitized for the filesystem (see §5).
- `workspaceRoot`: `<documents dir>/Deck Code/<folderName>` (the notebook folder).
- `kind: "chat"`, `autoPull: false`, no scripts, no tracked folders, no repository identity.

Notebook operations: create, rename (title only; folder unchanged), expand/collapse, archive, delete.
Delete asks for confirmation and deletes the project record and its threads. It NEVER deletes files in
the notebook folder (non-negotiable 6).

A notebook row is structurally identical to a project row: same height, padding, icon slot,
title/action row, chevron affordance, hover/focus states, context menu items and ordering by pin/recency.
The only textual difference is the singular/plural label context ("notebook" vs "project").

## 4. Persisted shapes

### 4.1 Notebook (project row)

| column                                                              | type                           | notes                           |
| ------------------------------------------------------------------- | ------------------------------ | ------------------------------- |
| `project_id`                                                        | TEXT PK                        | existing                        |
| `kind`                                                              | TEXT NOT NULL DEFAULT `'code'` | new, `'chat'` for notebooks     |
| `title`, `workspace_root`, `created_at`, `updated_at`, `deleted_at` | existing                       |                                 |
| `pinned_at`, `archived_at`                                          | existing                       | reused for notebook pin/archive |

### 4.2 Notebook chat (thread row)

Reuses `projection_threads` unchanged. Invariants: `project_id` points at a notebook; `branch` and
`worktree_path` are null; `env_mode` is `local`; `model` carries the one-line model picker choice.

### 4.3 Generated document (`chat_documents`)

```ts
GeneratedDocument = {
  documentId: DocumentId,
  projectId: ProjectId        // notebook
  threadId: ThreadId          // chat
  fileName: string            // display name incl. extension, e.g. "Quarterly report.docx"
  format: DocumentFormat      // docx | xlsx | pptx | pdf | csv | md | html | zip
  template: DocumentTemplateId | null,
  relativePath: string        // "Deck Code/<notebook>/<file>", POSIX separators
  absolutePath: string,
  sizeBytes: number,
  buildId: string,            // changes on every rebuild of the same file
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  deletedAt: IsoDateTime | null,
}
```

Uniqueness: `(project_id, file_name)` among non-deleted rows. A rebuild of the same name updates the
row and writes in place; a new name inserts a row.

### 4.4 Memory (`memory_facts`)

```ts
MemoryScope = "personal" | "work";
MemoryFact = {
  factId: MemoryFactId,
  scope: MemoryScope,
  // personal facts have no owner; work facts are owned by exactly one project or notebook
  ownerProjectId: ProjectId | null,
  text: string, // one atomic sentence
  kind: "preference" | "profile" | "convention" | "decision" | "detail",
  sourceLabel: string, // "chat: <title>" or "project: <title>"
  sourceThreadId: ThreadId | null,
  importance: 1 | 2 | 3,
  learnedAt: IsoDateTime,
  lastUsedAt: IsoDateTime | null,
  deletedAt: IsoDateTime | null,
};
```

Invariants: at most 5 new facts per settled conversation; dedupe by normalized text within scope;
personal facts decay (see §7); secrets are rejected by the blocklist before storage; delete is honored
from the next prompt build.

### 4.5 Memory settings (`memory_settings`, singleton key/value)

`enabled` (master switch, default on), `lastExtractionAt`, `decayWatermark`.

## 5. On-disk layout

Documents directory:

- macOS/Linux: `~/Documents/Deck Code`
- Windows: `%USERPROFILE%\Documents\Deck Code`

Notebook folder: `<documents dir>/Deck Code/<sanitized notebook name>` (one level).

Sanitization: NFC normalize; replace `/ \ : * ? " < > |` and control chars with `-`; collapse
whitespace and repeated `-`; trim leading/trailing dots and spaces; cap at 80 chars; fall back to
`Notebook` when empty or reserved (`CON`, `PRN`, `AUX`, `NUL`, `COM1..9`, `LPT1..9`).

Collision: if the folder already exists and belongs to a different notebook, append ` (2)`, ` (3)`, …
until free. The same rule applies to generated file names inside a notebook folder.

Rebuild: the same logical file (same notebook + same requested file name) overwrites in place — one
file, one row, `buildId` bumped. It must never create `<name> (2).ext`.

Ownership: the app writes only inside notebook folders. It never deletes a user file; deleting a
notebook or document row leaves files in place.

## 6. Conversation contract

- Composer: text, attachment picker, one-line model picker (`provider / model`). No branch, worktree,
  engine, folder, device, terminal or diff controls appear anywhere in a notebook chat.
- Message rendering is the existing chat rendering (markdown, code, attachments, streaming).
- A document creation produces exactly one plain thread line: `Created <filename>`. The line is
  plain text, no icon, card, thumbnail, size or download control. Clicking it opens the document in
  the right panel.
- Rebuilds produce `Rebuilt <filename>` and do not reopen the panel.
- Attachments: images and files use the existing thread attachment storage.

## 7. Memory contract

Two scopes:

- **personal** — applies in Chat and Code, in every notebook and project.
- **work** — applies only inside its owning project or notebook.

Extraction runs when a conversation settles: 0–5 atomic facts, each classified personal or work.
Rule of thumb: if it would still be true in another conversation, it is personal.

Storage rules:

- Hard blocklist before any write: API keys, tokens, passwords, private keys, connection strings,
  credential-like assignments, and anything matching known secret prefixes. Rejected, never stored,
  never echoed back.
- Deduplicate normalized text within the same scope and owner.
- Personal facts decay: importance drops after 30 idle days, then removed after 180 idle days
  unless pinned/important. Work facts decay only with their project.
- Retrieval is scoped: Chat/Code prompts receive personal facts plus the work facts of the current
  project/notebook only. A work fact is never sent to another container.
- Deleting a fact or flipping the master switch changes the next prompt build immediately
  (no cached recall block survives a delete).

Memory UI (the only memory UI):

- One Settings page named "Memory": master switch, "About you" list, "In projects and notebooks" list
  with counts that expand. Each line: fact text, `learned in <source> · <date>`, and Remove.
- "Forget everything" with a single confirm.
- In chat: one dismissible line under the answer, `Remembered: <fact>. Undo`, auto-dismissed.
  This is the only memory UI that appears in a conversation.

## 8. Right-hand document panel

Tabs (one per open document), filename header, and actions: Download, Open in native app, Open folder,
Close. Drag-resizable width, remembered per client. On narrow windows (< 900px content width) it
overlays the conversation instead of shrinking it.

Open/close rules:

1. The first document in a chat opens the panel.
2. Closing the panel keeps it closed for that chat.
3. Rebuilding an existing document does not reopen it.
4. A new, different document reopens it.
5. Switching chats shows that chat's last-active document, or closes the panel if it has none.
6. Clicking a `Created …` line opens that document in the panel.

Panel state is per chat (`threadId`) and the width is global. Viewers are the existing file viewers
where a format has one; otherwise a metadata/download surface is shown (no new global shortcuts).

## 9. Sharing

One Share button in the notebook chat header. It reuses the existing guest-sharing mechanism
(`GuestShareCreateRpc` / guest routes). A share is a read-only link to one conversation, revocable and
re-shareable. The recipient sees the conversation transcript and attachments referenced by it, and
nothing else: no sidebar, no notebooks, no other chats, no memory, no Code-side UI.
Expired, revoked or deleted conversations show a clean unavailable state.

## 10. Desktop presence

- Tray icon: New chat, New conversation, Recent (5), Quit.
- Close-to-tray on Windows and Linux (window hides, app keeps running). macOS keeps today's behavior.
- Opt-in start at login (default off).
- Real OS notifications for: finished, approval needed, failed. Click focus the app and opens the
  correct mode and item.
- Screen capture reuses the existing capture shortcut and offers Explain / Summarize / Fix this;
  choosing one creates a notebook chat with the image attached.

## 11. File ownership map (per wave, one owner per file)

| Area                                  | Owner thread           | Files                                                                                                                                                                                                                                                                                                       |
| ------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| contracts, migration, feature flag    | orchestrator (Phase 0) | `packages/contracts/src/chatSide.ts`, `packages/contracts/src/project.ts`, `apps/server/src/persistence/Migrations/122_ChatSide.ts`, `Migrations.ts`, `packages/shared/src/FeatureFlags.ts`                                                                                                                 |
| switch, sidebar mode, notebook CRUD   | 1                      | `apps/web/src/chat-side/**` (mode/switch/sidebar files), `apps/web/src/components/Sidebar.tsx`, `apps/web/src/components/sidebar/**`, `apps/server/src/orchestration-v2/ProjectCommands.ts`, `ProjectStore.ts`, `apps/server/src/persistence/Migrations/123_ProjectKind.ts`, client-runtime project mapping |
| conversation, composer, created-line  | 2                      | `apps/web/src/chat-side/conversation/**`, `apps/web/src/routes/_chat.notebooks.*` (new route files only), composer adjunct files under `apps/web/src/chat-side/conversation`                                                                                                                                |
| document builders, storage, templates | 3                      | `apps/server/src/documents/**`, `apps/server/src/mcp/toolkits/document/**`, contract consumer only                                                                                                                                                                                                          |
| memory engine                         | 4                      | `apps/server/src/memory/**`, `apps/server/src/orchestration-v2/MemoryRecall.ts`                                                                                                                                                                                                                             |
| document panel                        | 5                      | `apps/web/src/chat-side/panel/**`, `apps/web/src/routes/_chat.documents.*` (new)                                                                                                                                                                                                                            |
| memory settings page, first-use note  | 6                      | `apps/web/src/chat-side/memory/**`, `apps/web/src/routes/_chat.settings.memory.tsx`, settings nav entry                                                                                                                                                                                                     |
| desktop shell                         | 7                      | `apps/desktop/src/shell/tray/**`, `apps/desktop/src/shell/notifications/**`, `apps/desktop/src/window/DesktopWindow.ts`, `apps/desktop/src/capture/**`                                                                                                                                                      |
| sharing                               | 8                      | `apps/web/src/chat-side/share/**`, `apps/server/src/guest/notebookShare.ts` (new)                                                                                                                                                                                                                           |

Any file not listed belongs to nobody: it must not be edited in a wave. If a thread needs a seam in
another thread's file, the orchestrator lands the seam in Phase 0 or at merge time.

## 12. Non-goals

- No photos, artwork, audio or video generation.
- No model-emitted binary formats (builders only).
- No team/org sharing, auth changes, or guest write access.
- No new global keyboard shortcuts.
- No changes to the Code side's projects, branches, worktrees, diffs, terminals, PRs, devices, settings.
- No Files group, no new sidebar sections or rows.

## 13. QA script (Phase 4)

1. Fresh profile → Chat mode, switch visible, empty state.
2. Create notebook, rename, expand, delete (files remain).
3. New chat → send message → reply.
4. Ask for a Word document, an Excel sheet and a deck → files under `Documents/Deck Code/<notebook>/`,
   panel opens on the first, `Created <file>` lines are plain.
5. Rebuild a document → one file on disk, panel stays closed.
6. Personal fact learned in notebook A appears in notebook B; work fact from A never appears in B;
   removing the fact changes the next reply's behavior.
7. Close window (Windows) → app stays in tray, tray items work, Quit exits.
8. Notification click opens the right mode and item.
9. Capture shortcut → Explain → chat with image attached.
10. Share → link opens in a private window, shows only the conversation; revoke → link fails.
11. Code mode: existing project/thread/diff/terminal flows unchanged; sidebar header, footer and
    bottom bar pixel-identical.
