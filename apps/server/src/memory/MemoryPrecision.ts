import type { MemoryCategory, MemoryFact, MemoryFactKind, MemoryScope } from "@von/contracts";

const TRANSIENT_TASK_PATTERNS: ReadonlyArray<RegExp> = [
  /^(?:please\s+)?(?:fix|debug|check|refactor|update|edit|delete|remove|add|create|run|test|build|deploy|explain|summarize|find|search|look at)\b/i,
  /\b(?:can|could|would) you (?:please )?(?:fix|help|check|write|update|run|explain|find)\b/i,
  /\b(?:right now|this morning|today i need to|for this task|in this pr|this error|this bug|this file)\b/i,
  /\bi need you to\b/i,
  /\bi want you to (?:fix|change|update|remove|add|build|create|check|run)\b/i,
];

export function isTransientTaskRequest(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (trimmed.length === 0) return true;
  return TRANSIENT_TASK_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function isCompoundStatement(sentence: string): boolean {
  // Reject multi-line or multi-clause dumps (>2 sentences or semicolon lists).
  const lines = sentence.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length > 1) return true;
  return (sentence.match(/;/g)?.length ?? 0) >= 2;
}

export function classifyCategory(
  text: string,
  scope: MemoryScope,
  kind: MemoryFactKind,
): MemoryCategory {
  const lower = text.toLowerCase();
  if (/\b(?:always|never|must|do not|don't)\b/.test(lower) && !/\bprefer\b/.test(lower)) {
    return "rule";
  }
  if (/\b(?:goal|objective|milestone|target|aiming to|working toward)\b/.test(lower)) {
    return "goal";
  }
  if (/\b(?:colleague|teammate|manager|designer|founder|coworker|partner|friend)\b/.test(lower)) {
    return "person";
  }
  if (scope === "work" || kind === "convention" || kind === "decision") {
    return "project";
  }
  if (
    kind === "preference" ||
    /\b(?:prefer|design|palette|font|typeface|spacing|density|tone|style|theme|dark mode|light mode)\b/.test(
      lower,
    )
  ) {
    return "taste";
  }
  return "about_me";
}

export function isVolatileFactText(text: string, category: MemoryCategory): boolean {
  if (category === "goal") return true;
  const lower = text.toLowerCase();
  return /\b(?:my role|i work as|currently|active project|my stack|we use|tools)\b/.test(lower);
}

const VOLATILE_RECONFIRM_DAYS = 60;

export function isReconfirmDue(
  fact: Pick<MemoryFact, "text" | "category" | "learnedAt" | "lastUsedAt">,
  nowMs: number,
): boolean {
  if (!isVolatileFactText(fact.text, fact.category)) return false;
  const ref = Date.parse(fact.lastUsedAt ?? fact.learnedAt);
  if (!Number.isFinite(ref)) return false;
  return nowMs - ref > VOLATILE_RECONFIRM_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Extracts a canonical conflict topic key when a statement asserts a single-valued attribute
 * (e.g. name, role, timezone, theme, package manager) so a newer statement supersedes the old one.
 */
export function extractConflictTopicKey(text: string): string | null {
  const lower = text.toLowerCase().trim();
  if (/\bmy name is\b|\bcall me\b/.test(lower)) return "identity:name";
  if (/\baddress me as\b/.test(lower)) return "identity:address_as";
  if (/\bmy role is\b|\bi am a\b|\bi work as\b/.test(lower)) return "identity:role";
  if (/\btimezone\b|\btime zone\b/.test(lower)) return "identity:timezone";
  if (/\b(?:dark mode|light mode|theme)\b/.test(lower)) return "taste:theme";
  if (/\b(?:tabs|spaces|indentation)\b/.test(lower)) return "taste:indentation";
  if (/\b(?:pnpm|npm|yarn|bun)\b/.test(lower)) return "project:package_manager";
  if (/\b(?:vitest|jest|mocha|playwright)\b/.test(lower)) return "project:test_runner";
  if (/\b(?:writing tone|tone)\b/.test(lower)) return "taste:tone";
  return null;
}

export function scoreFactForQuery(
  fact: Pick<MemoryFact, "text" | "pinned" | "source" | "importance" | "lastUsedAt" | "learnedAt">,
  queryText: string | undefined,
): number {
  let score = 0;
  if (fact.pinned) score += 100;
  if (fact.source === "stated") score += 30;
  else if (fact.source === "learned") score += 15;
  score += fact.importance * 5;

  if (queryText && queryText.trim().length > 0) {
    const queryWords = new Set(
      queryText
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3),
    );
    const factWords = fact.text.toLowerCase().split(/[^a-z0-9]+/);
    let matches = 0;
    for (const word of factWords) {
      if (word.length >= 3 && queryWords.has(word)) matches += 1;
    }
    score += Math.min(40, matches * 10);
  }
  return score;
}
