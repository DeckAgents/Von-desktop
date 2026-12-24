import type { MemoryCategory, MemoryFactView } from "@von/contracts";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";

/** The settings page shows at most this much of a fact's text before an ellipsis. */
export const MAX_MEMORY_FACT_DISPLAY_CHARS = 300;

/**
 * What a fact line shows instead of a blocked-by-design value. The engine's blocklist keeps
 * secrets out of storage, so this only ever runs on a row that somehow bypassed it - the text is
 * withheld entirely, never partially rendered.
 */
const CREDENTIAL_LIKE_TEXT = "Hidden: this entry looked like a credential or key.";

const CREDENTIAL_LIKE_PATTERN =
  /\b(api[-_]?key|apikey|access[-_]?token|refresh[-_]?token|token|secret|password|passwd|pwd|passphrase|private[-_]?key|authorization|bearer|credential)s?\b\s*[:=]/i;

/**
 * Safe display text for a fact: a credential-like row collapses to a label, and any row longer
 * than the display cap truncates. Never throws on odd content.
 */
export function memoryFactDisplayText(text: string): string {
  if (CREDENTIAL_LIKE_PATTERN.test(text)) return CREDENTIAL_LIKE_TEXT;
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_MEMORY_FACT_DISPLAY_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_MEMORY_FACT_DISPLAY_CHARS).trimEnd()}…`;
}

/** Filters facts against a search query using safe display text and container/source labels. */
export function filterMemoryFacts(
  facts: ReadonlyArray<MemoryFactView>,
  query: string,
): MemoryFactView[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...facts];
  return facts.filter((fact) => {
    const display = memoryFactDisplayText(fact.text).toLowerCase();
    const source = fact.sourceLabel.toLowerCase();
    const container = (fact.containerTitle ?? "").toLowerCase();
    return display.includes(needle) || source.includes(needle) || container.includes(needle);
  });
}

/** The "About you" list: personal facts, newest first (the engine already sorts that way). */
export function personalMemoryFacts(facts: ReadonlyArray<MemoryFactView>): MemoryFactView[] {
  return facts.filter((fact) => fact.scope === "personal");
}

export interface MemoryFactContainerGroup {
  /** The owning project or notebook id, or `null` when its row is gone. */
  readonly projectId: string | null;
  /** The container's title when known; unknown containers fall back to their id or a label. */
  readonly title: string;
  readonly facts: MemoryFactView[];
}

/**
 * The "In projects and notebooks" list: work facts grouped per container with the counts the page
 * shows on each expandable row. Groups sort by title, with unknown containers last.
 */
export function groupWorkMemoryFacts(
  facts: ReadonlyArray<MemoryFactView>,
): MemoryFactContainerGroup[] {
  const groups = new Map<string, MemoryFactContainerGroup>();
  for (const fact of facts) {
    if (fact.scope !== "work") continue;
    const key = fact.ownerProjectId ?? "?";
    const group = groups.get(key) ?? {
      projectId: fact.ownerProjectId,
      title: fact.containerTitle ?? fact.ownerProjectId ?? m(msg("Unknown notebook")),
      facts: [],
    };
    group.facts.push(fact);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      // The engine's rows arrive newest first, so the group keeps that order.
      facts: [...group.facts],
    }))
    .sort((left, right) => {
      if (left.projectId === null && right.projectId !== null) return 1;
      if (right.projectId === null && left.projectId !== null) return -1;
      return left.title.localeCompare(right.title);
    });
}

/** `learned in <source> · <date>`, the spec's per-line provenance label. */
export function memoryFactProvenance(fact: MemoryFactView, learnedOn: string): string {
  return `learned in ${fact.sourceLabel} · ${learnedOn}`;
}

export const MEMORY_CATEGORY_ORDER: ReadonlyArray<MemoryCategory> = [
  "about_me",
  "taste",
  "rule",
  "project",
  "person",
  "goal",
];

export function groupFactsByCategory(
  facts: ReadonlyArray<MemoryFactView>,
): ReadonlyArray<{ readonly category: MemoryCategory; readonly facts: MemoryFactView[] }> {
  const buckets = new Map<MemoryCategory, MemoryFactView[]>();
  for (const category of MEMORY_CATEGORY_ORDER) {
    buckets.set(category, []);
  }
  for (const fact of facts) {
    const bucket = buckets.get(fact.category) ?? buckets.get("about_me")!;
    bucket.push(fact);
  }
  return MEMORY_CATEGORY_ORDER.map((category) => ({
    category,
    facts: buckets.get(category) ?? [],
  })).filter((group) => group.facts.length > 0);
}

/** "Jan 12, 2026"-style dates; UTC so a stored instant reads the same everywhere. */
export function memoryLearnedDate(learnedAt: string): string {
  const date = new Date(learnedAt);
  if (Number.isNaN(date.getTime())) return learnedAt;
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}
