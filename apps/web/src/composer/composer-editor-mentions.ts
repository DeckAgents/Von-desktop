import { collectComposerModelMentions } from "@deckcode/client-runtime/composer-model-mentions";
import type { AssistantCitation } from "@deckcode/contracts";
import { collectAssistantCitations } from "@deckcode/shared/assistantCitations";
import { collectComposerContextReferences } from "@deckcode/shared/composerContextReferences";
import {
  collectComposerInlineTokens,
  composerMathRanges,
  type ComposerInlineToken,
} from "@deckcode/shared/composerInlineTokens";
import { markdownMathRanges } from "~/markdown/wordsHast";

export type ComposerPromptSegment =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "mention";
      path: string;
      source: string;
    }
  | {
      type: "skill";
      name: string;
      source: string;
    }
  | {
      type: "model";
      instanceId: string;
      model: string;
      source: string;
    }
  | {
      type: "slash-command";
      command: string;
      source: string;
    }
  | {
      type: "connector";
      name: string;
      source: string;
    }
  | {
      type: "citation";
      citation: AssistantCitation;
      source: string;
    }
  | {
      type: "context-reference";
      kind: string;
      contextId: string;
      label: string;
      source: string;
    };

function rangeIncludesIndex(start: number, end: number, index: number): boolean {
  return start <= index && index < end;
}

function pushTextSegment(segments: ComposerPromptSegment[], text: string): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === "text") {
    last.text += text;
    return;
  }
  segments.push({ type: "text", text });
}

function forEachPromptTextSlice(
  prompt: string,
  visitor: (text: string, promptOffset: number) => boolean | void,
): boolean {
  return prompt.length > 0 && visitor(prompt, 0) === true;
}

function forEachMentionMatch(
  prompt: string,
  visitor: (
    match: Extract<ComposerInlineToken, { type: "mention" }>,
    promptOffset: number,
  ) => boolean | void,
): boolean {
  return forEachPromptTextSlice(prompt, (text, promptOffset) => {
    for (const match of collectComposerPromptInlineTokens(text)) {
      if (match.type !== "mention") {
        continue;
      }
      if (visitor(match, promptOffset) === true) {
        return true;
      }
    }
    return false;
  });
}

// Like `$skill`, a typed reference waits for whitespace so `gpt-6` cannot chip while typing `gpt-6.1`.
function collectModelTokens(text: string, inlineTokens: ReadonlyArray<ComposerInlineToken>) {
  const mentions = collectComposerModelMentions(text).filter((mention) =>
    /\s/.test(text[mention.end] ?? ""),
  );
  if (mentions.length === 0) return [];
  const taken = [...inlineTokens, ...composerMathRanges(text, markdownMathRanges)];
  return mentions
    .filter(
      (mention) => !taken.some((range) => mention.start < range.end && mention.end > range.start),
    )
    .map((mention) => ({ ...mention, type: "model" as const }));
}

function collectSlashCommandTokens(
  text: string,
  taken: ReadonlyArray<{ start: number; end: number }>,
) {
  const match = /^\/([a-zA-Z0-9:_-]+)(?=\s)/.exec(text);
  if (!match) return [];
  const command = match[1]!;
  const start = 0;
  const end = match[0].length;
  if (taken.some((range) => start < range.end && end > range.start)) {
    return [];
  }
  return [{ type: "slash-command" as const, command, source: match[0], start, end }];
}

function collectConnectorTokens(
  text: string,
  taken: ReadonlyArray<{ start: number; end: number }>,
) {
  const tokens: Array<{
    type: "connector";
    name: string;
    source: string;
    start: number;
    end: number;
  }> = [];
  const pattern = /(?:^|(?<=\s))(Use ([^:\n]+):)(?=\s)/g;
  for (const match of text.matchAll(pattern)) {
    const source = match[1]!;
    const name = match[2]!.trim();
    const start = match.index ?? 0;
    const end = start + source.length;
    if (!name) continue;
    if (taken.some((range) => start < range.end && end > range.start)) continue;
    tokens.push({ type: "connector", name, source, start, end });
  }
  return tokens;
}

