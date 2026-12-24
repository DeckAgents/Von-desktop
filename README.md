<div align="center">
  <img src="assets/prod/deck-black-web-icon-192x192.png" alt="Deck Code — Open-Source AI Coding Workspace Logo" width="96" height="96" />
  <h1>Deck Code — Local-First AI Coding Workspace &amp; Multi-Agent Orchestrator</h1>
  <p>
    <strong>Run Claude Code, Codex, Cursor, OpenCode, and ACP coding agents from one unified Desktop, Web, and Mobile app.</strong>
  </p>
  <p>
    <a href="https://github.com/ianimatethings12-stack/deck-code/releases/latest"><img src="https://img.shields.io/github/v/release/ianimatethings12-stack/deck-code?label=Release&color=blue" alt="Latest Release" /></a>
    <a href="https://github.com/ianimatethings12-stack/deck-code/stargazers"><img src="https://img.shields.io/github/stars/ianimatethings12-stack/deck-code?style=flat" alt="GitHub Stars" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
    <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome" /></a>
    <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-Monorepo-3178C6.svg" alt="TypeScript Monorepo" /></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-26.13.1-339933.svg" alt="Node.js 26.13.1" /></a>
    <a href="https://pnpm.io/"><img src="https://img.shields.io/badge/pnpm-12.14.0-F69220.svg" alt="pnpm 12.14.0" /></a>
  </p>
</div>

---

## Table of Contents

