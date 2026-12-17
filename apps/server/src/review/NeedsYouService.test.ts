import { ProjectId, ThreadId } from "@deckcode/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as NeedsYouService from "./NeedsYouService.ts";

describe("NeedsYouService", () => {
  it.layer(NeedsYouService.layer.pipe(Layer.provide(Sqlite.layerMemory)), {
    buildPerTest: true,
  })("review lifecycle", (it) => {
    it.effect(
      "transitions waiting -> changes_requested -> waiting -> approved and preserves worktree on discard",
      () =>
        Effect.gen(function* () {
          const service = yield* NeedsYouService.NeedsYouService;
          const threadId = ThreadId.make("thread-review-1");
          const projectId = ProjectId.make("project-review-1");

          const created = yield* service.upsertFromCompletedRun({
            reviewId: "rev-1",
            threadId,
            runId: "run-1",
            projectId,
            projectTitle: "Von",
            title: "Add context circle",
            providerKind: "claudeAgent",
            model: "claude-sonnet-4",
            branch: "feat/context-circle",
            worktreePath: "/tmp/wt-1",
            finishedAt: "2026-12-07T10:00:00Z",
            durationMs: 12_000,
            changedPaths: ["apps/web/src/components/chat/ComposerContextCircle.tsx"],
            additions: 120,
            deletions: 10,
            testsStatus: "passed",
            testsOutput: "3 tests passed",
            prUrl: null,
            prChecksStatus: "none",
            costUsd: 0.14,
            summary: "Added context usage circle next to model selector.",
            diffPatch: "+export function ComposerContextCircle() {}",
          });
          expect(created.status).toBe("waiting");

          const fixResult = yield* service.requestFix({
            reviewId: "rev-1",
            comment: "Please handle unknown limits.",
          });
          expect(fixResult.ok).toBe(true);
          expect(fixResult.status).toBe("changes_requested");

          // When the new run finishes on the same thread, the item returns to Waiting.
          const returned = yield* service.upsertFromCompletedRun({
            reviewId: "rev-2",
            threadId,
            runId: "run-2",
            projectId,
            projectTitle: "Von",
            title: "Add context circle",
            providerKind: "claudeAgent",
            model: "claude-sonnet-4",
            branch: "feat/context-circle",
            worktreePath: "/tmp/wt-1",
            finishedAt: "2026-12-07T10:05:00Z",
            durationMs: 8_000,
            changedPaths: ["apps/web/src/components/chat/ComposerContextCircle.tsx"],
            additions: 130,
            deletions: 12,
            testsStatus: "passed",
            testsOutput: "4 tests passed",
            prUrl: null,
            prChecksStatus: "none",
            costUsd: 0.18,
            summary: "Handled unknown limits.",
            diffPatch: "+if (limit === null) return 'Limit unknown';",
          });
          expect(returned.status).toBe("waiting");
          expect(returned.reviewId).toBe("rev-1");

          // Merge unavailable when no PR exists.
          const mergeAttempt = yield* service.merge("rev-1");
          expect(mergeAttempt.ok).toBe(false);
          expect(mergeAttempt.message).toContain("no pull request");

          // Approve marks reviewed.
          const approved = yield* service.approve("rev-1");
          expect(approved.status).toBe("approved");

          const listAfterApprove = yield* service.listItems();
          expect(listAfterApprove.waitingCount).toBe(0);

          // Discard without explicit worktree deletion keeps worktreeDeleted: false.
          const discarded = yield* service.discard({ reviewId: "rev-1" });
          expect(discarded.status).toBe("discarded");
          expect(discarded.worktreeDeleted).toBe(false);
        }),
    );
  });
});