export function collectComposerPromptInlineTokens(text: string) {
  const inlineTokens = collectComposerInlineTokens(text, { findMath: markdownMathRanges });
  const models = collectModelTokens(text, inlineTokens);
  const baseTaken = [...inlineTokens, ...models, ...composerMathRanges(text, markdownMathRanges)];
  const slashCommands = collectSlashCommandTokens(text, baseTaken);
  const connectors = collectConnectorTokens(text, [...baseTaken, ...slashCommands]);
  const tokens =
    models.length === 0 && slashCommands.length === 0 && connectors.length === 0
      ? inlineTokens
      : [...inlineTokens, ...models, ...slashCommands, ...connectors].sort(
          (left, right) => left.start - right.start,
        );
  const citations = collectAssistantCitations(text);
  const references = collectComposerContextReferences(text);
  if (citations.length === 0 && references.length === 0) return tokens;

  // An unfinished @ mention can otherwise consume the start of a link label.
  const links = [
    ...citations.map((match) => ({ ...match, type: "citation" as const })),
    ...references.map((match) => ({ ...match, type: "context-reference" as const })),
  ];
  return [
    ...tokens.filter(
      (token) => !links.some((link) => token.start < link.end && token.end > link.start),
    ),
    ...links,
  ].sort((left, right) => left.start - right.start);
}

function splitPromptTextIntoComposerSegments(text: string): ComposerPromptSegment[] {
  const segments: ComposerPromptSegment[] = [];
  if (!text) {
    return segments;
  }

  const tokenMatches = collectComposerPromptInlineTokens(text);
  let cursor = 0;
  for (const match of tokenMatches) {
    if (match.start < cursor) {
      continue;
    }

    if (match.start > cursor) {
      pushTextSegment(segments, text.slice(cursor, match.start));
    }

    if (match.type === "citation") {
      segments.push({ type: "citation", citation: match.citation, source: match.source });
    } else if (match.type === "context-reference") {
      segments.push({
        type: "context-reference",
        kind: match.kind,
        contextId: match.contextId,
        label: match.label,
        source: match.source,
      });
    } else if (match.type === "mention") {
      segments.push({
        type: "mention",
        path: match.value,
        source: match.source,
      });
    } else if (match.type === "model") {
      segments.push({
        type: "model",
        instanceId: match.instanceId,
        model: match.model,
        source: match.source,
      });
    } else if (match.type === "slash-command") {
      segments.push({
        type: "slash-command",
        command: match.command,
        source: match.source,
      });
    } else if (match.type === "connector") {
      segments.push({
        type: "connector",
        name: match.name,
        source: match.source,
      });
    } else {
      segments.push({ type: "skill", name: match.value, source: match.source });
    }

    cursor = match.end;
  }

  if (cursor < text.length) {
    pushTextSegment(segments, text.slice(cursor));
  }

  return segments;
}

export function selectionTouchesMentionBoundary(
  prompt: string,
  start: number,
  end: number,
): boolean {
  if (!prompt || start >= end) {
    return false;
  }

  return forEachMentionMatch(prompt, (match, promptOffset) => {
    const mentionStart = promptOffset + match.start;
    const mentionEnd = promptOffset + match.end;
    const beforeMentionIndex = mentionStart - 1;
    const afterMentionIndex = mentionEnd;

    if (
      beforeMentionIndex >= 0 &&
      /\s/.test(prompt[beforeMentionIndex] ?? "") &&
      rangeIncludesIndex(start, end, beforeMentionIndex)
    ) {
      return true;
    }

    if (
      afterMentionIndex < prompt.length &&
      /\s/.test(prompt[afterMentionIndex] ?? "") &&
      rangeIncludesIndex(start, end, afterMentionIndex)
    ) {
      return true;
    }
    return false;
  });
}

export function splitPromptIntoComposerSegments(prompt: string): ComposerPromptSegment[] {
  return splitPromptTextIntoComposerSegments(prompt);
}
