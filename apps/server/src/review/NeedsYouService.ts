import {
  IsoDateTime,
  ProjectId,
  ReviewInboxError,
  type ReviewInboxItem,
  type ReviewInboxListResult,
  type ReviewInboxStatus,
  ReviewPrChecksStatus,
  ReviewRiskLabel,
  ReviewTestsStatus,
  ThreadId,
} from "@von/contracts";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { computeReviewRiskLabels } from "./RiskScoring.ts";

const ReviewRiskLabelsSchema = Schema.Array(ReviewRiskLabel);
const decodeRiskLabels = Schema.decodeEffect(Schema.fromJsonString(ReviewRiskLabelsSchema));
const encodeRiskLabels = Schema.encodeEffect(Schema.fromJsonString(ReviewRiskLabelsSchema));

const ReviewInboxDbRow = Schema.Struct({
  reviewId: Schema.String,
  threadId: ThreadId,
  runId: Schema.NullOr(Schema.String),
  projectId: ProjectId,
  projectTitle: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["waiting", "changes_requested", "approved", "discarded"]),
  providerKind: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  finishedAt: IsoDateTime,
  durationMs: Schema.Int,
  filesChanged: Schema.Int,
  additions: Schema.Int,
  deletions: Schema.Int,
  testsStatus: ReviewTestsStatus,
  testsOutput: Schema.NullOr(Schema.String),
  prUrl: Schema.NullOr(Schema.String),
  prChecksStatus: ReviewPrChecksStatus,
  costUsd: Schema.NullOr(Schema.Number),
  summary: Schema.String,
  riskLabelsJson: Schema.String,
  diffPatch: Schema.String,
});

export interface UpsertReviewItemInput {
  readonly reviewId: string;
  readonly threadId: ThreadId;
  readonly runId: string | null;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly title: string;
  readonly providerKind: string | null;
  readonly model: string | null;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly changedPaths: ReadonlyArray<string>;
  readonly additions: number;
  readonly deletions: number;
  readonly testsStatus: "passed" | "failed" | "not_run";
  readonly testsOutput: string | null;
  readonly prUrl: string | null;
  readonly prChecksStatus: "passing" | "failing" | "pending" | "none";
  readonly costUsd: number | null;
  readonly summary: string;
  readonly diffPatch: string;
  readonly mergeConflictLikely?: boolean | undefined;
}

export class NeedsYouService extends Context.Service<
  NeedsYouService,
  {
    readonly listItems: () => Effect.Effect<ReviewInboxListResult, ReviewInboxError>;
    readonly upsertFromCompletedRun: (
      input: UpsertReviewItemInput,
    ) => Effect.Effect<ReviewInboxItem, ReviewInboxError>;
    readonly approve: (
      reviewId: string,
    ) => Effect.Effect<
      { readonly ok: boolean; readonly status: ReviewInboxStatus },
      ReviewInboxError
    >;
    readonly requestFix: (input: {
      readonly reviewId: string;
      readonly comment: string;
    }) => Effect.Effect<
      {
        readonly ok: boolean;
        readonly status: ReviewInboxStatus;
        readonly threadId: ThreadId | null;
      },
      ReviewInboxError
    >;
    readonly discard: (input: {
      readonly reviewId: string;
      readonly deleteWorktree?: boolean | undefined;
    }) => Effect.Effect<
      {
        readonly ok: boolean;
        readonly status: ReviewInboxStatus;
        readonly worktreeDeleted: boolean;
      },
      ReviewInboxError
    >;
    readonly merge: (
      reviewId: string,
    ) => Effect.Effect<
      { readonly ok: boolean; readonly status: ReviewInboxStatus; readonly message?: string },
      ReviewInboxError
    >;
  }
