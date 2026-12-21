import { describe, expect, it } from "vite-plus/test";
import {
  buildUnifiedDiffFromOldNew,
  detectCodeLanguage,
  extractArgFilePath,
  needsCssRuleWrapper,
  parseNumberedCodeOutput,
  resolveSnippetLanguage,
} from "./workLogCode";

describe("detectCodeLanguage", () => {
  it("maps common extensions and strips line suffixes", () => {
    expect(detectCodeLanguage("apps/web/src/App.tsx:42")).toBe("tsx");
    expect(detectCodeLanguage("server/auth.ts")).toBe("typescript");
    expect(detectCodeLanguage("styles/index.css")).toBe("css");
    expect(detectCodeLanguage("scripts/run.py")).toBe("python");
    expect(detectCodeLanguage("Dockerfile")).toBe("dockerfile");
    expect(detectCodeLanguage("README.unknown")).toBe("text");
  });
});

describe("extractArgFilePath", () => {
  it("finds file path arguments across provider naming styles", () => {
    expect(
      extractArgFilePath([
        ["Path", "D:/Von desktop/apps/web/src/App.tsx"],
        ["StartLine", "1"],
      ]),
    ).toBe("D:/Von desktop/apps/web/src/App.tsx");
    expect(extractArgFilePath([["query", "foo"]])).toBeUndefined();
  });
});

describe("parseNumberedCodeOutput", () => {
  it("extracts arrow/tab line numbers into a gutter", () => {
    const parsed = parseNumberedCodeOutput("  10→const a = 1;\n  11→const b = 2;\n");
    expect(parsed.lineNumbers).toEqual([10, 11]);
    expect(parsed.code).toBe("const a = 1;\nconst b = 2;");
  });

  it("extracts colon-space line numbers", () => {
    const parsed = parseNumberedCodeOutput("1: export const x = true;\n2: export const y = false;");
    expect(parsed.lineNumbers).toEqual([1, 2]);
    expect(parsed.code).toBe("export const x = true;\nexport const y = false;");
  });

  it("leaves plain code untouched", () => {
    const parsed = parseNumberedCodeOutput("const a = 1;\nconst b = 2;");
    expect(parsed.lineNumbers).toBeNull();
    expect(parsed.code).toBe("const a = 1;\nconst b = 2;");
  });

  it("handles blank numbered lines and extra indentation", () => {
    const parsed = parseNumberedCodeOutput(
      "1187:     height: 260px;\n1188:\n1189: .radar-polygon {\n1190:     stroke-width: 2;\n1191: }",
    );
    expect(parsed.lineNumbers).toEqual([1187, 1188, 1189, 1190, 1191]);
    expect(parsed.code).toBe("    height: 260px;\n\n.radar-polygon {\n    stroke-width: 2;\n}");
  });
});

describe("resolveSnippetLanguage", () => {
  it("detects CSS snippets read out of .html files", () => {
    const cssSlice =
      ".radar-polygon {\n  fill: rgba(184, 90, 50, 0.22);\n  stroke: var(--accent-copper);\n  padding-top: 16px;\n}";
    expect(resolveSnippetLanguage("html", cssSlice)).toBe("css");
  });

  it("keeps HTML highlighting when tags are present", () => {
    expect(resolveSnippetLanguage("html", '<div class="card">Hello</div>')).toBe("html");
  });

  it("detects JS snippets read out of .html files", () => {
    expect(
      resolveSnippetLanguage("html", "const el = document.querySelector('.btn');\nreturn el;"),
    ).toBe("javascript");
  });
});

describe("needsCssRuleWrapper", () => {
  it("wraps mid-rule CSS slices that close before opening", () => {
    expect(needsCssRuleWrapper("css", "  height: 260px;\n}\n.foo { color: red; }")).toBe(true);
    expect(needsCssRuleWrapper("css", "  display: grid;\n  gap: 12px;")).toBe(true);
  });

  it("does not wrap complete CSS rules or non-CSS languages", () => {
    expect(needsCssRuleWrapper("css", ".foo { color: red; }")).toBe(false);
    expect(needsCssRuleWrapper("typescript", "const x = { a: 1 };")).toBe(false);
  });
});

describe("buildUnifiedDiffFromOldNew", () => {
  it("builds a compact unified diff with context lines", () => {
    const diff = buildUnifiedDiffFromOldNew(
      "src/example.ts",
      "a\nb\nc\nd\ne",
      "a\nb\nC_UPDATED\nd\ne",
    );
    expect(diff).toContain("--- a/src/example.ts");
    expect(diff).toContain("+++ b/src/example.ts");
    expect(diff).toContain("-c");
    expect(diff).toContain("+C_UPDATED");
    expect(diff).toContain(" b");
    expect(diff).toContain(" d");
  });

  it("returns null when old and new strings match", () => {
    expect(buildUnifiedDiffFromOldNew("src/a.ts", "same", "same")).toBeNull();
  });
});
