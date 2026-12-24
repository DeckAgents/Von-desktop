import { describe, expect, it } from "vite-plus/test";
import { buildIssueBranchName, parseBranchIssueRefs } from "./branchLinkParser.js";

describe("branchLinkParser", () => {
  it("parses numeric issue IDs from fix/123-title and feat/456", () => {
    expect(parseBranchIssueRefs("fix/123-title")).toEqual({
      trackerKeys: [],
      numericIds: ["123"],
      allKeys: ["123"],
    });
    expect(parseBranchIssueRefs("feat/456")).toEqual({
      trackerKeys: [],
      numericIds: ["456"],
      allKeys: ["456"],
    });
  });

  it("parses tracker keys like feat/ABC-123 and ABC-123-login", () => {
    expect(parseBranchIssueRefs("feat/ABC-123-add-login")).toEqual({
      trackerKeys: ["ABC-123"],
      numericIds: [],
      allKeys: ["ABC-123"],
    });
    expect(parseBranchIssueRefs("ENG-42")).toEqual({
      trackerKeys: ["ENG-42"],
      numericIds: [],
      allKeys: ["ENG-42"],
    });
  });

  it("returns empty refs for non-matching branches and version tags", () => {
    expect(parseBranchIssueRefs("main").allKeys).toEqual([]);
    expect(parseBranchIssueRefs("chore/update-deps").allKeys).toEqual([]);
    expect(parseBranchIssueRefs("release/v1.2.3").allKeys).toEqual([]);
  });

  it("builds git-safe branch names from issue keys and titles", () => {
    expect(buildIssueBranchName("ABC-123", "Add dark mode toggle")).toBe(
      "feat/ABC-123-add-dark-mode-toggle",
    );
    expect(buildIssueBranchName("#42", "Fix crash on startup")).toBe("fix/42-fix-crash-on-startup");
  });
});
