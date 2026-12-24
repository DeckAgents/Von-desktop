import { describe, expect, it } from "vite-plus/test";
import { computeContextEstimate, contextUsageTone } from "./composerContextEstimate.logic";

describe("composerContextEstimate.logic", () => {
  it("returns unknown tone and null percent when maxTokens is unknown", () => {
    const estimate = computeContextEstimate({
      reportedUsedTokens: null,
      reportedMaxTokens: null,
      promptChars: 400,
      messageCount: 2,
      attachedImageCount: 0,
      attachedFilesBytes: [],
      mentionedCount: 0,
      hasProject: true,
      memoryFactCount: 3,
      hasTools: true,
    });
    expect(estimate.maxTokens).toBeNull();
    expect(estimate.percent).toBeNull();
    expect(estimate.tone).toBe("unknown");
    expect(estimate.estimated).toBe(true);
  });

  it("computes tone thresholds accurately (<60 low, >=60 warning, >=85 high)", () => {
    expect(contextUsageTone(null)).toBe("unknown");
    expect(contextUsageTone(0)).toBe("low");
    expect(contextUsageTone(59)).toBe("low");
    expect(contextUsageTone(60)).toBe("warning");
    expect(contextUsageTone(84)).toBe("warning");
    expect(contextUsageTone(85)).toBe("high");
    expect(contextUsageTone(100)).toBe("high");
  });

  it("marks attached_files and mentioned_files removable only when count > 0", () => {
    const withItems = computeContextEstimate({
      reportedUsedTokens: 10_000,
      reportedMaxTokens: 200_000,
      promptChars: 200,
      messageCount: 4,
      attachedImageCount: 1,
      attachedFilesBytes: [2_000],
      mentionedCount: 2,
      hasProject: true,
      memoryFactCount: 4,
      hasTools: true,
    });
    const attached = withItems.categories.find((c) => c.id === "attached_files");
    const mentioned = withItems.categories.find((c) => c.id === "mentioned_files");
    const memory = withItems.categories.find((c) => c.id === "project_memory");
    expect(attached?.removable).toBe(true);
    expect(attached?.count).toBe(2);
    expect(mentioned?.removable).toBe(true);
    expect(mentioned?.count).toBe(2);
    expect(memory?.removable).toBe(false);

    const withoutItems = computeContextEstimate({
      reportedUsedTokens: 10_000,
      reportedMaxTokens: 200_000,
      promptChars: 200,
      messageCount: 4,
      attachedImageCount: 0,
      attachedFilesBytes: [],
      mentionedCount: 0,
      hasProject: false,
      memoryFactCount: 0,
      hasTools: false,
    });
    expect(withoutItems.categories.find((c) => c.id === "attached_files")?.removable).toBe(false);
    expect(withoutItems.categories.find((c) => c.id === "mentioned_files")?.removable).toBe(false);
    expect(withoutItems.totalTokens).toBeLessThan(withItems.totalTokens);
  });
});
