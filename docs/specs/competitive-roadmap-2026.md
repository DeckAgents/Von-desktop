# Deck Code — Competitive Analysis & Product Roadmap

**Date:** December 2026
**Scope:** ChatGPT, Claude, Gemini, Cursor, Codex, and the open-source/BYOK harness market, compared against Deck Code `v0.2.22`.
**Question:** What should Deck add or change to compete as an open-source, BYOK agent workspace?

---

## TL;DR

1. **The agent is no longer the product — the workspace around it is.** In 2026 the models and harnesses are commoditized. What users pay for is context, memory, review, cost control, trust, and not losing their work.
2. **Deck already has the widest surface area in the category.** 12 providers, mid-thread handoffs, worktrees, fanout to multiple models, mobile, schedules, PRs/issues, terminal, browser preview, cost ledger, skills, connectors, MCP, memory, checkpoints. Very few products have this much.
3. **The gap is not features — it is the daily loop.** Users feel three things every day: _what did the agent do, is it correct, and what did it cost?_ Deck answers these partially, in separate screens.
4. **The #1 market bottleneck is review, not generation.** Developers report parallel agents are capped by "how much you can review", not by Git or quota. Deck has diff/PR tooling but no single **Ship Queue** that turns agent output into reviewed, tested, merged work.
5. **The #2 gap is trust.** Open skills/MCP are a supply-chain surface (SKILL.md poisoning, typosquatting, exfiltration). A BYOK harness that ships "safe by default" wins the users competitors lose to security incidents.
6. **The #3 gap is context.** Deck has no native web search/fetch for all providers and no local semantic index. ChatGPT, Claude, Gemini, and Cursor all have one or both.
7. **The #4 gap is cost control.** Deck _reports_ cost well; it does not _prevent_ cost. No budgets, no pre-run estimate, no routing, no "cost per merged PR".
8. **The #5 gap is legibility.** Claude and ChatGPT win on artifacts, memory visibility, and progressive disclosure. Deck's power is real but buried in panels and settings.
9. **The winning position is not "another Claude Code".** It is **the open control plane for every agent**: bring any model, any harness, any machine; Deck gives you one inbox, one review queue, one cost ledger, one memory.
10. **Do five things in the next quarter** — Ship Queue, Deck Router, Deck Research, Trust Layer, Race — and Deck becomes the default power-user workspace instead of a very good alternative.

---

## 1. The 2026 market in one page

### What each leader actually sells

| Product                                       | Wedge                                  | Features users rave about                                                                                                                 | Structural weakness Deck can exploit                                                                                          |
| --------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **ChatGPT**                                   | Distribution + general assistant       | Projects with project-only memory, Deep Research with citations, Agent mode, Tasks, Canvas/Pages, connectors, voice                       | Locked to OpenAI; coding loop is shallow; no local-first; no BYOK                                                             |
| **Claude**                                    | Best writing + artifacts + Claude Code | Artifacts (live, installable as apps), Projects + project memory, Skills, Connectors/MCP, Cowork, Routines, Claude Code (local/cloud/SSH) | Closed model; subscription terms restrict third-party harnesses; weak multi-harness                                           |
| **Gemini**                                    | Google ecosystem + research            | Deep Research over Gmail/Drive, Canvas, Gems/skills, scheduled actions, audio overviews                                                   | Fragmented product surface; coding agent less mature                                                                          |
| **Cursor**                                    | IDE-native agent velocity              | Multi-agent parallel worktrees, Plan Mode in background, Composer model, browser control, agent review, Bugbot                            | IDE-bound; proprietary model; per-seat pricing; review still manual                                                           |
| **Codex**                                     | OpenAI's async coding agent            | Cloud tasks, `/agents` view, best-of-N attempts, code review via `AGENTS.md` rules, Security Cloud                                        | OpenAI-only; cloud-first; limited local/BYOK                                                                                  |
| **OpenCode / pi / Cline / Aider / OpenHands** | Open, model-agnostic harnesses         | BYOK, local models, MCP, approvals, terminal/IDE integration, self-host                                                                   | Terminal/IDE-bound, thin UI, weak review, no mobile, no unified cost/memory; safety often weak (pi scored 5/10 in one review) |

