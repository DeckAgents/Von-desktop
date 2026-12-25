import { describe, expect, it } from "vite-plus/test";
import {
  buildContextTreemapTree,
  computeContextUsageBreakdown,
  flattenTreemapLeaves,
  focusMatchesBucket,
  formatContextPercent,
  SMALL_TREEMAP_KEY,
} from "./contextUsagePanel.logic";

describe("contextUsagePanel.logic", () => {
  it("formats tiny and standard percentages accurately", () => {
    expect(formatContextPercent(0)).toBe("0%");
    expect(formatContextPercent(0.05)).toBe("<0.1%");
    expect(formatContextPercent(0.8)).toBe("0.8%");
    expect(formatContextPercent(4.0)).toBe("4%");
    expect(formatContextPercent(53.4)).toBe("53%");
  });

  it("reconciles reported usedTokens with unattributed remainder and computes cache hit", () => {
    const breakdown = computeContextUsageBreakdown({
      visibleTurnItems: [],
      providerTurns: [
        {
          id: "t1" as never,
          runId: "r1" as never,
          ordinal: 1,
          tokenUsage: {
            usedTokens: 69_000,
            maxTokens: 200_000,
            inputTokens: 100_000,
            cachedInputTokens: 86_870,
            updatedAt: "2026-12-25T12:00:00Z",
          },
        },
      ],
      snapshot: {
        usedTokens: 69_000,
        totalProcessedTokens: null,
        maxTokens: 200_000,
        remainingTokens: 131_000,
        usedPercentage: 34.5,
        remainingPercentage: 65.5,
        inputTokens: 100_000,
        cachedInputTokens: 86_870,
        outputTokens: null,
        reasoningOutputTokens: null,
        lastUsedTokens: null,
        lastInputTokens: null,
        lastCachedInputTokens: null,
        lastOutputTokens: null,
        lastReasoningOutputTokens: null,
        toolUses: null,
        durationMs: null,
        compactsAutomatically: true,
        autoCompactThreshold: 170_000,
        cost: null,
        updatedAt: "2026-12-25T12:00:00Z",
      },
      hasProject: true,
      hasTools: true,
    });

    expect(breakdown.totalTokens).toBe(69_000);
    expect(breakdown.maxTokens).toBe(200_000);
    expect(breakdown.usedPercent).toBe(35);
    expect(breakdown.cacheHitPercent).toBeCloseTo(86.87, 2);
    expect(breakdown.sessionTotalTokens + breakdown.setupTotalTokens).toBe(69_000);
    expect(breakdown.hasUnattributedRow).toBe(true);
    expect(breakdown.hasUnattributedTile).toBe(true);
    expect(breakdown.history).toHaveLength(1);
    expect(breakdown.history[0]?.totalTokens).toBe(69_000);
  });

  it("builds a squarified treemap tree covering full normalized bounds and folds small buckets", () => {
    const breakdown = computeContextUsageBreakdown({
      visibleTurnItems: [
        {
          item: {
            id: "cmd-1" as never,
            runId: "r1" as never,
            providerTurnId: "t1" as never,
            type: "command_execution",
            input: "pnpm build",
            output: "x".repeat(40_000),
          } as never,
        },
        {
          item: {
            id: "reason-1" as never,
            runId: "r1" as never,
            providerTurnId: "t1" as never,
            type: "reasoning",
            text: "y".repeat(8_000),
            streaming: false,
          } as never,
        },
      ],
      providerTurns: [],
      snapshot: null,
      hasProject: true,
      hasTools: true,
      hasMcp: true,
    });

    const tree = buildContextTreemapTree(breakdown);
    const leaves = flattenTreemapLeaves(tree);
    expect(leaves.length).toBeGreaterThan(0);
    const totalArea = leaves.reduce((sum, leaf) => sum + leaf.rw * leaf.rh, 0);
    expect(totalArea).toBeCloseTo(1, 3);
    expect(focusMatchesBucket(SMALL_TREEMAP_KEY, "mcp_instructions", breakdown.smallSet)).toBe(
      true,
    );
  });
});
