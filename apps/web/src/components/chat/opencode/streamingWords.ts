import type { Element, ElementContent, Root, RootContent, Text } from "hast";

export const OC_STREAM_WORD_CLASS = "oc-stream-word";
export const OC_STREAM_WORD_DATA_PROP = "dataOcStreamWord";

// Code, math, and raw HTML preserve exact text layout and skip word-level ink fading.
const UNWRAPPED_ELEMENTS = new Set([
  "code",
  "kbd",
  "math",
  "pre",
  "samp",
  "script",
  "style",
  "svg",
  "textarea",
]);

const TOKEN_RE = /\S+|\s+/g;

export interface WordBirthEntry {
  readonly birth: number;
  readonly end: number;
}

export interface WrapStreamingWordsOptions {
  /**
   * When true, settled words (offset <= skipBefore) stay as plain merged text instead
   * of `<span dataOcStreamWord>` elements, eliminating React-island & DOM churn on long
   * streaming blocks while preserving the exact per-word fade for active words.
   */
  readonly omitSettledSpans?: boolean;
  /**
   * Optional per-block word birth timestamps (`tokenStart -> { birth, end }`) used
   * together with `omitSettledSpans` so words whose fade animation has finished fold
   * cleanly back into plain text, leaving only the few words currently mid-fade as
   * keyed spans.
   */
  readonly wordBirths?: Map<number, WordBirthEntry>;
  readonly nowMs?: number;
  /** Minimum age (ms) after which a word span folds back into plain text (> 180ms fade). */
  readonly settleAgeMs?: number;
}

interface WrapCursor {
  offset: number;
  readonly skipBefore: number;
  readonly omitSettledSpans: boolean;
  readonly wordBirths: Map<number, WordBirthEntry> | undefined;
  readonly nowMs: number;
  readonly settleAgeMs: number;
}

function appendText(out: ElementContent[], value: string): void {
  if (value.length === 0) return;
  const last = out.at(-1);
  if (last && last.type === "text") {
    last.value += value;
  } else {
    out.push({ type: "text", value });
  }
}

function isWordFading(tokenStart: number, tokenEnd: number, cursor: WrapCursor): boolean {
  if (tokenEnd <= cursor.skipBefore) return false;
  const births = cursor.wordBirths;
  if (!births) return true;
  const entry = births.get(tokenStart);
  if (entry === undefined) {
    births.set(tokenStart, { birth: cursor.nowMs, end: tokenEnd });
    return true;
  }
  return cursor.nowMs - entry.birth < cursor.settleAgeMs;
}

function wrapTextNode(node: Text, cursor: WrapCursor): ElementContent[] {
  const value = node.value;
  if (value.length === 0) return [];
  const startOffset = cursor.offset;
  const endOffset = startOffset + value.length;

  // Fast path: the entire text node is already settled; skip regex tokenization completely.
  if (cursor.omitSettledSpans && endOffset <= cursor.skipBefore) {
    cursor.offset = endOffset;
    return [node];
  }

  const out: ElementContent[] = [];
  let changed = false;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(value)) !== null) {
    const token = match[0];
    const tokenStart = cursor.offset;
    const tokenEnd = tokenStart + token.length;
    cursor.offset = tokenEnd;
    if (token.trim().length === 0) {
      if (cursor.omitSettledSpans) appendText(out, token);
      else out.push({ type: "text", value: token });
      continue;
    }
    const fading = isWordFading(tokenStart, tokenEnd, cursor);
    if (!fading && cursor.omitSettledSpans) {
      appendText(out, token);
      continue;
    }
    changed = true;
    const settled = !fading;
    out.push({
      type: "element",
      tagName: "span",
      properties: settled
        ? { [OC_STREAM_WORD_DATA_PROP]: "" }
        : {
            [OC_STREAM_WORD_DATA_PROP]: cursor.omitSettledSpans ? String(tokenStart) : "",
            className: [OC_STREAM_WORD_CLASS],
          },
      children: [{ type: "text", value: token }],
    });
  }
  // If nothing in this text node needed a fading span, preserve the original AST node identity.
  if (cursor.omitSettledSpans && !changed) {
    return [node];
  }
  return out;
}