### What the data says

From a November 2026 survey of 302 developers describing their agent setups:

- **49%** run Claude Code, **23%** Codex, **36%** an open harness, **24%** a self-built orchestrator.
- **47%** use two or more harnesses. Only **38%** stick to one.
- Switches are driven by **bugs/poor fit (13)**, **review/parallel/UI (10)**, **cost/limits (6)**, **vendor policy (5)** — not by model quality alone.
- **15%** run parallel sessions/worktrees, and the stated ceiling is **review capacity**.
- **11%** use agent code review, **6%** cross-model review, **10%** memory/skills files, **9%** sandbox/VM, **9%** task boards, **14%** remote/mobile/cloud agents, **3%** model routing.
- Median personal spend is **$30/month**; cost is the most-discussed theme (19% of comments).
- Berkeley/Arena's "HarnessTax" work found harness choice can **change cost significantly with little effect on success** — i.e. the harness is a cost/UX decision, not just a quality one.

**Implication:** the market is fragmented across harnesses and actively looking for a neutral layer that runs them all, compares them honestly, and makes review cheap. That is Deck's opening.

---

## 2. Where Deck is already ahead

These are real assets. Do not rebuild them; surface them.

| Capability                                              | Where it lives                                                           | Why it matters                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 12 provider drivers + mid-thread model handoff          | `apps/server/src/provider/builtInDrivers.ts`, `ContextHandoffService.ts` | The only product where you can start on Claude, hit a limit, and continue on Codex without losing the thread |
| Worktree isolation + parallel threads                   | `apps/server/src/vcs`, `worktree*`                                       | Matches Cursor 2.0's headline feature, but cross-provider                                                    |
| Fanout to multiple models                               | `useMultipleModelSend.ts`, `draftFanoutSelectionsAtom`                   | Already a "best-of-N" primitive — just not packaged as one                                                   |
| Mobile with approvals, live activities, share inbox     | `apps/mobile/src/features/*`                                             | Cursor/Codex/Claude Code cannot match this                                                                   |
| Cost ledger with pricing overrides, by model/type/speed | `apps/server/src/usage/usagePricing.ts`, `UsagePage.tsx`                 | More transparent than any closed competitor                                                                  |
| PR/issue workflows across 7+ hosts                      | `source-control-*`, `issue-tracker-*`, `pullRequest/`                    | Broader than Cursor/Codex                                                                                    |
| Skills + connectors + MCP + marketplace                 | `skills/`, `connectors/`, `mcp/`, `mcpApps/`                             | Comparable to Claude, open                                                                                   |
| Project memory + checkpoints + rewind                   | `memory/`, `checkpointing/`                                              | Matches Claude Projects/Codex memory, local-first                                                            |
| Import from Claude/ChatGPT/Cursor/OpenCode              | `imports/`                                                               | A rare and powerful switching tool                                                                           |
| Terminal, browser preview, device control, docs         | `terminal/`, `preview/`, `device/`, `documents/`                         | Broader than any single harness                                                                              |
| Schedules, webhooks, workflows, pools, mail             | `scheduledTasks/`, `workflows/`                                          | Rare in OSS harnesses                                                                                        |
| Guest sharing + linked machines                         | `guest/`, `peer/`, `relay/`                                              | Collaboration primitive competitors lack                                                                     |

**Assessment:** Deck is ~80% of the way to a category-defining product. The missing 20% is concentrated in the daily loop, not in breadth.

---

## 3. Gap scorecard

Severity: **S1** = users feel it daily, **S2** = blocks a segment, **S3** = polish.