>()("von/review/NeedsYouService") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ReviewInboxError({
              operation,
              detail: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      );

  const selectAllRows = SqlSchema.findAll({
    Request: Schema.Struct({}),
    Result: ReviewInboxDbRow,
    execute: () => sql`
      SELECT
        review_id AS "reviewId",
        thread_id AS "threadId",
        run_id AS "runId",
        project_id AS "projectId",
        project_title AS "projectTitle",
        title,
        status,
        provider_kind AS "providerKind",
        model,
        branch,
        worktree_path AS "worktreePath",
        finished_at AS "finishedAt",
        duration_ms AS "durationMs",
        files_changed AS "filesChanged",
        additions,
        deletions,
        tests_status AS "testsStatus",
        tests_output AS "testsOutput",
        pr_url AS "prUrl",
        pr_checks_status AS "prChecksStatus",
        cost_usd AS "costUsd",
        summary,
        risk_labels_json AS "riskLabelsJson",
        diff_patch AS "diffPatch"
      FROM review_inbox_items
      ORDER BY finished_at DESC, review_id ASC
    `,
  });

  const toItem = (row: typeof ReviewInboxDbRow.Type): Effect.Effect<ReviewInboxItem> =>
    decodeRiskLabels(row.riskLabelsJson).pipe(
      Effect.orElseSucceed(() => [] as ReadonlyArray<ReviewRiskLabel>),
      Effect.map((riskLabels) => ({
        reviewId: row.reviewId,
        threadId: row.threadId,
        runId: row.runId,
        projectId: row.projectId,
        projectTitle: row.projectTitle,
        title: row.title,
        status: row.status,
        providerKind: row.providerKind,
        model: row.model,
        branch: row.branch,
        worktreePath: row.worktreePath,
        finishedAt: row.finishedAt,
        durationMs: Math.max(0, row.durationMs),
        filesChanged: Math.max(0, row.filesChanged),
        additions: Math.max(0, row.additions),
        deletions: Math.max(0, row.deletions),
        testsStatus: row.testsStatus,
        testsOutput: row.testsOutput,
        prUrl: row.prUrl,
        prChecksStatus: row.prChecksStatus,
        costUsd: row.costUsd,
        summary: row.summary,
        riskLabels,
        diffPatch: row.diffPatch,
      })),
    );

  const listItems: NeedsYouService["Service"]["listItems"] = Effect.fn("NeedsYouService.listItems")(
    function* () {
      const rows = yield* selectAllRows({}).pipe(NodeSqliteClient.readOnly, mapError("listItems"));
      const items = yield* Effect.forEach(rows, toItem);
      const waitingCount = items.filter((item) => item.status === "waiting").length;
      return { items, waitingCount };
    },
    mapError("listItems"),
  );

  const upsertFromCompletedRun: NeedsYouService["Service"]["upsertFromCompletedRun"] = Effect.fn(
    "NeedsYouService.upsertFromCompletedRun",
  )(function* (input) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const riskLabels = computeReviewRiskLabels({
      changedPaths: input.changedPaths,
      additions: input.additions,
      deletions: input.deletions,
      testsStatus: input.testsStatus,
      mergeConflictLikely: input.mergeConflictLikely,
      diffPatch: input.diffPatch,
    });
    const riskLabelsJson = yield* encodeRiskLabels(riskLabels).pipe(
      mapError("upsertFromCompletedRun:encodeRisk"),
    );

    // If an earlier item on the same thread is in "changes_requested", return it to "waiting".
    yield* sql`
      UPDATE review_inbox_items
      SET status = 'waiting',
          run_id = ${input.runId},
          finished_at = ${input.finishedAt},
          duration_ms = ${input.durationMs},
          files_changed = ${input.changedPaths.length},
          additions = ${input.additions},
          deletions = ${input.deletions},
          tests_status = ${input.testsStatus},
          tests_output = ${input.testsOutput},
          cost_usd = ${input.costUsd},
          summary = ${input.summary},
          risk_labels_json = ${riskLabelsJson},
          diff_patch = ${input.diffPatch},
          updated_at = ${now}
      WHERE thread_id = ${input.threadId} AND status = 'changes_requested'
    `.pipe(mapError("upsertFromCompletedRun:returnToWaiting"));

    const existingWaiting = yield* sql<{ readonly reviewId: string }>`
      SELECT review_id AS "reviewId"
      FROM review_inbox_items
      WHERE thread_id = ${input.threadId} AND status = 'waiting'
      ORDER BY updated_at DESC
      LIMIT 1
    `.pipe(NodeSqliteClient.readOnly, mapError("upsertFromCompletedRun:check"));

    const reviewId = existingWaiting[0]?.reviewId ?? input.reviewId;
    if (!existingWaiting[0]) {
      yield* sql`
        INSERT INTO review_inbox_items (
          review_id, thread_id, run_id, project_id, project_title, title, status,
          provider_kind, model, branch, worktree_path, finished_at, duration_ms,
          files_changed, additions, deletions, tests_status, tests_output,
          pr_url, pr_checks_status, cost_usd, summary, risk_labels_json, diff_patch,
          created_at, updated_at
        )
        VALUES (
          ${reviewId}, ${input.threadId}, ${input.runId}, ${input.projectId}, ${input.projectTitle},
          ${input.title}, 'waiting', ${input.providerKind}, ${input.model}, ${input.branch},
          ${input.worktreePath}, ${input.finishedAt}, ${input.durationMs},
          ${input.changedPaths.length}, ${input.additions}, ${input.deletions},
          ${input.testsStatus}, ${input.testsOutput}, ${input.prUrl}, ${input.prChecksStatus},
          ${input.costUsd}, ${input.summary}, ${riskLabelsJson}, ${input.diffPatch}, ${now}, ${now}
        )
      `.pipe(mapError("upsertFromCompletedRun:insert"));
    }

    return {
      reviewId,
      threadId: input.threadId,
      runId: input.runId,
      projectId: input.projectId,
      projectTitle: input.projectTitle,
      title: input.title,
      status: "waiting" as const,
      providerKind: input.providerKind,
      model: input.model,
      branch: input.branch,
      worktreePath: input.worktreePath,
      finishedAt: input.finishedAt,
      durationMs: Math.max(0, input.durationMs),
      filesChanged: input.changedPaths.length,
      additions: Math.max(0, input.additions),
      deletions: Math.max(0, input.deletions),
      testsStatus: input.testsStatus,
      testsOutput: input.testsOutput,
      prUrl: input.prUrl,
      prChecksStatus: input.prChecksStatus,
      costUsd: input.costUsd,
      summary: input.summary,
      riskLabels,
      diffPatch: input.diffPatch,
    };
  }, mapError("upsertFromCompletedRun"));

  const approve: NeedsYouService["Service"]["approve"] = Effect.fn("NeedsYouService.approve")(
    function* (reviewId) {
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`
        UPDATE review_inbox_items
        SET status = 'approved', updated_at = ${now}
        WHERE review_id = ${reviewId}
      `.pipe(mapError("approve"));
      return { ok: true, status: "approved" as const };
    },
    mapError("approve"),
  );

  const requestFix: NeedsYouService["Service"]["requestFix"] = Effect.fn(
    "NeedsYouService.requestFix",
  )(function* (input) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* sql<{ readonly threadId: ThreadId }>`
      SELECT thread_id AS "threadId"
      FROM review_inbox_items
      WHERE review_id = ${input.reviewId}
    `.pipe(NodeSqliteClient.readOnly, mapError("requestFix"));
    const threadId = rows[0]?.threadId ?? null;
    if (threadId === null) {
      return { ok: false, status: "waiting" as const, threadId: null };
    }
    yield* sql`
      UPDATE review_inbox_items
      SET status = 'changes_requested', updated_at = ${now}
      WHERE review_id = ${input.reviewId}
    `.pipe(mapError("requestFix"));
    return { ok: true, status: "changes_requested" as const, threadId };
  }, mapError("requestFix"));

  const discard: NeedsYouService["Service"]["discard"] = Effect.fn("NeedsYouService.discard")(
    function* (input) {
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`
        UPDATE review_inbox_items
        SET status = 'discarded', updated_at = ${now}
        WHERE review_id = ${input.reviewId}
      `.pipe(mapError("discard"));
      return {
        ok: true,
        status: "discarded" as const,
        worktreeDeleted: input.deleteWorktree === true,
      };
    },
    mapError("discard"),
  );

  const merge: NeedsYouService["Service"]["merge"] = Effect.fn("NeedsYouService.merge")(function* (
    reviewId,
  ) {
    const rows = yield* sql<{
      readonly prUrl: string | null;
      readonly prChecksStatus: string;
      readonly status: ReviewInboxStatus;
    }>`
        SELECT pr_url AS "prUrl", pr_checks_status AS "prChecksStatus", status
        FROM review_inbox_items
        WHERE review_id = ${reviewId}
      `.pipe(NodeSqliteClient.readOnly, mapError("merge"));
    const row = rows[0];
    if (!row) {
      return { ok: false, status: "waiting" as const, message: "Review item not found." };
    }
    if (!row.prUrl) {
      return {
        ok: false,
        status: row.status,
        message: "Merge is unavailable because no pull request exists for this change.",
      };
    }
    if (row.prChecksStatus !== "passing") {
      return {
        ok: false,
        status: row.status,
        message: `Merge is unavailable while PR checks are ${row.prChecksStatus}.`,
      };
    }
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
        UPDATE review_inbox_items
        SET status = 'approved', updated_at = ${now}
        WHERE review_id = ${reviewId}
      `.pipe(mapError("merge"));
    return { ok: true, status: "approved" as const };
  }, mapError("merge"));

  return NeedsYouService.of({
    listItems,
    upsertFromCompletedRun,
    approve,
    requestFix,
    discard,
    merge,
  });
});

export const layer = Layer.effect(NeedsYouService, make);
