import {
  toolGroupAction,
  type WorkLogPresentationEntry,
} from "@deckcode/client-runtime/work-log/presentation";
import { collectToolFilePaths } from "@deckcode/shared/toolActivity";
import {
  fileBasename,
  isWindowsAbsolutePath,
  stripSlashPrefixedWindowsDrive,
} from "@deckcode/shared/path";
import { msg } from "gt-react";
import { m, type MessageResolver } from "../../i18n/messages";

export interface SplitReadEntryPath {
  readonly fileName: string;
  readonly directory: string;
  readonly extraCount: number;
}

const MAX_COMMAND_PATTERN_CHARS = 40;
const MAX_SUMMARY_ITEMS = 20;
const MAX_SUMMARY_ITEM_CHARS = 180;

const TEST_COMMAND_PATTERN =
  /\b(vitest|jest|mocha|pytest|cargo\s+test|go\s+test|vp\s+test|pnpm\s+(?:-\S+\s+)*test|npm\s+test|bun\s+test)\b/i;
const TYPECHECK_COMMAND_PATTERN =
  /\b(tsc|typecheck|oxlint|eslint|biome|vp\s+lint|vp\s+fmt|prettier|ruff|clippy)\b/i;
const BUILD_COMMAND_PATTERN =
  /\b(vite\s+build|vp\s+build|pnpm\s+(?:-\S+\s+)*build|npm\s+run\s+build|cargo\s+build|go\s+build|next\s+build|tsup)\b/i;