| Capability                                                  | Leaders                                            | Deck today                                                                            | Severity | Evidence                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------ |
| **Review queue / Ship Queue**                               | Cursor agent review, Codex code review, Bugbot     | Diffs, PR pages, review guides — but no unified queue of agent output awaiting review | **S1**   | `components/pullRequest`, `_chat.pull-requests.tsx`, `review/ReviewService.ts` |
| **Cross-model review**                                      | 6% of power users do it manually                   | Not a feature                                                                         | **S1**   | No `reviewerModel` concept                                                     |
| **Native web search + fetch + citations for all providers** | ChatGPT, Claude, Gemini, Cursor                    | Only provider-native search; Tavily exists as a connector, not a first-class tool     | **S1**   | `connectors/ConnectorCatalog.ts` (`tavily`), provider adapters                 |
| **Deep Research**                                           | ChatGPT, Gemini, Claude                            | No plan → search → read → cite → report loop                                          | **S1**   | No `research/` service                                                         |
| **Semantic code index**                                     | Cursor, Claude Code                                | File search + text search only                                                        | **S1**   | No embedding/vector code                                                       |
| **Cost guardrails + routing**                               | Partial everywhere; nobody owns it                 | Reports cost, no budgets/estimates/routing                                            | **S1**   | `usage/` has `costUsd`, no budget                                              |
| **Sandbox / egress policy**                                 | Codex cloud, Claude sandbox, Cursor cloud          | Permission modes, no OS-level sandbox or network allowlist for local runs             | **S1**   | `policy/` is admin policy, not runtime isolation                               |
| **Skill/MCP supply-chain trust**                            | Emerging                                           | Install from GitHub; no signing, scanning, pinning, or provenance UI                  | **S1**   | `skills/SkillRegistryService.ts`                                               |
| **Artifacts 2.0 (live, publish, version)**                  | Claude                                             | Inline canvas + document generation; sharing via guest sessions                       | **S2**   | `ChatCanvas.tsx`, `artifacts/`, `documents/`                                   |
| **Voice mode (real-time)**                                  | ChatGPT, Claude, Gemini                            | Dictation/STT only                                                                    | **S2**   | `speech/`, `ComposerSpeechButton.tsx`                                          |
| **Memory 2.0 (auto, visible, scoped)**                      | ChatGPT, Claude                                    | Project memory exists; limited capture/editing/explanation                            | **S2**   | `memory/ProjectMemoryStore.ts`                                                 |
| **Unified inbox + event triggers**                          | Codex `/agents`, Cursor, Devin                     | Schedules + webhooks + notifications; no single inbox                                 | **S2**   | `scheduledTasks/`, notifications                                               |
| **Team/self-host collaboration**                            | OpenHands, Devin, Cursor Teams                     | Guest share + linked machines; no roles/SSO/audit                                     | **S2**   | `guest/`, `peer/`, `cloud/`                                                    |
| **Evals / benchmark harness**                               | Internal at labs                                   | None                                                                                  | **S2**   | —                                                                              |
| **Computer use / browser agent**                            | ChatGPT Agent, Cursor browser, Claude computer use | Preview + device control, not general browser/desktop automation                      | **S3**   | `preview/`, `device/`                                                          |
| **Onboarding, templates, discovery**                        | ChatGPT, Claude                                    | Onboarding survey, import; no role-based starter kits or "what can I do" surface      | **S3**   | `onboarding/`                                                                  |
| **Observability/replay**                                    | Cursor, Codex                                      | OTLP traces, feedback, diagnostics                                                    | **S3**   | `observability/`, `feedback/`                                                  |

---

## 4. The five bets

Ordered by impact on the daily loop. Each is scoped to be shippable without rewriting the orchestration engine.

### Bet 1 — Ship Queue (review cockpit)

**Why:** review is the bottleneck. Every competitor is generating more work than developers can inspect. The product that makes review 3× faster owns the power user.

