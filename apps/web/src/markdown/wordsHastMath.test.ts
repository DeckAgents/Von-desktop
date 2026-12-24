import type { Element, Root } from "hast";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { wordsHast } from "./wordsHast";
import { renderHastWithIslands } from "../components/chat/markdown/markdownIslands";
import {
  CHAT_MARKDOWN_CHAR_CLASS,
  wrapStreamingCharacters,
} from "../components/chat/markdown/markdownStreamingChars";

const OPTIONS = {
  math: true,
  breaks: false,
  escapeHtml: true,
  insights: false,
  extensions: {},
} as const;

function mathSpans(root: Root): Element[] {
  const spans: Element[] = [];
  const visit = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (child.properties.dataMarkdownMath !== undefined) spans.push(child);
      else visit(child);
    }
  };
  visit(root);
  return spans;
}

describe("math in chat Markdown", () => {
  it("typesets dollar and TeX-delimiter formulas as an SVG", () => {
    for (const text of ["inline $x^2$ end", "inline \\(x^2\\) end", "$$x^2$$", "\\[x^2\\]"]) {
      const spans = mathSpans(wordsHast(text, OPTIONS));
      expect(spans, text).toHaveLength(1);
      expect(spans[0]?.children[0]?.type === "element" && spans[0].children[0].tagName, text).toBe(
        "svg",
      );
    }
  });

  it("keeps a streaming formula intact while wrapping its prose", () => {
    const wrapped = wrapStreamingCharacters(wordsHast("Here is $x^2$ ok", OPTIONS));
    const spans = mathSpans(wrapped);

    expect(spans).toHaveLength(1);
    expect(spans[0]?.children[0]?.type === "element" && spans[0].children[0].tagName).toBe("svg");
    expect(
      wrapped.children
        .flatMap((child) => (child.type === "element" ? child.children : []))
        .some(
          (child) =>
            child.type === "element" &&
            Array.isArray(child.properties.className) &&
            child.properties.className.includes(CHAT_MARKDOWN_CHAR_CLASS),
        ),
    ).toBe(true);
  });

  it("leaves the formula unwrapped for copy and selection", () => {
    const wrapped = wrapStreamingCharacters(wordsHast("$x^2$", OPTIONS));
    const [span] = mathSpans(wrapped);

    expect(span?.properties.dataMarkdownCopy).toBe("\\(x^2\\)");
    expect(JSON.stringify(span)).not.toContain(CHAT_MARKDOWN_CHAR_CLASS);
  });

  it("keeps the formula when a finished block renders as static HTML", () => {
    const tree = wordsHast("Here is $x^2$.", OPTIONS);
    const html = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        renderHastWithIslands(tree, {
          components: {},
          isIsland: () => false,
          staticElement: (node) => node,
          variant: "",
        }),
      ),
    );

    expect(html).toContain("data-markdown-math");
    expect(html).toContain("<svg");
    expect(html).not.toContain(CHAT_MARKDOWN_CHAR_CLASS);
  });
});