- [Overview](#overview)
- [Supported AI Providers & Agents](#supported-ai-providers--agents)
- [Key Features](#key-features)
- [Repository Structure](#repository-structure)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Common Scripts](#common-scripts)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## Overview

**Deck Code** (`@deckcode/monorepo`) is an open-source, local-first AI coding workspace and multi-agent orchestration platform built with TypeScript, Effect, Electron, and React. It gives developers a single interface across **Desktop**, **Web**, and **Mobile** to orchestrate coding agents, manage isolated **Git worktrees**, review diffs and pull requests, connect issue trackers, and switch seamlessly between **Chat** and **Code** workflows.

## Supported AI Providers & Agents

Deck Code uses modular provider packages so you can run, compare, and switch between coding agents and models without lock-in:

| Provider / Protocol        | Package                                                                 | Capabilities                                 |
| -------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| **ACP & ACP Registry**     | `packages/provider-acp`, `packages/provider-acp-registry`               | Agent Client Protocol harnesses & discovery  |
| **Claude Code**            | `@anthropic-ai/claude-agent-sdk`                                        | Anthropic Claude agent orchestration         |
| **Codex**                  | `packages/effect-codex-app-server`                                      | OpenAI Codex app-server integration          |
| **Cursor**                 | `packages/provider-cursor`                                              | Cursor Agent SDK integration                 |
| **OpenCode**               | `packages/provider-opencode`                                            | OpenCode SDK & local/remote agent sessions   |
| **Grok**                   | `packages/provider-grok`                                                | Grok coding & chat provider                  |
| **Kiro / Muse / Pi / Fx**  | `packages/provider-kiro`, `provider-muse`, `provider-pi`, `provider-fx` | Specialized & multi-harness agent providers  |
| **OpenAI-Compatible APIs** | `packages/provider-openai-compatible`                                   | Custom, self-hosted, and local LLM endpoints |

## Key Features

- **Chat & Code Workspace Modes** — Switch cleanly in the sidebar between **Chat** mode (notebooks, inline document previews, schedules, artifacts) and **Code** mode (multi-repo Git worktrees, side-by-side diff viewer, integrated terminal, PR & issue workflows).
- **Isolated Git Worktree Orchestration** — Spin up parallel agent tasks in dedicated Git worktrees so concurrent edits never collide.
- **Cross-Platform Clients** — Native Electron desktop app (`apps/desktop`), React web client (`apps/web`), mobile client (`apps/mobile`), and Node.js backend server (`apps/server`).
- **Source Control Integrations** — Built-in support for GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo, GitCafe, and TanStack Source.
- **Issue Trackers & Secret Management** — Connect Linear and Jira issue trackers (`packages/issue-trackers/*`) alongside 1Password and modular secret providers (`packages/secrets/*`).
- **Conversation Imports & Artifact Indexing** — Scan and import sessions from Claude, Claude Cowork, ChatGPT, Antigravity, OpenCode, Kilo Code, and Grok Build, with automatic indexing for documents, spreadsheets, slides, and PDFs.
- **Remote Environments** — Connect to remote machines and headless dev servers over SSH (`packages/infra/ssh`) and Tailscale (`packages/infra/tailscale`).
- **Native System Resource Monitor** — Lightweight Rust-based CPU, memory, and process monitor (`native/resource-monitor`).

## Repository Structure

```text
deck-code/
├── apps/
│   ├── desktop/          # Electron desktop application (@deckcode/desktop)
│   ├── marketing/        # Astro marketing & landing site (@deckcode/marketing)
│   ├── mobile/           # Mobile client application
│   ├── server/           # Backend server & orchestration runtime (deck)
│   └── web/              # React web frontend application (@deckcode/web)
├── packages/
│   ├── core/             # client-runtime, contracts, shared
│   ├── providers/        # AI provider integrations (acp, core, cursor, opencode, grok, kiro, muse, pi, ...)
│   ├── source-control/   # Git hosting integrations (github, gitlab, bitbucket, azure-devops, forgejo, ...)
│   ├── secrets/          # Secret management integrations (core, definitions, onepassword)
│   ├── issue-trackers/   # Issue tracker integrations (jira, linear)
│   ├── protocols/        # Effect protocol runtimes (effect-acp, effect-codex-app-server)
│   └── infra/            # Remote networking helpers (ssh, tailscale)
├── native/
│   └── resource-monitor/ # Rust native resource monitor
├── docs/
│   ├── architecture/     # Design, overview, and folder structure
│   ├── specs/            # Feature specs and roadmaps
│   └── history/          # Build reports, decisions, and state logs
├── scripts/              # Dev, build, and release automation scripts
├── supabase/             # Supabase configuration, migrations, edge functions
└── assets/               # App icons and brand assets
```

## Prerequisites

- **Node.js**: `26.13.1` (see `engines` in [`package.json`](package.json))
- **pnpm**: `12.14.0` (`corepack enable` or `npm i -g pnpm@12.14.0`)
- **Rust / Cargo** _(optional)_: Required only when building `native/resource-monitor`

## Getting Started

1. **Clone the repository**

   ```bash
   git clone https://github.com/ianimatethings12-stack/deck-code.git
   cd deck-code
   ```

2. **Install dependencies**

   ```bash
   pnpm install
   ```

3. **Configure environment variables _(optional)_**

   Copy `.env.example` to `.env` if you want to configure Deck Connect, Clerk, or relay settings:

   ```bash
   cp .env.example .env
   ```

4. **Start development**

   ```bash
   # Run full dev environment
   pnpm dev

   # Or run individual targets
   pnpm dev:server
   pnpm dev:web
   pnpm dev:desktop
   ```

## Common Scripts

| Command                      | Description                                      |
| ---------------------------- | ------------------------------------------------ |
| `pnpm dev`                   | Start the development runner                     |
| `pnpm dev:desktop`           | Start the Electron desktop app in dev mode       |
| `pnpm dev:server`            | Start the backend server in dev mode             |
| `pnpm dev:web`               | Start the web frontend in dev mode               |
| `pnpm build`                 | Build all applications in `apps/*`               |
| `pnpm build:desktop`         | Build the desktop app and server                 |
| `pnpm typecheck`             | Run TypeScript typechecking across the workspace |
| `pnpm lint`                  | Run workspace linter                             |
| `pnpm fmt`                   | Format code                                      |
| `pnpm fmt:check`             | Check formatting without modifying files         |
| `pnpm test:resource-monitor` | Run Rust tests for the native resource monitor   |

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) and [Code of Conduct](CODE_OF_CONDUCT.md) before opening an issue or pull request.

## Security

If you discover a security vulnerability, please follow the instructions in [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.