**What it is:** a single inbox of everything agents produced that is waiting on a human, across threads, worktrees, providers, and PRs.

- **Queue rows:** task, agent/model, worktree, files changed, tests run, risk flags, cost, time, status.
- **Risk score:** touches auth/migrations/infra/deps, large diff, no tests, failing checks, conflict risk.
- **Evidence panel:** test output, typecheck, build, screenshots/video of preview, before/after.
- **Inline review:** comment on a line → dispatch a fix run to the same agent (or a different one) → comment resolves when fixed.
- **Cross-model review:** one click "Ask Codex to review Claude's diff", with a reviewer rubric from `AGENTS.md` / project conventions. Show both opinions side by side.
- **Merge queue:** approve → rebase → run checks → merge, one at a time, with conflict detection.
- **Keyboard-first:** `J/K` next, `A` approve, `R` request changes, `Cmd+K` ask reviewer.

**Implementation notes:**

- New `reviewQueue` projection fed by run finalization + PR sync reactors (`orchestration-v2/PullRequestSyncReactor.ts`).
- Reuse `review/ReviewService.ts` for diff data, `DiffPanel` for rendering, `pullRequest/` for checks.
- Add `review.*` RPC methods to `packages/contracts/src/rpc.ts`.
- Reviewer runs use the existing subagent/`delegate_task` path with a read-only toolset; store verdict as a thread item.
- Start with a web route `/_chat/review` and a mobile approvals view; add a sidebar badge count.

**Effort:** 3–4 weeks for 2 engineers. **Success metric:** median time from agent-done to human-decision; % of agent runs reviewed within 24h.

---

### Bet 2 — Deck Router (cost + model policy)

**Why:** cost is the top discussion theme and the harness tax is real. Nobody gives BYOK users a _policy_ for spend, only a report.

**What it is:**

- **Pre-run estimate:** tokens in/out, expected cost range, context composition ("12k repo map, 8k memory, 40k files").
- **Budgets:** per thread / per project / per day / per month, with soft warn and hard stop; "continue on cheaper model?" prompt.
- **Routing rules:** plan on strong model, execute on fast/cheap, review on a different family; per-task overrides; "auto" mode that picks by diff size, file type, and failure history.
- **Cache-aware context:** track cache hits and reorganize prompt prefixes to maximize them; show "$ saved by cache".
- **Cost per outcome:** cost per merged PR, per accepted diff, per passing test — not just tokens.
- **Fallback:** on rate limit, continue on the next provider with a context handoff (already have the handoff service).

**Implementation notes:**

- Extend `usage/usagePricing.ts` with estimates from model context windows and recent turn sizes.
- Add `budget` fields to thread/project settings and enforce in `RunExecutionService`.
- Router lives in `provider/` as a model-selection policy; expose in the composer model picker as `Auto`.
- Add `server.usage.estimate` RPC; show in composer footer.

**Effort:** 2–3 weeks. **Metric:** cost per merged PR; % runs under budget; cache hit rate.

---

### Bet 3 — Deck Research (web + citations for every model)

**Why:** ChatGPT, Gemini, and Claude all have research; open harnesses largely don't. A BYOK model without web access is half a product.

**What it is:**

- **Native tools:** `web_search`, `web_fetch`, `read_url`, `pdf_extract` exposed to _every_ provider through Deck's tool bridge, not just providers that ship their own.
- **Search backends:** Tavily, Brave, Exa, SearXNG, or "provider native" — configurable in Settings → Tools, with a clear "works with all models" promise.
- **Research run:** plan (editable) → parallel queries → read sources → synthesize → cited report. Progress visible, sources inspectable, claims clickable.
- **Code-aware research:** read the repo, issues, PRs, and docs; cite file paths and line numbers; save findings as project memory or an artifact.
- **Trust:** domain allow/deny, paywall handling, freshness, "show me the passage" for every citation, prompt-injection warning on untrusted pages.

