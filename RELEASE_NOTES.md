## What's New in v1.0.5

### Redesigned Memory Layer

- **Replaced the legacy memory system:** Removed the old multi-table chat/project memory extractors, suggestion queues, profile editors, and 16 legacy RPCs, replacing them with a single clean local `memories` table (`132_DropLegacyMemory` + `133_Memory`).
- **Simple, durable notebook:** Stores each memory as a crisp **Title** and one short **Memory** sentence. Automatically updates matching titles in place to avoid duplicates, blocks passwords/API keys/secrets, keeps project notes strictly isolated, and auto-expires unused unpinned auto-saved notes after 60 days while keeping pinned and user-written notes permanently.
- **Live recall on every turn:** Feeds the top 12 most relevant notes (pinned first, then keyword match, then newest) into every message when Memory is enabled, plus three streamlined agent tools (`memory_search`, `memory_save`, `memory_delete`) and five focused RPCs (`memory.list`, `memory.save`, `memory.delete`, `memory.clear`, `memory.setEnabled`).

### Dedicated Memory Settings Page

- **Standalone sidebar page:** Added **Memory** as its own top-level Settings section (`/settings/memory`) right under **Chat**, with sidebar icon and Settings search support.
- **Clean two-column table:** Displays an **On/Off** switch, **Add**, **Forget all** (with confirmation), and a crisp **Title | Memory** table with hover actions to pin, edit, or delete notes.
- **Animated empty state:** Features a bare brain icon, soft top glow, and a looping motion graphic showing a cursor filling out a Title and Memory row with a Save button that turns blue while writing and checks off once saved. Respects reduced-motion preferences.
