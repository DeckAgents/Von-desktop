import { msg } from "gt-react";
import { m } from "../../i18n/messages";
import {
  getDesktopUpdateReleaseHistoryUrl,
  getDesktopUpdateReleaseUrl,
} from "../system/desktopUpdate.logic";

export interface ReleaseNoteItem {
  readonly title: string;
  readonly description: string;
}

export interface ReleaseNotesEntry {
  readonly version: string;
  readonly dateLabel: string;
  readonly summary: string;
  readonly items: readonly ReleaseNoteItem[];
  readonly changelogUrl: string;
}

export const RELEASE_NOTES_STORAGE_KEY = "deck:release-notes-seen-version:v1";

const DEFAULT_REPOSITORY = "ianimatethings12-stack/deck-code";

export function normalizeReleaseVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

export function readSeenReleaseVersion(
  storage: Pick<Storage, "getItem"> | null = getStorage(),
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RELEASE_NOTES_STORAGE_KEY);
    const normalized = raw ? normalizeReleaseVersion(raw) : "";
    return normalized.length > 0 ? normalized : null;
  } catch {
    return null;
  }
}

export function markReleaseNotesSeen(
  version: string,
  storage: Pick<Storage, "setItem"> | null = getStorage(),
): void {
  const normalized = normalizeReleaseVersion(version);
  if (!normalized || !storage) return;
  try {
    storage.setItem(RELEASE_NOTES_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage quota/access errors.
  }
}

export function shouldShowReleaseNotesForVersion(
  version: string,
  storage: Pick<Storage, "getItem"> | null = getStorage(),
): boolean {
  const normalized = normalizeReleaseVersion(version);
  if (!normalized || normalized === "0.0.0") return false;
  return readSeenReleaseVersion(storage) !== normalized;
}

function getStorage(): Storage | null {
  return typeof window !== "undefined" ? window.localStorage : null;
}

export function resolveReleaseChangelogUrl(version: string): string {
  const normalized = normalizeReleaseVersion(version);
  return getDesktopUpdateReleaseUrl(normalized) ?? getDesktopUpdateReleaseHistoryUrl();
}

function getCuratedReleases(): Record<string, Omit<ReleaseNotesEntry, "changelogUrl">> {
  return {
    "1.0.7": {
      version: "1.0.7",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Introduces the opt-in experimental AI Loop powered by a built-in headless 9Router engine and full OpenCode agent capabilities, with 151+ providers, bare brand logos, grouped reasoning models, and strict state isolation.",
        ),
      ),
      items: [
        {
          title: m(msg("Built-in 9Router engine (opt-in)")),
          description: m(
            msg(
              "Defaults to OFF with zero change to existing providers or chats. Enable the experimental AI Loop to automatically run the bundled headless 9Router engine strictly inside Von's state directory.",
            ),
          ),
        },
        {
          title: m(msg("Full provider catalog & bare logos")),
          description: m(
            msg(
              "Connect 151+ OAuth, device-code, API-key, cookie, local, and custom OpenAI/Anthropic-compatible providers with one connection per provider (no combos or hidden fallback) and clean bare provider logos.",
            ),
          ),
        },
        {
          title: m(msg("Grouped models & reasoning effort routing")),
          description: m(
            msg(
              "Consolidates effort and tiered model variants into single clean entries with an effort selector, formats names across all provider families, and forwards reasoning_effort for non-suffixed reasoning models.",
            ),
          ),
        },
        {
          title: m(msg("Full OpenCode agent loop parity")),
          description: m(
            msg(
              "Adds built-in file, search, shell, todo, question, web, media, skill, MCP (stdio/SSE/HTTP), plugin, and subagent tools with plan mode, AGENTS.md instructions, compaction, and persistent sessions.",
            ),
          ),
        },
      ],
    },
    "1.0.6": {
      version: "1.0.6",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Redesigned the message send flight into a quiet, fluid glide and rebuilt text streaming rendering so replies stay smooth on older CPU-only computers without sacrificing animation quality.",
        ),
      ),
      items: [
        {
          title: m(msg("Smooth send flight animation")),
          description: m(
            msg(
              "Sent messages now softly fade out of the composer and glide smoothly into place using GPU-composited Web Animations API, with StrictMode reliability fixes and full reduced-motion support.",
            ),
          ),
        },
        {
          title: m(msg("Lightweight per-word streaming")),
          description: m(
            msg(
              "Settled words fold back into plain merged text after their 180 ms ink fade so only actively fading words stay mounted as offset-keyed spans, cutting React reconciliation churn dramatically.",
            ),
          ),
        },
        {
          title: m(msg("Zero mask-repaint streaming & shimmer")),
          description: m(
            msg(
              "Replaced full-message alpha masking with a 14 px bottom gradient overlay, switched resize observers to non-flushing DOM updates, and rebuilt the shimmer sweep with compositor-only transforms.",
            ),
          ),
        },
        {
          title: m(msg("Adaptive CPU-friendly pacing")),
          description: m(
            msg(
              "Added incremental markdown block splitting, link-scan fast paths, and automatic frame-time tiering that throttles commits and softens blur on constrained CPUs while preserving smooth animations.",
            ),
          ),
        },
      ],
    },
    "1.0.5": {
      version: "1.0.5",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Redesigned Von's memory layer into a simple, free local notebook with a dedicated Memory settings page, a clean Title & Memory table, live per-turn recall, and an animated empty state.",
        ),
      ),
      items: [
        {
          title: m(msg("Rebuilt memory layer")),
          description: m(
            msg(
              "Replaced the legacy memory stack with a single clean local table that stores crisp Title + Memory notes, deduplicates by title, blocks secrets, keeps project notes isolated, and expires unused unpinned auto-saved notes after 60 days.",
            ),
          ),
        },
        {
          title: m(msg("Live recall & focused tools")),
          description: m(
            msg(
              "Injects up to 12 relevant notes on every message when enabled, backed by five streamlined commands and three simple agent tools (memory_search, memory_save, memory_delete).",
            ),
          ),
        },
        {
          title: m(msg("Dedicated Memory settings")),
          description: m(
            msg(
              "Added Memory as its own Settings page under Chat with an On/Off switch, Add, Forget all, and a clean Title | Memory table with hover pin, edit, and delete controls.",
            ),
          ),
        },
        {
          title: m(msg("Animated empty state")),
          description: m(
            msg(
              "Added a minimal brain icon, soft glow, clean hairline borders, and a smooth looping cursor animation demonstrating adding a memory, with a Save button that turns blue while writing and respects reduced-motion settings.",
            ),
          ),
        },
      ],
    },
    "1.0.4": {
      version: "1.0.4",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Redesigned OpenCode composer and queued prompts, OpenCode Context Usage sidepanel, universal instant revert with smooth animations, collapsed AI working groups by default, and short AI-generated activity titles.",
        ),
      ),
      items: [
        {
          title: m(msg("OpenCode composer & layout")),
          description: m(
            msg(
              "Cleaned up the two-row glass composer with a hairline ring, fixed comfortable width in wide/full modes, voice on the left beside +, model selector on the right beside send/stop, and flush stacked queued prompts.",
            ),
          ),
        },
        {
          title: m(msg("Context usage sidepanel")),
          description: m(
            msg(
              "Moved the context ring to the top bar left of the terminal button and added OpenCode's Context panel with treemap, needle rail, Added/Total/Cache history chart, Session and Setup & rules ledgers, and raw JSON view.",
            ),
          ),
        },
        {
          title: m(msg("Universal instant revert & smooth animations")),
          description: m(
            msg(
              "Revert/Undo now appears on every user message in all chats, restores the prompt immediately in 0ms without touching files, and smoothly animates sent and reverted messages.",
            ),
          ),
        },
        {
          title: m(msg("Collapsed AI work titles")),
          description: m(
            msg(
              "Live and finished AI working groups stay collapsed by default with smooth label transitions and concise 2–4 word AI-generated action titles.",
            ),
          ),
        },
      ],
    },
    "1.0.0": {
      version: "1.0.0",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Von V1 release. Reverted the post-0.2.40 Von CLI routing and provider changes back to the stable v0.2.40 baseline and promoted it to version 1.0.0.",
        ),
      ),
      items: [
        {
          title: m(msg("Restored stable v0.2.40 baseline")),
          description: m(
            msg(
              "Reverted the desktop, server, web, and runtime changes introduced in v0.2.41–v0.2.43 back to the v0.2.40 release state.",
            ),
          ),
        },
        {
          title: m(msg("Version bumped to V1 (1.0.0)")),
          description: m(
            msg("Promoted package manifests and citation metadata to 1.0.0 as the V1 baseline."),
          ),
        },
      ],
    },
    "0.2.40": {
      version: "0.2.40",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Redesigned the password setup, sign-in, and reset screen with proper input polish, confirmation and strength checks, and Forgot password support, and simplified the activity log back to its clean layout while keeping smooth open and close animations.",
        ),
      ),
      items: [
        {
          title: m(msg("Polished password screen & reset flow")),
          description: m(
            msg(
              "Rebuilt the password step inside a clean card with a 3-step progress bar, verified email pill, native eye-toggle inputs, confirm password matching, a 3-segment strength bar, Caps Lock indicator, inline validation, and a Forgot password reset flow.",
            ),
          ),
        },
        {
          title: m(msg("Simplified activity log with smooth animations")),
          description: m(
            msg(
              "Reverted the experimental AI work-group summaries, syntax-colored code viewer, inline diffs, and custom phase labels back to the clean original layout while keeping smooth open and close transitions.",
            ),
          ),
        },
        {
          title: m(msg("Google OAuth client configuration updated")),
          description: m(
            msg(
              "Updated the Supabase Google OAuth configuration to use the new Web application client ID for desktop sign-in.",
            ),
          ),
        },
      ],
    },
    "0.2.39": {
      version: "0.2.39",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Real 6-digit email verification code login with a password step, full Supabase login and onboarding form storage, automatic cloud Word database exports, a sidebar Log out button, and smooth minimal auth UI animations.",
        ),
      ),
      items: [
        {
          title: m(msg("Email code + password sign-in flow")),
          description: m(
            msg(
              "Streamlined authentication into a clean Email → 6-digit verification code → Password flow powered by Brevo HTTPS delivery and Supabase Auth, with minimal animated screens and Back navigation.",
            ),
          ),
        },
        {
          title: m(msg("Real login & onboarding form storage")),
          description: m(
            msg(
              "Every login is recorded in Supabase login_events and synced to user_profiles, onboarding form answers persist in onboarding_responses across devices, and a private cloud Word export (von-users-database.docx) updates automatically.",
            ),
          ),
        },
        {
          title: m(msg("Minimal auth UI & sidebar Log out")),
          description: m(
            msg(
              "Refreshed the login and OTP verification screens with the bare Von mark, smooth expo-out animations, and a direct Log out button inside the sidebar account menu.",
            ),
          ),
        },
      ],
    },
    "0.2.38": {
      version: "0.2.38",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Fixed the missing Windows system tray logo, redesigned the tray popup to be instant and minimal, added custom desktop notification overlays, and polished in-app toast notifications.",
        ),
      ),
      items: [
        {
          title: m(msg("Windows system tray logo fix")),
          description: m(
            msg(
              "The Von icon now renders crisply in the Windows system tray and overflow menu by staging icon assets on Windows and using multi-size ICO and Retina PNG representations.",
            ),
          ),
        },
        {
          title: m(msg("Instant minimal tray menu")),
          description: m(
            msg(
              "Replaced the plain native tray menu on Windows and macOS with a pre-warmed, monochrome popup featuring subtle rounded corners, clean icons, and zero recent-chat clutter.",
            ),
          ),
        },
        {
          title: m(msg("Custom desktop notifications")),
          description: m(
            msg(
              "Background alerts now appear as compact, opaque, non-focus-stealing cards above the taskbar with the Von logo, status indicator dot, click-to-open navigation, and a subtle dismiss timer.",
            ),
          ),
        },
        {
          title: m(msg("Polished in-app toasts")),
          description: m(
            msg(
              "Updated in-app notifications with rounded glass surfaces, tinted icon badges, tucked-in dismiss buttons, and cleaner spacing.",
            ),
          ),
        },
      ],
    },
    "0.2.37": {
      version: "0.2.37",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "AI-generated activity summaries, syntax-colored code and inline diffs, smooth unfold and collapse animations, paragraph streaming, cleaner release notes, side-thread drag-and-drop, and stronger auth session reliability.",
        ),
      ),
      items: [
        {
          title: m(msg("AI activity summaries & smoother logs")),
          description: m(
            msg(
              "Live and completed tool groups now show AI-generated task labels, unfold and collapse smoothly, and display upright reasoning text in a clean left rail.",
            ),
          ),
        },
        {
          title: m(msg("Syntax-colored code & inline diffs")),
          description: m(
            msg(
              "Expanded file reads highlight code with line numbers (including CSS and JS slices in HTML files), edited files show inline unified diffs, and shell commands are humanized.",
            ),
          ),
        },
        {
          title: m(msg("Paragraph streaming & cleaner What's new")),
          description: m(
            msg(
              "AI answers stream smoothly by block again, and the release updates dialog now shows clean artwork on the left with a focused summary, Changelog, and OK buttons.",
            ),
          ),
        },
        {
          title: m(msg("Auth resilience, sidebar & side-chat drop")),
          description: m(
            msg(
              "Improved Supabase session refresh handling on transient network errors, streamlined sidebar update controls, and added drag-to-split side thread panes.",
            ),
          ),
        },
      ],
    },
    "0.2.30": {
      version: "0.2.30",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Classic model picker, refreshed settings and light theme polish, simplified sidebar, and usage-limit timeline folding.",
        ),
      ),
      items: [
        {
          title: m(msg("Classic model picker & effort controls")),
          description: m(
            msg(
              "Restored the sidebar provider-and-model picker layout with streamlined reasoning and effort controls in the composer.",
            ),
          ),
        },
        {
          title: m(msg("Refreshed settings & light theme polish")),
          description: m(
            msg(
              "Updated Appearance, Typography, Providers, and Chat settings panels, and rendered the terminal on a light surface in light mode.",
            ),
          ),
        },
        {
          title: m(msg("Simplified sidebar & chat mode")),
          description: m(
            msg(
              "Standardized project icons to a clean folder icon, streamlined project context menus, and refined chat mode panel controls.",
            ),
          ),
        },
        {
          title: m(msg("Usage-limit timeline folding")),
          description: m(
            msg(
              "Expanded usage-limit error detection and folded intermediate tool and thinking entries when a run hits a usage limit.",
            ),
          ),
        },
      ],
    },
    "0.2.28": {
      version: "0.2.28",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg("Character-by-character streaming fade animation restored for assistant replies."),
      ),
      items: [
        {
          title: m(msg("Streaming character reveal animation")),
          description: m(
            msg(
              "Assistant replies now reveal character by character with the same smooth fade animation as the onboarding survey while streaming.",
            ),
          ),
        },
      ],
    },
    "0.2.27": {
      version: "0.2.27",
      dateLabel: m(msg("December 2026")),
      summary: m(msg("New conversation is back at the top of the Code mode sidebar.")),
      items: [
        {
          title: m(msg("New conversation in Code mode")),
          description: m(
            msg(
              "The New conversation action now sits at the top of the sidebar in Code mode again, alongside New project, so you can start a fresh thread in one click.",
            ),
          ),
        },
      ],
    },
    "0.2.26": {
      version: "0.2.26",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg("Fixed-size, scrollable What's New dialog with pinned header and action footer."),
      ),
      items: [
        {
          title: m(msg("Scrollable What's New dialog")),
          description: m(
            msg(
              "The What's New dialog now stays a single fixed height with the entire release note (cover panel, items, and commit draft) scrolling smoothly together while the header and footer stay pinned.",
            ),
          ),
        },
      ],
    },
    "0.2.25": {
      version: "0.2.25",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Needs You review inbox, /research command, Memory v2, safety scanning, and sidebar & timeline polish.",
        ),
      ),
      items: [
        {
          title: m(msg("Needs You review inbox")),
          description: m(
            msg(
              "A dedicated Needs You view with risk scoring surfaces threads waiting on your approval, review, or input across projects.",
            ),
          ),
        },
        {
          title: m(msg("Deep Research and /research command")),
          description: m(
            msg(
              "Run deep web research from the composer + menu or by typing /research in both Code and Chat modes, with inline command chips and source citations.",
            ),
          ),
        },
        {
          title: m(msg("Memory v2, safety scanning, and workspace checks")),
          description: m(
            msg(
              "Smarter memory precision and extraction, secret scanning banners, skill permission checks, project understanding, and conflict prediction.",
            ),
          ),
        },
        {
          title: m(msg("Sidebar, Artifacts, and timeline polish")),
          description: m(
            msg(
              "High-contrast black and white sidebar text, Coming soon state for Schedules, paragraph-by-paragraph streaming, and a left-bordered italic style for expanded thinking.",
            ),
          ),
        },
      ],
    },
    "0.2.24": {
      version: "0.2.24",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "VSync-locked streaming reveal with exponential burst catch-up and a softer ease-out character fade.",
        ),
      ),
      items: [
        {
          title: m(msg("Silky-smooth streaming reveal")),
          description: m(
            msg(
              "Streaming replies now advance on display VSync with sub-frame fractional pacing and exponential burst catch-up, eliminating timer jitter on 60Hz and high-refresh screens.",
            ),
          ),
        },
        {
          title: m(msg("Softer fade and tail drain")),
          description: m(
            msg(
              "Characters fade in with a smoother ease-out curve, and any remaining buffered tail glides in cleanly when a response finishes instead of snapping.",
            ),
          ),
        },
      ],
    },
    "0.2.23": {
      version: "0.2.23",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Replies stream in character by character, Markdown fences show their formatted result, and formulas typeset again.",
        ),
      ),
      items: [
        {
          title: m(msg("Replies type themselves out")),
          description: m(
            msg(
              "Assistant messages now reveal text one character at a time with the launch survey's soft fade, and the timeline follows along without stalling. Reduced Motion shows each reply immediately.",
            ),
          ),
        },
        {
          title: m(msg("Markdown fences read as Markdown")),
          description: m(
            msg(
              "A ```markdown block renders as formatted text instead of highlighted source, with a toggle to inspect the raw source and copy it.",
            ),
          ),
        },
        {
          title: m(msg("Formulas type again")),
          description: m(
            msg(
              "LaTeX math renders everywhere Markdown does: replies, streamed text, file previews and formatted fences. A leftover saved preference can no longer hide it.",
            ),
          ),
        },
        {
          title: m(msg("Code blocks stay settled")),
          description: m(
            msg(
              "Code, diagrams and math keep their own whole-block reveal while prose types out, and replies you already saw never replay their animation.",
            ),
          ),
        },
      ],
    },
    "0.2.22": {
      version: "0.2.22",
      dateLabel: m(msg("December 2026")),
      summary: m(msg("Sign in once, set up in a minute, and start from 100 hand-picked skills.")),
      items: [
        {
          title: m(msg("Sign in, set up once")),
          description: m(
            msg(
              "Use email or Google. A short first-run survey learns what you build and how you like Von to look, then saves it to your account.",
            ),
          ),
        },
        {
          title: m(msg("Settings, down to six pages")),
          description: m(
            msg(
              "General, Appearance, Chat & Voice, Models, Projects & Git, and System. No more digging through pages you never used.",
            ),
          ),
        },
        {
          title: m(msg("100 skills, one click")),
          description: m(
            msg(
              "A curated library with the best skills from OpenAI, Anthropic, Vercel, Hugging Face and more. Each card shows its creator and installs with a single +.",
            ),
          ),
        },
        {
          title: m(msg("Skills bring their tools")),
          description: m(
            msg(
              "Installing a skill now pulls its scripts and assets from GitHub, not just the instructions.",
            ),
          ),
        },
        {
          title: m(msg("Plugins, clearer")),
          description: m(
            msg(
              "Customize is now Plugins, split into Connectors and Skills, with a livelier featured section.",
            ),
          ),
        },
        {
          title: m(msg("A calmer start")),
          description: m(
            msg("The splash is a clean VON wordmark, and the app fades in behind it."),
          ),
        },
        {
          title: m(msg("Your account, one click away")),
          description: m(
            msg(
              "The sidebar footer shows who you're signed in as, with Issues, Pull requests, Settings and Usage limits in one menu. Theme changes cross-fade instead of snapping.",
            ),
          ),
        },
      ],
    },
    "0.2.21": {
      version: "0.2.21",
      dateLabel: m(msg("December 2026")),
      summary: m(msg("A redesigned sliding Chat and Code mode switch in the sidebar header.")),
      items: [
        {
          title: m(msg("Sliding Chat & Code mode switch")),
          description: m(
            msg(
              "Replaced the header dropdown with a compact icon switch on the right side of the sidebar header with a smooth sliding indicator.",
            ),
          ),
        },
        {
          title: m(msg("Simplified sidebar heading")),
          description: m(
            msg("Shortened the sidebar brand heading to Von for a cleaner header layout."),
          ),
        },
      ],
    },
    "0.2.20": {
      version: "0.2.20",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Import conversations from other AI tools, browse indexed workspace artifacts, and enjoy a cleaner model picker and chat experience.",
        ),
      ),
      items: [
        {
          title: m(msg("Import from other AI tools")),
          description: m(
            msg(
              "Scan and import conversations from Claude, Claude Cowork, ChatGPT, Antigravity, OpenCode, Kilo Code, and Grok Build in Settings → Import.",
            ),
          ),
        },
        {
          title: m(msg("Workspace artifact indexing")),
          description: m(
            msg(
              "Automatically index documents, spreadsheets, slides, PDFs, and pages across Chat and Code workspaces with richer filtering in Artifacts.",
            ),
          ),
        },
        {
          title: m(msg("Inline document canvas & notebook flow")),
          description: m(
            msg(
              "Preview generated documents inline in chat, create notebooks directly from the draft screen, and use quick schedule templates in Chat mode.",
            ),
          ),
        },
        {
          title: m(msg("Cleaner model picker & effort controls")),
          description: m(
            msg(
              "Streamlined model picker layout and consistent low-to-high reasoning effort ordering across models.",
            ),
          ),
        },
        {
          title: m(msg("Desktop-focused runtime")),
          description: m(
            msg(
              "Removed the legacy standalone CLI and streamlined server startup and workspace mode handling.",
            ),
          ),
        },
      ],
    },
    "0.2.17": {
      version: "0.2.17",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Chat v2 brings a more reliable free engine, smarter chat mode, a flat chat list with scoped memory, and new Schedules and Artifacts pages.",
        ),
      ),
      items: [
        {
          title: m(msg("Free engine reliability")),
          description: m(msg("Chat-side engine fixes and stricter provider typing.")),
        },
        {
          title: m(msg("Smarter chat mode")),
          description: m(msg("Chat-brain gating so coding chrome stays out of chat.")),
        },
        {
          title: m(msg("Flat chat list and scoped memory")),
          description: m(
            msg(
              "Flat ChatsList with filter/rename/delete, default chat container, and personal-only memory scope for chats without a notebook.",
            ),
          ),
        },
        {
          title: m(msg("Schedules and Artifacts pages")),
          description: m(
            msg(
              "Monthly schedule editor with catch-up, and an Artifacts page with detached document panel.",
            ),
          ),
        },
      ],
    },
    "0.2.16": {
      version: "0.2.16",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Chat mode, notebooks, document creation and preview panel, scoped memory, desktop tray, and one-click sharing.",
        ),
      ),
      items: [
        {
          title: m(msg("Chat | Code switch and notebooks")),
          description: m(
            msg(
              "Switch between Chat and Code at the top of the sidebar. Chat mode offers notebooks and text-only conversations without coding controls.",
            ),
          ),
        },
        {
          title: m(msg("Document creation and preview panel")),
          description: m(
            msg(
              "Create Word, Excel, PowerPoint, PDF, CSV, Markdown, HTML, chart, diagram, and ZIP files saved under Documents/Von and preview them in the right-hand panel.",
            ),
          ),
        },
        {
          title: m(msg("Scoped memory and Memory settings")),
          description: m(
            msg(
              "Personal and per-notebook/project memory with secret blocking, decay, an in-chat Remembered undo note, and a dedicated Memory settings page.",
            ),
          ),
        },
        {
          title: m(msg("Desktop tray, notifications, and sharing")),
          description: m(
            msg(
              "System tray with recent items, close-to-tray on Windows and Linux, opt-in start at login, capture quick actions, and one-click share links.",
            ),
          ),
        },
      ],
    },
    "0.2.15": {
      version: "0.2.15",
      dateLabel: m(msg("December 2026")),
      summary: m(msg("Light-mode sidebar text contrast fix and pure white user chat bubbles.")),
      items: [
        {
          title: m(msg("Light-mode sidebar contrast")),
          description: m(
            msg(
              "Scoped the white sidebar text overrides to dark mode so light-mode sidebar labels stay dark and readable.",
            ),
          ),
        },
        {
          title: m(msg("White user chat bubbles in light mode")),
          description: m(
            msg("Updated light-mode message bubbles to use a clean pure white surface."),
          ),
        },
      ],
    },
    "0.2.14": {
      version: "0.2.14",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Inline deck-ui visual blocks, inline slash command and connector chips, sidebar contrast polish, and deduplicated skills.",
        ),
      ),
      items: [
        {
          title: m(msg("Inline deck-ui visual blocks")),
          description: m(
            msg(
              "Agent replies can render declarative deck-ui blocks inline for stats, bar charts, tables, callouts, lists, and tabs.",
            ),
          ),
        },
        {
          title: m(msg("Inline composer chips & matching slash menu")),
          description: m(
            msg(
              "Selected slash commands and connectors render as clean inline chips with matching icons in both the composer and the / menu.",
            ),
          ),
        },
        {
          title: m(msg("Sidebar contrast & Customize icon")),
          description: m(
            msg(
              "Primary sidebar actions, project headers, and active threads use crisp white text while keeping Projects, unselected threads, settled items, and the footer muted, with an accented Customize icon.",
            ),
          ),
        },
        {
          title: m(msg("Deduplicated Skills list")),
          description: m(
            msg(
              "Skills shared across multiple agent directories are now deduplicated per scope in Customize → Skills.",
            ),
          ),
        },
      ],
    },
    "0.2.12": {
      version: "0.2.12",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg("The composer tasks menu now hides automatically once all agent tasks are completed."),
      ),
      items: [
        {
          title: m(msg("Auto-hide completed tasks")),
          description: m(
            msg(
              "The minimizable tasks drawer above the composer disappears automatically as soon as every task step is completed.",
            ),
          ),
        },
      ],
    },
    "0.2.11": {
      version: "0.2.11",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "A revamped sidebar with quick conversation and project actions, a minimizable tasks drawer above the composer, and unified slash skills.",
        ),
      ),
      items: [
        {
          title: m(msg("Sidebar revamp")),
          description: m(
            msg(
              "Replaced the search bar and filter buttons with dedicated New conversation and New project actions at the top of the sidebar.",
            ),
          ),
        },
        {
          title: m(msg("Minimizable tasks menu")),
          description: m(
            msg(
              "Agent task lists now open in a minimizable drawer docked above the composer instead of inline inside the work log.",
            ),
          ),
        },
        {
          title: m(msg("Skills unified in / menu")),
          description: m(
            msg(
              "Skills are now always available in the / command menu, and typing $ no longer opens a separate menu.",
            ),
          ),
        },
      ],
    },
    "0.2.9": {
      version: "0.2.9",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "Threads now share a project's memory, and every release introduces itself in a new What's new popup.",
        ),
      ),
      items: [
        {
          title: m(msg("Project memory across threads")),
          description: m(
            msg(
              "New threads recall durable facts, conventions, architecture notes, and decisions from earlier work in the same project, and can search or curate them with memory tools.",
            ),
          ),
        },
        {
          title: m(msg("What's new release notes")),
          description: m(
            msg(
              "A translucent release notes popup greets each update with theme-aware artwork, a short summary, and a link to the full changelog.",
            ),
          ),
        },
        {
          title: m(msg("Linux builds return")),
          description: m(
            msg(
              "AppImage and .deb packages ship again alongside the macOS and Windows installers.",
            ),
          ),
        },
      ],
    },
    "0.2.7": {
      version: "0.2.7",
      dateLabel: m(msg("December 2026")),
      summary: m(
        msg(
          "A calmer, sharper workspace with a refreshed pill composer, styled menus, and cleaner translucent surfaces.",
        ),
      ),
      items: [
        {
          title: m(msg("Removed composer below-bar glass bleed")),
          description: m(
            msg(
              "Eliminated translucent backdrop bleed beneath the docked composer on scrollable threads.",
            ),
          ),
        },
        {
          title: m(msg("Composer refresh and styled menus")),
          description: m(
            msg(
              "Refined pill and expanded composer states paired with crisp, consistent popover menus.",
            ),
          ),
        },
        {
          title: m(msg("Blue accent and serif typography")),
          description: m(
            msg(
              "Unified the Von color palette and Source Serif 4 typography across desktop and web.",
            ),
          ),
        },
      ],
    },
    "0.2.6": {
      version: "0.2.6",
      dateLabel: m(msg("November 2026")),
      summary: m(
        msg(
          "Refreshed composer ergonomics, styled popover menus, and improved Linux native build compatibility.",
        ),
      ),
      items: [
        {
          title: m(msg("Styled dropdown and action menus")),
          description: m(
            msg(
              "Consistent popover elevation, keyboard focus rings, and compact item density across the workspace.",
            ),
          ),
        },
        {
          title: m(msg("Pill and expanded composer layout")),
          description: m(
            msg("Smoother morphing between the hero draft composer and docked thread composer."),
          ),
        },
        {
          title: m(msg("Linux native build compatibility")),
          description: m(
            msg(
              "Pinned Ubuntu 24.04 glibc 2.39 and compiled native dependencies from source in release builds.",
            ),
          ),
        },
      ],
    },
  };
}