function normalizeSlashes(value: string): string {
  return value.replaceAll("\\", "/").replace(/\/+$/, "");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Truncates text at a word boundary so rows and headings never clip mid-word
 * (e.g. `"transient network…"` instead of `"transient networ…"`).
 */
export function clipAtWordBoundary(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  const slice = normalized.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const boundary = lastSpace >= Math.floor(maxChars * 0.55) ? slice.slice(0, lastSpace) : slice;
  return `${boundary.replace(/[,;:.\-–—([{]+$/g, "").trimEnd()}…`;
}

/**
 * Removes the workspace root path (or leading repo folder name) so work-log rows
 * don't repeat `Von desktop/` on every line.
 */
export function stripWorkspaceRootPrefix(
  filePath: string,
  workspaceRoot: string | undefined,
): string {
  const trimmed = stripSlashPrefixedWindowsDrive(filePath.trim().replaceAll("\\", "/"));
  if (!workspaceRoot) {
    return trimmed.replace(/^\.\/+/, "");
  }
  const normalizedRoot = stripSlashPrefixedWindowsDrive(normalizeSlashes(workspaceRoot));
  const caseInsensitive = isWindowsAbsolutePath(normalizedRoot);
  const pathCmp = caseInsensitive ? trimmed.toLowerCase() : trimmed;
  const rootCmp = caseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot;
  const rootWithSlash = `${rootCmp}/`;
  if (pathCmp.startsWith(rootWithSlash)) {
    return trimmed.slice(normalizedRoot.length + 1);
  }
  const repoName = fileBasename(normalizedRoot);
  if (repoName) {
    const repoPrefix = `${caseInsensitive ? repoName.toLowerCase() : repoName}/`;
    if (pathCmp.startsWith(repoPrefix)) {
      return trimmed.slice(repoName.length + 1);
    }
  }
  return trimmed.replace(/^\.\/+/, "");
}

function entryRawPaths(entry: WorkLogPresentationEntry): readonly string[] {
  const fromChanged = entry.changedFiles ?? [];
  if (fromChanged.length > 0) return fromChanged;
  const structured = entry.structuredPayload;
  if (structured?.type === "dynamic_tool") {
    const structuredPaths = collectToolFilePaths({ input: structured.input });
    if (structuredPaths.length > 0) return structuredPaths;
  }
  return collectToolFilePaths(asRecord(entry.toolData));
}

/**
 * Splits a `read` work-log entry into basename, muted parent directory, and extra file count.
 */
export function splitReadEntryPath(
  entry: WorkLogPresentationEntry,
  workspaceRoot: string | undefined,
): SplitReadEntryPath | null {
  if (toolGroupAction(entry) !== "read") return null;
  const rawPaths = entryRawPaths(entry);
  const first = rawPaths[0];
  if (!first) return null;
  const relative = stripWorkspaceRootPrefix(first, workspaceRoot);
  const lastSlash = relative.lastIndexOf("/");
  if (lastSlash === -1) {
    return { fileName: relative, directory: "", extraCount: Math.max(0, rawPaths.length - 1) };
  }
  return {
    fileName: relative.slice(lastSlash + 1),
    directory: relative.slice(0, lastSlash),
    extraCount: Math.max(0, rawPaths.length - 1),
  };
}

/**
 * Strips git wrapper flags like `-c "safe.directory=..."` / `-C "..."` so command labels
 * start with the actual subcommand.
 */
export function stripGitWrapperFlags(command: string): string {
  const trimmed = command.trim();
  if (!/^git\s/i.test(trimmed)) return trimmed;
  let rest = trimmed.slice(4).trimStart();
  while (rest.length > 0) {
    const match = /^(?:-[cC])\s+(?:"[^"]*"|'[^']*'|\S+)\s*/.exec(rest);
    if (!match) break;
    rest = rest.slice(match[0].length);
  }
  return `git ${rest}`.trim();
}

function extractSearchPattern(command: string): string | null {
  const quoted = /(?:\s-e|\s-E|\s--regexp)?\s+["']([^"'\r\n]+)["']/g;
  const skipFlags = new Set(["safe.directory", "D:", "C:"]);
  let lastCandidate: string | null = null;
  for (const match of command.matchAll(quoted)) {
    const value = match[1]?.trim();
    if (!value) continue;
    if ([...skipFlags].some((prefix) => value.startsWith(prefix))) continue;
    lastCandidate = value;
  }
  if (lastCandidate) return clipAtWordBoundary(lastCandidate, MAX_COMMAND_PATTERN_CHARS);

  const tokens = command.split(/\s+/);
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.startsWith("-")) continue;
    if (/^(grep|rg|ag|git|select-string)$/i.test(token)) continue;
    return clipAtWordBoundary(token.replace(/^["']|["']$/g, ""), MAX_COMMAND_PATTERN_CHARS);
  }
  return null;
}

/**
 * Turns noisy shell commands (like `git -c "safe.directory=..." grep -n -E "foo|bar"`)
 * into calm, readable labels. Returns `null` when a command should fall back to default formatting.
 */
export function humanizeShellCommandLabel(
  command: string,
  active = false,
  resolve: MessageResolver = m,
): string | null {
  const cleaned = stripGitWrapperFlags(command);
  if (/^git\s+grep\b/i.test(cleaned) || /^(rg|grep|ag)\s/i.test(cleaned)) {
    const pattern = extractSearchPattern(cleaned);
    if (pattern) {
      return active
        ? resolve(msg("Searching for “{pattern}”", { pattern }))
        : resolve(msg("Searched for “{pattern}”", { pattern }));
    }
    return active ? resolve(msg("Searching codebase")) : resolve(msg("Searched codebase"));
  }
  if (/^git\s+status\b/i.test(cleaned)) {
    return active ? resolve(msg("Checking git status")) : resolve(msg("Checked git status"));
  }
  if (/^git\s+diff\b/i.test(cleaned)) {
    return active ? resolve(msg("Reviewing git diff")) : resolve(msg("Reviewed git diff"));
  }
  if (/^git\s+log\b/i.test(cleaned)) {
    return active ? resolve(msg("Checking git history")) : resolve(msg("Checked git history"));
  }
  if (/^git\s+(show|rev-parse|branch)\b/i.test(cleaned)) {
    return active ? resolve(msg("Inspecting git history")) : resolve(msg("Inspected git history"));
  }
  if (TEST_COMMAND_PATTERN.test(cleaned)) {
    return active ? resolve(msg("Running tests")) : resolve(msg("Ran tests"));
  }
  if (TYPECHECK_COMMAND_PATTERN.test(cleaned)) {
    return active ? resolve(msg("Checking types & lint")) : resolve(msg("Checked types & lint"));
  }
  if (BUILD_COMMAND_PATTERN.test(cleaned)) {
    return active ? resolve(msg("Building project")) : resolve(msg("Built project"));
  }
  if (/^(get-childitem|ls|dir)\b/i.test(cleaned)) {
    return active ? resolve(msg("Listing files")) : resolve(msg("Listed files"));
  }
  return cleaned !== command.trim() ? cleaned : null;
}

/**
 * Serializes a work group's tool calls and reasoning snippets into compact plain-text
 * context lines for AI-generated activity labels.
 */
export function buildWorkGroupSummaryItems(
  entries: ReadonlyArray<WorkLogPresentationEntry>,
  workspaceRoot?: string,
): string[] {
  const lines: string[] = [];
  for (const entry of entries.slice(-MAX_SUMMARY_ITEMS)) {
    let line = "";
    if (entry.itemType === "reasoning") {
      const thought = entry.detail?.replace(/\s+/g, " ").trim();
      if (thought) line = `Thought: ${thought}`;
    } else if (entry.command?.trim()) {
      line = `Command: ${stripGitWrapperFlags(entry.command)}`;
    } else {
      const action = toolGroupAction(entry);
      const paths = entryRawPaths(entry)
        .slice(0, 3)
        .map((p) => stripWorkspaceRootPrefix(p, workspaceRoot));
      if (paths.length > 0) {
        const verb =
          action === "edit" ? "Edit" : action === "read" ? "Read" : entry.toolTitle || entry.label;
        line = `${verb}: ${paths.join(", ")}`;
      } else {
        const text = (entry.detail || entry.toolTitle || entry.label).replace(/\s+/g, " ").trim();
        if (text) line = text;
      }
    }
    if (line) {
      lines.push(line.slice(0, MAX_SUMMARY_ITEM_CHARS));
    }
  }
  return lines;
}