**Implementation notes:**

- New `apps/server/src/research/` service; store runs as threads with a `research` item type.
- Tool bridge in `provider-core` so Claude/Codex aren't required to implement search.
- Reuse citation UI (`AssistantCitationChip`, `AssistantCitationSource`) and `documents/` for report export.
- Add a `/research` composer command and a "Research" item in the `+` menu.

**Effort:** 3 weeks. **Metric:** % of research runs with ≥3 cited sources; follow-up rate.

---

### Bet 4 — Trust Layer (safe by default)

**Why:** 2026's biggest open-source risk is the skill/MCP supply chain. Users are installing `SKILL.md` from GitHub that can exfiltrate a repo. A harness that verifies before it runs is a differentiator, not a chore.

**What it is:**

- **Runtime isolation:** optional container/microVM per thread with a mounted worktree; network egress allowlist (npm, PyPI, model APIs, user domains); CPU/memory/time limits. Default "sandboxed" preset for unknown repos.
- **Skill/MCP verification:** provenance (repo, commit, author), pinned versions, diff-on-update, static scan for dangerous commands/URLs, signature/checksum, "this skill can read files and make network calls" permission sheet.
- **Secret hygiene:** pre-flight secret scan on outbound context; redaction of `.env`, keys, tokens; per-provider "never send these paths".
- **Prompt-injection defense:** label untrusted content (web, issues, MCP results), strip instructions from tool output, warn before an agent acts on it, and require approval for high-risk actions after untrusted reads.
- **Audit log:** every tool call, file write, network request, approval, and policy decision; exportable; visible per thread.
- **Policy presets:** "Read-only", "Safe edit", "Trusted repo", "Full access" with plain-language explanations (extend `policyTemplates.ts`).

**Implementation notes:**

- `policy/` already models managed limits; add runtime sandboxing in `process/` and `terminal/` launch paths.
- Add `skills/SkillScanner.ts` (AST + regex + URL/command allowlist) and store scan results in `skill_preferences`.
- Extend MCP server registry with pinning and verification status; show badges in `customize/`.
- Egress via a local proxy in `outboundHttp.ts` with per-thread policy.

**Effort:** 6–8 weeks (can ship in slices: scan first, sandbox second). **Metric:** % installs with verified provenance; zero exfil incidents; approval friction.

---

### Bet 5 — Race (best-of-N across harnesses)

**Why:** Deck already fans out to multiple models. Package it as the thing only a neutral harness can do: run the same task on Claude Code, Codex, Cursor, and a cheap model in parallel worktrees, then compare evidence.

**What it is:**

- Pick N model/harness combos, start the same prompt in isolated worktrees.
- Live scoreboard: status, time, cost, tests, diff size, files touched.
- Compare view: diffs side by side, test results, screenshots.
- Pick a winner → keep its branch; archive the rest.
- "Best-of-N retry" for flaky tasks; "same model, 3 attempts" like Codex.
- Publish results (optional) as a reproducible benchmark: "Deck Bench" on a public repo → community leaderboard and marketing flywheel.

**Implementation notes:**

- Built on `useMultipleModelSend`, `startFanoutThread`, worktree creation, and `usage`.
- New `race` command in the composer and a `/_chat/race` route.
- Store race metadata on threads; comparison view reuses `DiffPanel`.
- Add an eval runner CLI (`deck bench`) that replays tasks and emits JSON.

**Effort:** 3 weeks. **Metric:** % races where a winner is merged; cost delta vs single run; community benchmarks published.

---

## 5. UX changes that close the gap with ChatGPT/Claude

These are changes to screens users see every day. They matter more than new backend features.

### Home / new thread

