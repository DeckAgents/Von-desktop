import { MessageId, RunId, ThreadId, TurnItemId } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { TimelineEntry } from "../../../utils/session-logic";
import { deriveMessagesTimelineRows } from "./MessagesTimeline.logic";

const runId = RunId.make("run-1");
const threadId = ThreadId.make("thread-1");

function userMessageEntry(id: string, createdAt: string): TimelineEntry {
  return {
    id,
    kind: "message",
    createdAt,
    message: {
      id: MessageId.make(id),
      role: "user",
      text: "Check imports",
      createdAt,
      updatedAt: createdAt,
      streaming: false,
      runId,
    },
  };
}

function workToolEntry(id: string, createdAt: string, label: string): TimelineEntry {
  return {
    id,
    kind: "work",
    createdAt,
    entry: {
      id,
      createdAt,
      label,
      tone: "tool",
      itemType: "command_execution",
      toolLifecycleStatus: "completed",
      command: label,
      runId,
    },
  };
}

function workThinkingEntry(id: string, createdAt: string, label: string): TimelineEntry {
  return {
    id,
    kind: "work",
    createdAt,
    entry: {
      id,
      createdAt,
      label,
      tone: "thinking",
      itemType: "reasoning",
      runId,
    },
  };
}

function workErrorEntry(
  id: string,
  createdAt: string,
  failureClass: "usage_limit" | "provider_error",
  message: string,
): TimelineEntry {
  const itemId = TurnItemId.make(id);
  return {
    id,
    kind: "work",
    createdAt,
    entry: {
      id,
      createdAt,
      label: failureClass === "usage_limit" ? "Usage limit reached" : "Provider error",
      detail: message,
      tone: "error",
      itemType: "error",
      toolLifecycleStatus: "failed",
      runId,
      projectedItem: {
        position: 10,
        visibility: "local",
        sourceThreadId: threadId,
        sourceItemId: itemId,
        item: {
          id: itemId,
          threadId,
          runId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 10,
          status: "failed",
          title: failureClass === "usage_limit" ? "Usage limit reached" : "Provider error",
          startedAt: createdAt as never,
          completedAt: createdAt as never,
          updatedAt: createdAt as never,
          type: "error",
          failure: {
            class: failureClass,
            code: failureClass === "usage_limit" ? "provider.free-limit" : "provider.unknown",
            message,
            retryable: false,
            resetAt: null,
          },
        },
      },
    },
  };
}

describe("deriveMessagesTimelineRows usage limit folding", () => {
  it("folds tool calls and thinking entries when a run fails due to usage_limit", () => {
    const rows = deriveMessagesTimelineRows({
      timelineEntries: [
        userMessageEntry("user-1", "2026-12-16T14:00:00.000Z"),
        workToolEntry("tool-1", "2026-12-16T14:00:01.000Z", "node check-imports.cjs"),
        workThinkingEntry("think-1", "2026-12-16T14:00:02.000Z", "Still failing..."),
        workToolEntry("tool-2", "2026-12-16T14:00:03.000Z", "Get-ChildItem packages"),
        workErrorEntry(
          "err-1",
          "2026-12-16T14:00:04.000Z",
          "usage_limit",
          "Free usage limit reached.",
        ),
      ],
      latestRun: {
        runId,
        status: "failed",
        startedAt: "2026-12-16T14:00:00.000Z",
        completedAt: "2026-12-16T14:00:04.000Z",
      },
      usageLimitRunId: runId,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    expect(rows.map((row) => row.kind)).toEqual(["message", "turn-fold", "work"]);
    const errorRow = rows[2];
    expect(errorRow?.kind).toBe("work");
    if (errorRow?.kind === "work") {
      expect(errorRow.groupedEntries[0]?.itemType).toBe("error");
    }
  });

  it("keeps tool calls itemized when a run fails due to a non-usage-limit provider_error", () => {
    const rows = deriveMessagesTimelineRows({
      timelineEntries: [
        userMessageEntry("user-1", "2026-12-16T14:00:00.000Z"),
        workToolEntry("tool-1", "2026-12-16T14:00:01.000Z", "node check-imports.cjs"),
        workThinkingEntry("think-1", "2026-12-16T14:00:02.000Z", "Still failing..."),
        workErrorEntry(
          "err-1",
          "2026-12-16T14:00:03.000Z",
          "provider_error",
          "Internal server error",
        ),
      ],
      latestRun: {
        runId,
        status: "failed",
        startedAt: "2026-12-16T14:00:00.000Z",
        completedAt: "2026-12-16T14:00:03.000Z",
      },
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    expect(rows.map((row) => row.kind)).toEqual(["message", "work", "work", "work"]);
  });
});
