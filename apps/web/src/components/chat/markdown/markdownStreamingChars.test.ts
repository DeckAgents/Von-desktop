import type { Element, Root, Text } from "hast";
import { describe, expect, it } from "vite-plus/test";

import { CHAT_MARKDOWN_CHAR_CLASS, wrapStreamingCharacters } from "./markdownStreamingChars";

function paragraph(value: string): Element {
  return {
    type: "element",
    tagName: "p",
    properties: {},
    children: [{ type: "text", value }],
  };
}

function tree(...children: Root["children"]): Root {
  return { type: "root", children };
}

describe("wrapStreamingCharacters", () => {
  it("wraps each prose character in a fading span", () => {
    const wrapped = wrapStreamingCharacters(tree(paragraph("hi")));
    const first = wrapped.children[0];
    const spans = first?.type === "element" ? first.children : [];

    expect(spans).toHaveLength(2);
    expect(spans).toEqual([
      {
        type: "element",
        tagName: "span",
        properties: { className: [CHAT_MARKDOWN_CHAR_CLASS], dataChatMarkdownChar: "" },
        children: [{ type: "text", value: "h" }],
      },
      {
        type: "element",
        tagName: "span",
        properties: { className: [CHAT_MARKDOWN_CHAR_CLASS], dataChatMarkdownChar: "" },
        children: [{ type: "text", value: "i" }],
      },
    ]);
  });

  it("keeps an emoji's surrogate pair in one span", () => {
    const wrapped = wrapStreamingCharacters(tree(paragraph("a😀")));
    const first = wrapped.children[0];
    const spans = first?.type === "element" ? first.children : [];
    const characters = spans.flatMap((span) =>
      span.type === "element"
        ? span.children.flatMap((child) => (child.type === "text" ? [child.value] : []))
        : [],
    );

    expect(characters).toEqual(["a", "😀"]);
  });

  it("leaves code untouched for its own renderer", () => {
    const code: Element = {
      type: "element",
      tagName: "pre",
      properties: {},
      children: [
        {
          type: "element",
          tagName: "code",
          properties: { className: ["language-ts"] },
          children: [{ type: "text", value: "const x = 1;" }],
        },
      ],
    };
    const original = tree(paragraph("see"), code);

    expect(wrapStreamingCharacters(original).children[1]).toBe(code);
  });

  it("does not mutate the cached tree", () => {
    const text: Text = { type: "text", value: "hi" };
    const original = tree({ type: "element", tagName: "p", properties: {}, children: [text] });

    wrapStreamingCharacters(original);

    expect(original.children[0]).toMatchObject({
      children: [{ type: "text", value: "hi" }],
    });
  });
});