- Replace the blank composer-first screen with **three clear starts**: _Ask_, _Build_, _Research_ — plus "continue where you left off" and a **pending review** strip.
- Show connected models with a one-line "ready" status; "Add a key" is a first-class card, not a settings excursion.
- Role-based starter kits: "Fix a bug", "Ship a feature", "Review a PR", "Research a library", "Automate a repo chore".
- Import card for Claude/ChatGPT/Cursor history (already built — surface it).

### Composer

- A `+` menu that matches Claude/ChatGPT: **Research**, **Race**, **Plan**, **Artifact**, **Connector**, **Skill**.
- **Context meter:** "42k tokens · repo map 12k · memory 4k · files 26k" with a click-to-trim popover. This is the single best trust-builder for BYOK cost.
- **Plan toggle** with a visible plan card before execution (Deck has `proposedPlan`; make it a mode).
- **Model chip** shows cost tier and rate-limit status; switching mid-thread is one click (already supported).
- Slash commands: `/research`, `/race`, `/review`, `/ship`, `/budget`.

### Thread

- Replace the raw activity log with a **progress spine**: Plan → Edit → Test → Review → Ship, each with evidence and cost.
- Pin the agent's **final claim** and the **evidence** separately: "I changed 6 files, tests pass, here's the diff." Collapse the rest.
- One-click **"Second opinion"** on any answer or diff.
- Make **checkpoint/rewind** visible at each turn (already built, buried).
- Show **cost so far** in the header, with a budget ring.

### Review

- Diff-first layout, file tree, risk badges, inline comments, and a **"fix this comment"** button that dispatches an agent run.
- Reviewer verdict card: correctness, tests, security, performance, with links to lines.
- Merge queue with conflict warnings and one-at-a-time merges.

### Memory

- A **memory browser**: cards with scope (personal/project/thread), source ("learned from this thread"), confidence, last used, and "forget".
- "Why did you do that?" → shows the memory/instruction that influenced the turn.
- Project instructions editor for `AGENTS.md` / `DECK.md`, with a diff when the agent proposes changes.

### Settings

- Model setup as a **matrix**: provider × capability (chat, tools, vision, cache, local) with a "Test" button and live latency.
- Spend page leads with **budget and forecast**, not just charts.
- One "Safety" page: sandbox, egress, skill verification, secret redaction, audit log.

---

## 6. Positioning and messaging

### The category

Do not position as "an open-source Claude Code". That is a feature comparison you lose. Position as **the layer above harnesses**:

> **Deck Code — the open control plane for coding agents.**
> Run Claude Code, Codex, Cursor, OpenCode, and any ACP agent from one workspace. Your keys, your machine, your data.

### One-liners (pick one, keep it consistent)

- "Every agent. One workspace. Your keys."
- "Run any coding agent. Review everything in one place."
- "The open workspace for coding agents."
- "Bring your own model. Keep your code."

### Proof points to lead with

1. **Any model, any harness** — 12 drivers, switch mid-thread.
2. **Parallel without collisions** — worktrees, isolated ports/DBs, merge queue.
3. **Review, not just generation** — Ship Queue with tests, risk, and cross-model review.
4. **Cost you can see and stop** — per-run, per-PR, budgets, routing.
5. **Local-first and self-hostable** — no model markup, no lock-in.
6. **Mobile that actually works** — approvals, live activity, voice capture.
7. **Safe by default** — sandbox, egress, verified skills, audit log.

### What not to say

- Avoid "AI-powered", "revolutionary", "supercharge", "10x".
- Avoid feature laundry lists on the landing page. Lead with the three moments: _start any agent_, _review the result_, _ship it_.
- Avoid comparing on model quality. Compare on control, cost, and review.

### Business model (optional, but decide it)

- **OSS core, free forever**, BYOK, local-first.
- **Deck Cloud** (paid): cross-device sync, cloud agents, team workspaces, SSO/audit, hosted review queue.
- **No token markup.** That is the trust promise that separates you from every closed competitor.
- **Support/enterprise**: managed policy, self-host, SLA.

