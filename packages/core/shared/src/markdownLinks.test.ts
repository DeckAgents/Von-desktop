import { describe, expect, it } from "vite-plus/test";

import { literalMarkdownFileLinkMatches } from "./markdownLinks.js";

describe("literalMarkdownFileLinkMatches", () => {
  it("finds a link whose Windows destination holds spaces and parentheses", () => {
    const text =
      "Here it is: [Trigonometric Ratios.docx](C:\\Users\\me\\Von\\Hi (2)\\Trigonometric Ratios.docx).";
    expect(literalMarkdownFileLinkMatches(text)).toEqual([
      {
        index: 12,
        length: 83,
        label: "Trigonometric Ratios.docx",
        destination: "C:\\Users\\me\\Von\\Hi (2)\\Trigonometric Ratios.docx",
      },
    ]);
  });

  it("finds spaced POSIX destination and angle-wrapped destinations", () => {
    expect(
      literalMarkdownFileLinkMatches("[Report.pdf](/Users/me/My Files/Report.pdf)").map(
        (link) => link.destination,
      ),
    ).toEqual(["/Users/me/My Files/Report.pdf"]);
    expect(
      literalMarkdownFileLinkMatches("[Report.pdf](<C:\\My Files\\Report.pdf>)").map(
        (link) => link.destination,
      ),
    ).toEqual(["C:\\My Files\\Report.pdf"]);
  });

  it("keeps images, escaped brackets, and non-file destinations as text", () => {
    expect(
      literalMarkdownFileLinkMatches(
        "![shot.png](C:\\My Files\\shot.png) \\[x.docx](C:\\My Files\\x.docx) [site](https://example.com/a b)",
      ),
    ).toEqual([]);
  });

  it("keeps prose brackets without a file destination as text", () => {
    expect(literalMarkdownFileLinkMatches("[note](see the docs)")).toEqual([]);
  });
});
