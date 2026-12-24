export type PromptContextSectionValue =
  | string
  | ReadonlyArray<string | undefined | null>
  | undefined
  | null;

export interface PromptContextSections {
  readonly system?: PromptContextSectionValue;
  readonly tools?: PromptContextSectionValue;
  readonly projectSummary?: PromptContextSectionValue;
  readonly memory?: PromptContextSectionValue;
  readonly stableFiles?: PromptContextSectionValue;
  readonly conversation?: PromptContextSectionValue;
  readonly newMessage?: string | undefined | null;
}

/**
 * Canonical cache-friendly prompt section ordering:
 * stable prefix first, volatile conversation and new user message last.
 */
export const PROMPT_CONTEXT_SECTION_ORDER = [
  "system",
  "tools",
  "projectSummary",
  "memory",
  "stableFiles",
  "conversation",
  "newMessage",
] as const;

function normalizeSection(value: PromptContextSectionValue): ReadonlyArray<string> {
  if (value === undefined || value === null) return [];
  if (typeof value === "string") {
    return value === "" ? [] : [value];
  }
  return value.filter((part): part is string => typeof part === "string" && part !== "");
}

/**
 * Assemble all non-message context sections in cache-friendly order
 * (`system`, `tools`, `projectSummary`, `memory`, `stableFiles`, `conversation`).
 */
export function assembleCacheFriendlyPromptContext(
  sections: Omit<PromptContextSections, "newMessage">,
): string {
  const orderedKeys: ReadonlyArray<
    Exclude<(typeof PROMPT_CONTEXT_SECTION_ORDER)[number], "newMessage">
  > = ["system", "tools", "projectSummary", "memory", "stableFiles", "conversation"];
  const parts: Array<string> = [];
  for (const key of orderedKeys) {
    parts.push(...normalizeSection(sections[key]));
  }
  return parts.join("\n\n");
}

/**
 * Assemble the full prompt with cache-friendly prefix ordering and the volatile new message last.
 */
export function assembleCacheFriendlyPrompt(sections: PromptContextSections): string {
  const context = assembleCacheFriendlyPromptContext(sections);
  const newMessage = sections.newMessage ?? "";
  if (context === "") return newMessage;
  if (newMessage === "") return context;
  return `${context}\n\nUser message:\n${newMessage}`;
}
