import type { WorkLogEntry } from "../../../utils/session-logic";

const MAX_WORDS = 4;
const MAX_TITLE_CHARS = 32;

function trimToWords(text: string, maxWords = MAX_WORDS, maxChars = MAX_TITLE_CHARS): string {
  const cleaned = text
    .replace(/\s+/g, " ")
    .replace(/^[`"'\s]+|[`"'.:,;!?…\s]+$/g, "")
    .trim();
  if (!cleaned) return "";
  const words = cleaned.split(" ").filter(Boolean).slice(0, maxWords);
  let out = "";
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > maxChars && out) break;
    out = next;
  }
  return out.length > maxChars ? `${out.slice(0, maxChars - 1).trimEnd()}…` : out;
}

function capitalize(text: string): string {
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function fileBaseName(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function stripFillerWords(text: string): string {
  return text
    .replace(/\b(?:the|a|an|this|that|some|any|for|of|in|on|with|to|into|from)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractReasoningTitle(markdown: string): string | null {
  const trimmed = markdown.trim();
  if (!trimmed) return null;

  const boldHeading = /^\*\*([^*\r\n]{3,60})\*\*/.exec(trimmed)?.[1];
  if (boldHeading) {
    const clean = trimToWords(boldHeading, MAX_WORDS);
    if (clean) return clean;
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? "";
  const plain = firstLine
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_~#>]/g, "")
    .trim();
  const verbPhrase =
    /^(?:let me|let's|i'll|i will|i need to|now i'll|now let's|going to|first,? i'll|first,? let me)\s+([a-z]+)\s+([^.!?;,\n]{2,48})/i.exec(
      plain,
    );
  if (verbPhrase) {
    const gerund = toGerund(verbPhrase[1]!.toLowerCase());
    const rest = stripFillerWords(
      verbPhrase[2]!.split(/\s+(?:to|so|because|in order|before|after)\b/i, 1)[0] ?? "",
    );
    if (gerund && rest) {
      return capitalize(trimToWords(`${gerund} ${rest}`, MAX_WORDS));
    }
  }
  return null;
}

function toGerund(verb: string): string | null {
  switch (verb) {
    case "check":
      return "checking";
    case "fix":
      return "fixing";
    case "update":
      return "updating";
    case "edit":
      return "editing";
    case "read":
      return "reading";
    case "inspect":
      return "inspecting";
    case "search":
      return "searching";
    case "find":
      return "finding";
    case "look":
      return "looking";
    case "run":
      return "running";
    case "test":
      return "testing";
    case "build":
      return "building";
    case "create":
      return "creating";
    case "add":
      return "adding";
    case "remove":
      return "removing";
    case "delete":
      return "deleting";
    case "refactor":
      return "refactoring";
    case "verify":
      return "verifying";
    case "review":
      return "reviewing";
    case "compare":
      return "comparing";
    case "plan":
      return "planning";
    case "analyze":
      return "analyzing";
    case "debug":
      return "debugging";
    case "trace":
      return "tracing";
    case "move":
      return "moving";
    case "wire":
      return "wiring";
    case "clean":
      return "cleaning";
    default:
      return null;
  }
}

function summarizeCommand(input: string, mode: "live" | "done"): string | null {
  const cmd = input.trim();
  if (!cmd) return null;
  const verb = mode === "live" ? "Running" : "Ran";
  const lower = cmd.toLowerCase();
  if (/\b(?:vitest|jest|pytest|cargo test|go test)\b|\btest\b/.test(lower)) {
    return `${verb} tests`;
  }
  if (/\b(?:vite build|tsc|cargo build|go build)\b|\bbuild\b/.test(lower)) {
    return `${verb} build`;
  }
  if (/\b(?:eslint|oxlint|vp lint|ruff|clippy)\b|\blint\b/.test(lower)) {
    return `${verb} lint`;
  }
  if (/\btypecheck\b/.test(lower)) {
    return `${verb} typecheck`;
  }
  const parts = cmd.split(/\s+/);
  const firstToken = parts[0] ?? "";
  const secondToken = parts[1] ?? "";
  if (firstToken === "git" && secondToken) {
    return trimToWords(`${verb} git ${secondToken}`, 3);
  }
  if (firstToken) {
    const clean = fileBaseName(firstToken);
    if (clean.length <= 20) {
      return `${verb} ${clean}`;
    }
  }
  return null;
}

/**
 * Produces a tiny 2–4 word action title for a collapsed AI working group
 * from its actual reasoning headings, queries, edited files, and commands.
 */
export function deriveSmartWorkTitle(
  entries: ReadonlyArray<WorkLogEntry>,
  mode: "live" | "done",
): string | null {
  if (entries.length === 0) return null;

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.itemType === "reasoning") {
      const fromThought = extractReasoningTitle(entry.detail ?? "");
      if (fromThought) return fromThought;
    }
  }

  const verbSearch = mode === "live" ? "Searching" : "Searched";
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const item = entries[i]?.projectedItem?.item;
    if (item?.type === "web_search" && item.patterns && item.patterns.length > 0) {
      const query = stripFillerWords(item.patterns[0] ?? "");
      if (query) return trimToWords(`${verbSearch} ${query}`, MAX_WORDS);
    }
  }

  const editedFiles: string[] = [];
  for (const entry of entries) {
    const item = entry.projectedItem?.item;
    if (item?.type === "file_change" && item.fileName) {
      const name = fileBaseName(item.fileName);
      if (name && !editedFiles.includes(name)) editedFiles.push(name);
    }
  }
  if (editedFiles.length > 0) {
    const verbEdit = mode === "live" ? "Editing" : "Edited";
    return editedFiles.length === 1
      ? trimToWords(`${verbEdit} ${editedFiles[0]!}`, 2, 32)
      : `${verbEdit} ${editedFiles.length} files`;
  }

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const item = entries[i]?.projectedItem?.item;
    if (item?.type === "file_search" && item.pattern) {
      const pattern = trimToWords(item.pattern, 2, 22);
      if (pattern) return trimToWords(`${verbSearch} ${pattern}`, 3);
    }
  }

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const item = entries[i]?.projectedItem?.item;
    if (item?.type === "command_execution" && item.input) {
      const cmdTitle = summarizeCommand(item.input, mode);
      if (cmdTitle) return cmdTitle;
    }
  }

  return null;
}