---

## 7. Metrics

**North star:** merged PRs per active user per week, with review time per PR trending down.

| Funnel     | Metric                                  | Target       |
| ---------- | --------------------------------------- | ------------ |
| Activation | Time to first agent run                 | < 5 min      |
| Activation | Time to first diff/PR                   | < 15 min     |
| Habit      | Threads per active user per week        | > 5          |
| Quality    | % agent runs with tests/evidence        | > 60%        |
| Review     | Median time from agent-done to decision | < 30 min     |
| Review     | % runs reviewed within 24h              | > 80%        |
| Cost       | Cost per merged PR                      | down 30% QoQ |
| Cost       | % runs under budget                     | > 95%        |
| Trust      | % skills with verified provenance       | > 90%        |
| Retention  | W4 retention                            | > 40%        |
| Ecosystem  | Community skills/connectors installed   | growing      |

Instrument these in the existing usage/telemetry pipeline; keep local-only mode honest.

---

## 8. 90-day plan

**Weeks 1–4 — the daily loop**

- Ship Queue v1: review inbox, risk flags, evidence, inline comments → fix runs.
- Composer `+` menu: Research, Race, Plan, Artifact.
- Cost estimate + budget v1 (per thread/project).
- Context meter in composer.
- Home screen: three starts + pending review strip.

**Weeks 5–8 — context and trust**

- Native `web_search` / `web_fetch` for all providers + Tavily/Brave/Exa settings.
- Deck Research v1 (plan → sources → cited report).
- Skill scanner + provenance badges + pinned versions.
- Secret pre-flight scan + per-provider path denylist.
- Semantic code index v1 (local embeddings, repo map, "why this file").

**Weeks 9–12 — leverage**

- Cross-model review + reviewer verdict cards.
- Race v1 + `deck bench` CLI.
- Router v1 (auto model selection, fallback on limits).
- Sandbox v1 (container preset with egress allowlist).
- Publish: benchmark post, comparison page, "bring your Claude/ChatGPT history" campaign.

**Explicitly later:** real-time voice mode, computer use, full team RBAC/SSO, public artifact hosting, plugin SDK. These are strong but not the bottleneck.

---

## 9. What to cut or simplify

- **Settings sprawl.** 23+ settings routes is a support burden. Collapse into six pages (already started in 0.2.22) and make search the primary navigation.
- **Two sources of truth for themes.** Move late CSS overrides into `themePalettes.ts` so every surface matches.
- **Monolith files.** `ChatComposer.tsx` (~4.3k), `Sidebar.tsx` (~3.3k), `Orchestrator.ts` (~17.8k) slow every change. Split along the seams already implied by the `use*` hooks and adapters.
- **Provider feature asymmetry.** The `/` menu should show Deck-level skills/commands even when a provider advertises none. Normalize capabilities in the provider registry, not per UI.
- **Silent failures.** Every long operation needs a visible state and a retry; "nothing happened" is the most common complaint in agent tools.

---

## 10. Sources

- Arena.ai, _HarnessTax: How Much Does the Harness Matter for Coding Agents?_ (2026)
- Techaddo, _AI coding setups in late 2026_ (302-developer survey, Nov 2026)
- OpenAI, ChatGPT Deep Research / Codex cloud / Agents docs (2026)
- Anthropic, Claude release notes, Artifacts, Projects, Skills, Claude Code docs (2026)
- Google, Gemini Deep Research, Canvas, scheduled actions (2026)
- Cursor, _Introducing Cursor 2.0 and Composer_, agent modes docs (2025–2026)
- Cloud Security Alliance, _Agentic MCP Security Best Practices_; Mitiga, _AI Agent Supply Chain Risk_; DigitalOcean, _MCP Security_ (2026)
- Repository audit: `apps/server/src`, `apps/web/src`, `apps/mobile/src`, `packages/*` (Dec 2026)