function wrapContent(
  children: Array<RootContent | ElementContent>,
  cursor: WrapCursor,
): { children: ElementContent[]; changed: boolean } {
  let changed = false;
  const wrapped: ElementContent[] = [];
  for (const child of children) {
    if (child.type === "text") {
      const next = wrapTextNode(child, cursor);
      if (next.length === 1 && next[0] === child) {
        wrapped.push(child);
      } else {
        changed = true;
        wrapped.push(...next);
      }
      continue;
    }
    if (child.type === "element") {
      const next = wrapElement(child, cursor);
      if (next !== child) changed = true;
      wrapped.push(next);
      continue;
    }
    if (child.type === "comment") {
      wrapped.push(child);
    }
  }
  return { children: changed ? wrapped : (children as ElementContent[]), changed };
}

function wrapElement(element: Element, cursor: WrapCursor): Element {
  if (UNWRAPPED_ELEMENTS.has(element.tagName)) {
    return element;
  }
  const { children, changed } = wrapContent(element.children, cursor);
  if (!changed && cursor.omitSettledSpans) return element;
  return { ...element, children };
}

function countProseContent(children: Array<RootContent | ElementContent>): number {
  let total = 0;
  for (const child of children) {
    if (child.type === "text") {
      total += child.value.length;
    } else if (child.type === "element" && !UNWRAPPED_ELEMENTS.has(child.tagName)) {
      total += countProseContent(child.children);
    }
  }
  return total;
}

/** Counts prose characters in the same traversal order as `wrapStreamingWords`. */
export function countProseChars(tree: Root): number {
  return countProseContent(tree.children);
}

/**
 * Prunes settled word birth entries and advances the contiguous `settledThrough` offset
 * so expired words never get re-treated as newly arrived (which would replay their fade).
 */
export function pruneWordBirths(
  births: Map<number, WordBirthEntry>,
  nowMs: number,
  settleAgeMs: number,
  currentSettledThrough = 0,
): number {
  let minActiveStart = Number.POSITIVE_INFINITY;
  for (const [offset, entry] of births) {
    if (nowMs - entry.birth >= settleAgeMs) continue;
    if (offset < minActiveStart) minActiveStart = offset;
  }
  let nextSettled = currentSettledThrough;
  for (const [offset, entry] of births) {
    if (nowMs - entry.birth < settleAgeMs) continue;
    // Only delete & advance when this expired word ends at or before every still-fading word.
    if (entry.end <= minActiveStart) {
      births.delete(offset);
      if (entry.end > nextSettled) nextSettled = entry.end;
    }
  }
  return nextSettled;
}

/**
 * 1:1 port of OpenCode's per-word ink fade (`experiments.rs:17`, `WORD_FADE_S = 0.18s`):
 * wraps prose words of the active streaming block without mutating the cached parse tree.
 * Pass `options.omitSettledSpans = true` during live rendering to keep settled prose as
 * plain merged text (preserving static HTML caching and O(delta) React reconciliation).
 */
export function wrapStreamingWords(
  tree: Root,
  skipBefore = 0,
  options?: WrapStreamingWordsOptions,
): Root {
  const omitSettledSpans = options?.omitSettledSpans === true;
  const cursor: WrapCursor = {
    offset: 0,
    skipBefore: Math.max(0, skipBefore),
    omitSettledSpans,
    wordBirths: options?.wordBirths,
    nowMs: options?.nowMs ?? 0,
    settleAgeMs: options?.settleAgeMs ?? 260,
  };
  const { children, changed } = wrapContent(tree.children, cursor);
  if (!changed && omitSettledSpans) return tree;
  return { ...tree, children };
}