export function getFallbackReleaseNotes(version: string): ReleaseNotesEntry {
  const normalized = normalizeReleaseVersion(version) || "0.2.9";
  const curated = getCuratedReleases()[normalized];
  if (curated) {
    return {
      ...curated,
      changelogUrl: resolveReleaseChangelogUrl(normalized),
    };
  }

  return {
    version: normalized,
    dateLabel: formatReleaseDate(new Date().toISOString()),
    summary: m(
      msg("Von v{version} is ready with the latest improvements, refinements, and fixes.", {
        version: normalized,
      }),
    ),
    items: [
      {
        title: m(msg("Updated to Von v{version}", { version: normalized })),
        description: m(msg("Includes the latest stability, performance, and interface updates.")),
      },
    ],
    changelogUrl: resolveReleaseChangelogUrl(normalized),
  };
}

function formatReleaseDate(isoDate: string | undefined): string {
  if (!isoDate) return "";
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGitHubReleaseNotes(
  version: string,
  body: string,
  publishedAt?: string,
  htmlUrl?: string,
): ReleaseNotesEntry | null {
  const normalized = normalizeReleaseVersion(version);
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("<!--"));

  if (lines.length === 0) return null;

  const bullets: ReleaseNoteItem[] = [];
  let summary = "";

  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const bulletMatch = line.match(/^[-*+]\s+(.+)$/);
    if (bulletMatch) {
      const cleaned = stripMarkdown(bulletMatch[1] ?? "");
      if (!cleaned) continue;
      const colonIdx = cleaned.indexOf(":");
      if (colonIdx > 2 && colonIdx < 64) {
        bullets.push({
          title: cleaned.slice(0, colonIdx).trim(),
          description: cleaned.slice(colonIdx + 1).trim(),
        });
      } else {
        bullets.push({
          title: cleaned,
          description: "",
        });
      }
      if (bullets.length >= 3) break;
      continue;
    }

    if (!summary) {
      summary = stripMarkdown(line);
    }
  }

  if (bullets.length === 0 && !summary) return null;

  const fallback = getFallbackReleaseNotes(normalized);
  return {
    version: normalized,
    dateLabel: formatReleaseDate(publishedAt) || fallback.dateLabel,
    summary: summary || fallback.summary,
    items: bullets.length > 0 ? bullets : fallback.items,
    changelogUrl: htmlUrl?.trim() || fallback.changelogUrl,
  };
}

export async function fetchReleaseNotesForVersion(
  version: string,
  signal?: AbortSignal,
): Promise<ReleaseNotesEntry> {
  const normalized = normalizeReleaseVersion(version);
  const fallback = getFallbackReleaseNotes(normalized);

  // Use curated notes directly when we have an exact match for this version.
  if (getCuratedReleases()[normalized]) {
    return fallback;
  }

  const repo = import.meta.env.DECKCODE_DESKTOP_UPDATE_REPOSITORY?.trim() || DEFAULT_REPOSITORY;
  const url = `https://api.github.com/repos/${repo}/releases/tags/v${encodeURIComponent(normalized)}`;

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/vnd.github+json" },
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) return fallback;
    const payload = (await response.json()) as {
      body?: unknown;
      published_at?: unknown;
      html_url?: unknown;
    };
    if (typeof payload.body !== "string") return fallback;
    return (
      parseGitHubReleaseNotes(
        normalized,
        payload.body,
        typeof payload.published_at === "string" ? payload.published_at : undefined,
        typeof payload.html_url === "string" ? payload.html_url : undefined,
      ) ?? fallback
    );
  } catch {
    return fallback;
  }
}
