# Repository Folder Structure

This document defines the canonical layout of the repository. Every package keeps its original `@deckcode/*` package name while sitting inside a clear domain folder.

```text
.
├── apps/
│   ├── desktop/              # Electron desktop app (@deckcode/desktop)
│   ├── marketing/            # Astro marketing site (@deckcode/marketing)
│   ├── mobile/               # React Native / Expo mobile client
│   ├── server/               # Node.js server & orchestration runtime (deck)
│   │   └── src/
│   │       ├── http/         # HTTP/CORS/SSE/socket helpers
│   │       ├── runtime/      # Process lifecycle, launcher, ownership, logging
│   │       ├── storage/      # Attachments, cleanup, zip, worktrees dir, secrets
│   │       └── <domain>/     # Feature modules (auth, git, mcp, persistence, provider, ...)
│   └── web/                  # React web client (@deckcode/web)
│       └── src/
│           ├── composer/     # Composer editor, drafts, markdown source, mentions
│           ├── models/       # Model ordering, selection, provider helpers
│           ├── stores/       # App-level Zustand/external stores
│           ├── theme/        # Theme tokens, palettes, fonts, branding, animations
│           ├── utils/        # Pure cross-feature helpers
│           ├── components/
│           │   ├── chat/     # Organized into composer, timeline, messages, model-picker, work-log, ...
│           │   ├── settings/ # Organized into providers, appearance, account, integrations, ...
│           │   └── <group>/  # Common UI primitives and feature component groups
│           └── <feature>/    # Feature modules (browser, chat-side, cloud, hooks, routes, ...)
├── packages/
│   ├── core/                 # client-runtime, contracts, shared
│   ├── providers/            # acp, acp-registry, core, cursor, fx, grok, kiro, muse, openai-compatible, opencode, pi
│   ├── source-control/       # azure-devops, bitbucket, core, cursor-origin, definitions, forgejo, gitcafe, github, gitlab, tanstack-source
│   ├── secrets/              # core, definitions, onepassword
│   ├── issue-trackers/       # jira, linear
│   ├── protocols/            # effect-acp, effect-codex-app-server
│   └── infra/                # ssh, tailscale
├── docs/
│   ├── architecture/         # Design, overview, and folder structure
│   ├── specs/                # Feature specifications and roadmaps
│   └── history/              # Build logs, decisions, and state snapshots
├── native/
│   └── resource-monitor/     # Rust system resource monitor
├── scripts/                  # Dev, build, lint, and release scripts
├── supabase/                 # Supabase configuration, migrations, edge functions
└── assets/                   # Icons and brand assets
```
