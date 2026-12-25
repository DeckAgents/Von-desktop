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

interface WrapCursor {
  offset: number;
  readonly skipBefore: number;
}

function wrapTextNode(node: Text, cursor: WrapCursor): ElementContent[] {
  const value = node.value;
  if (value.length === 0) return [];
  const out: ElementContent[] = [];
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(value)) !== null) {
    const token = match[0];
    const tokenEnd = cursor.offset + token.length;
    cursor.offset = tokenEnd;
    if (token.trim().length === 0) {
      out.push({ type: "text", value: token });
      continue;
    }
    const settled = tokenEnd <= cursor.skipBefore;
    out.push({
      type: "element",
      tagName: "span",
      properties: settled
        ? { [OC_STREAM_WORD_DATA_PROP]: "" }
        : { [OC_STREAM_WORD_DATA_PROP]: "", className: [OC_STREAM_WORD_CLASS] },
      children: [{ type: "text", value: token }],
    });
  }
  return out;
}

function wrapContent(
  children: Array<RootContent | ElementContent>,
  cursor: WrapCursor,
): ElementContent[] {
  const wrapped: ElementContent[] = [];
  for (const child of children) {
    if (child.type === "text") {
      wrapped.push(...wrapTextNode(child, cursor));
      continue;
    }
    if (child.type === "element") {
      wrapped.push(wrapElement(child, cursor));
      continue;
    }
    if (child.type === "comment") {
      wrapped.push(child);
    }
  }
  return wrapped;
}

function wrapElement(element: Element, cursor: WrapCursor): Element {
  if (UNWRAPPED_ELEMENTS.has(element.tagName)) {
    return element;
  }
  const children = wrapContent(element.children, cursor);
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
 * 1:1 port of OpenCode's per-word ink fade (`experiments.rs:17`, `WORD_FADE_S = 0.18s`):
 * wraps prose words of the active streaming block without mutating the cached parse tree.
 */
export function wrapStreamingWords(tree: Root, skipBefore = 0): Root {
  const cursor: WrapCursor = { offset: 0, skipBefore: Math.max(0, skipBefore) };
  return { ...tree, children: wrapContent(tree.children, cursor) };
}
