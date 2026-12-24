import { describe, expect, it } from "vite-plus/test";
import {
  assembleCacheFriendlyPrompt,
  assembleCacheFriendlyPromptContext,
  PROMPT_CONTEXT_SECTION_ORDER,
} from "./promptContextOrder.js";

describe("promptContextOrder", () => {
  it("orders stable sections before volatile conversation and new message", () => {
    expect(PROMPT_CONTEXT_SECTION_ORDER).toEqual([
      "system",
      "tools",
      "projectSummary",
      "memory",
      "stableFiles",
      "conversation",
      "newMessage",
    ]);

    const prompt = assembleCacheFriendlyPrompt({
      conversation: ["History turn 1", "Restart note"],
      newMessage: "Fix the bug",
      memory: ["Project memory", "Chat memory"],
      system: "System persona",
      stableFiles: "README.md",
      tools: "Tool list",
      projectSummary: "Monorepo summary",
    });

    const indices = [
      prompt.indexOf("System persona"),
      prompt.indexOf("Tool list"),
      prompt.indexOf("Monorepo summary"),
      prompt.indexOf("Project memory"),
      prompt.indexOf("Chat memory"),
      prompt.indexOf("README.md"),
      prompt.indexOf("History turn 1"),
      prompt.indexOf("Restart note"),
      prompt.indexOf("User message:\nFix the bug"),
    ];
    for (let i = 1; i < indices.length; i += 1) {
      expect(indices[i]).toBeGreaterThan(indices[i - 1]!);
    }
  });

  it("omits empty sections cleanly", () => {
    expect(
      assembleCacheFriendlyPromptContext({
        system: "",
        memory: [undefined, "", "Mem A", null],
        conversation: "Conv B",
      }),
    ).toBe("Mem A\n\nConv B");
  });
});
