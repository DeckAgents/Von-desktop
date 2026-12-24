# Build decisions — binding

These decisions were made by the build orchestrator without asking. They are binding for every
thread and must not be re-litigated. Where a decision restates the product brief, the brief wins on
conflict; where the brief left a gap, the choice below is the default.

## Product decisions restated (from the brief)

1. **Switch**: two segments `[ Chat | Code ]`, always visible above the New button, keyboard accessible,
   persisted per client; fresh installs default to Chat; existing users keep their last choice.
2. **Notebooks**: reuse the project record with a `kind` flag and no folder dependency, unless the code
   makes a parallel entity clearly cheaper — it does not, so notebooks are projects with `kind: "chat"`.
3. **Notebook chats**: composer with text, attachments, and a one-line model picker. No branch,
   worktree, engine or folder controls anywhere.
4. **New button label** follows mode: "New chat" / "New conversation". (Code mode keeps "New thread".)
5. **Documents**: Word, Excel, PowerPoint, PDF, CSV, Markdown, HTML, charts, diagrams, ZIP archives.
   Photos, artwork, audio, video are out of scope.
6. **Builders**, never model-emitted binaries; maintained open-source writers.
7. **Templates**: one-page brief, report, simple deck, budget sheet.
8. **Right panel**: tabs, filename header, Download, Open in native app, Open folder, Close;
   drag-resizable, width remembered; auto-open on first file; closed stays closed for the chat;
   new different file reopens; rebuild does not; switching chats shows that chat's file or closes;
   overlays on narrow windows; `Created …` line opens the file.
9. **Memory**: two layers — personal (everywhere) and work (inside one project or notebook);
   0–5 atomic facts per settled conversation; deduplicate; decay stale personal facts; delete is
   effective from the next message; one master switch; per-item delete; forget everything.
10. **Memory settings UI**: exactly one new Settings page named "Memory" with master switch,
    "About you" and "In projects and notebooks" (counts expand), each line
    `learned in <source> · <date>` + Remove, plus "Forget everything" with one confirm.
    Nothing else in Settings changes.
11. **First-use note**: one dismissible line under the answer, `Remembered: <fact>. Undo`, auto-dismiss.
12. **Desktop**: tray (New chat, New conversation, recent, Quit); close-to-tray on Windows/Linux;
    macOS unchanged; opt-in start at login; real OS notifications for finished / approval needed /
    failed with routing; capture reuses the existing shortcut and offers Explain / Summarize /
    Fix this, producing a chat with the image attached.
13. **Sharing**: one Share button in the chat header; read-only link; revocable; reuses the guest
    sharing mechanism; recipients see the conversation and nothing else.
14. **Memory never stores** passwords, keys, tokens, credentials or file contents.
15. **No new global keyboard shortcuts.**

## Choices made without asking

### Architecture

- **Notebook = project with `kind: "chat"`.** Reuse is cheaper than a parallel entity because the
  project record already carries title, folder, pin/archive, model defaults and thread ownership; a
  parallel notebook entity would duplicate every projection, RPC and menu. `kind` defaults to `"code"`
  so existing rows and clients are unchanged.
- **Notebook chat = thread in that project, env mode `local`, no branch/worktree.** This is the only
  way to reuse message rendering, attachments, model picking, guest sharing and notifications without
  forking the conversation stack.
- **Notebook folder = project workspace root** at `<Documents>/Deck Code/<notebook name>`. Because the
  folder is the workspace root, files created by a tool are already in the right place and follow the
  existing attachment/file APIs.
- **Document creation is a server tool (`create_document`)** that runs a builder and writes the file.
  The model never sees or emits binary data. Builders are pure functions over a document spec so they
  are unit-testable without a model.
- **Documents are registered in `chat_documents`** so the panel can associate files with a chat and
  distinguish rebuild from new file. The thread line is derived from the registration event, not from
  file-system scanning.
- **Memory is a new two-layer engine** (`memory_facts`), not an extension of `project_memories`. The
  existing table keeps its behavior (episodic per-project summaries); personal facts must not be
  project-owned, and work facts need a scope column the old table does not have. Recall is layered:
  personal facts + the current container's work facts, injected as one compact block.
- **Sharing reuses guest shares.** A notebook chat is a thread, so `GuestShareCreateRpc` already
  produces exactly the isolated read-only view; the Chat side only adds the button, copy, revoke and
  re-share states.
- **The panel is a chat-side panel**, not a second copy of the preview panel. It shares width
  persistence and resize behavior but has its own document tabs; forcing documents into the preview
  panel's session model would drag in browser-session concerns.

### Defaults

- Persisted mode key: `localStorage["deckcode.chatSide.mode"]`. Missing value → `"chat"`.
- Panel width default 420px, clamp 320–720px, persisted at `deckcode.chatSide.panelWidth`.
- Narrow-window cutoff for overlay: content width < 900px.
- Notebook name limit 128 chars; folder sanitizer limit 80 chars; collision suffix ` (n)`.
- New notebook default model = app default model; user can override per chat.
- Memory master switch default ON; first-use note appears at most once per client.
- Tray "Recent" shows 5 items, most recent first, across Chat and Code.
- Start-at-login default OFF.
- A notebook's folder is created at notebook creation; if creation fails, the notebook is not created.
- Deleting a notebook never deletes files; the confirmation says so.
- Copy for the Share dialog: "Anyone with the link can read this conversation."

### Rollout

- Feature flag `chat_side` (env `DECKCODE_FEATURE_FLAGS=chat_side=false` disables the surface)
  defaults ON because this release ships the Chat side. With the flag off, the app is identical to
  the Code-only build: no switch, no chat routes, no tray changes.
- The flag gates the switch, the chat routes and the chat-side entry points only; data written
  earlier stays readable when the flag is turned back on.

### Explicitly deferred (recorded, not silently dropped)

- Mobile Chat side: out of scope for this release; the mobile app keeps the Code side.
- Team/org sharing and permissions: out of scope; sharing stays at the guest-share level.
- Rich in-thread document cards/previews: forbidden by the brief, not deferred.
