import type { Element, ElementContent, Root, RootContent, Text } from "hast";

/** Shares `onboarding-char-fade`'s keyframes, so a streamed reply fades in like the survey. */
export const CHAT_MARKDOWN_CHAR_CLASS = "chat-markdown-char-fade";

// Code, math and raw HTML keep their source offsets for their own renderers and are not prose.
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

function wrapTextNode(node: Text): ElementContent[] {
  // Array.from splits on code points, so an emoji's surrogate pair never straddles two spans.
  return Array.from(node.value).map((character) => ({
    type: "element",
    tagName: "span",
    properties: {
      className: [CHAT_MARKDOWN_CHAR_CLASS],
      dataChatMarkdownChar: "",
    },
    children: [{ type: "text", value: character }],
  }));
}

function wrapContent(children: Array<RootContent | ElementContent>): ElementContent[] {
  const wrapped: ElementContent[] = [];
  for (const child of children) {
    if (child.type === "text") {
      wrapped.push(...wrapTextNode(child));
      continue;
    }
    if (child.type === "element") {
      wrapped.push(wrapElement(child));
      continue;
    }
    // Comments and doctypes have nothing to reveal.
    if (child.type === "comment") wrapped.push(child);
  }
  return wrapped;
}

function wrapElement(element: Element): Element {
  if (UNWRAPPED_ELEMENTS.has(element.tagName)) return element;
  const children = wrapContent(element.children);
  return children.length === element.children.length &&
    children.every((child, index) => child === element.children[index])
    ? element
    : { ...element, children };
}

/**
 * Wraps prose graphemes of a streaming block in spans that run the onboarding fade
 * once on mount. React keys spans by tag and order, so appended characters alone
 * animate, and the input tree stays immutable for the parse cache.
 */
export function wrapStreamingCharacters(tree: Root): Root {
  return { ...tree, children: wrapContent(tree.children) };
}
