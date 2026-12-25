import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const ReviewInboxStatus = Schema.Literals([
  "waiting",
  "changes_requested",
  "approved",
  "discarded",
]);
export type ReviewInboxStatus = typeof ReviewInboxStatus.Type;

export const ReviewTestsStatus = Schema.Literals(["passed", "failed", "not_run"]);
export type ReviewTestsStatus = typeof ReviewTestsStatus.Type;

export const ReviewPrChecksStatus = Schema.Literals(["passing", "failing", "pending", "none"]);
export type ReviewPrChecksStatus = typeof ReviewPrChecksStatus.Type;

export const ReviewRiskKind = Schema.Literals([
  "sensitive_files",
  "large_change",
  "tests_missing_or_failed",
  "merge_conflict_likely",
  "possible_secret",
]);
export type ReviewRiskKind = typeof ReviewRiskKind.Type;

export const ReviewRiskLabel = Schema.Struct({
  kind: ReviewRiskKind,
  label: Schema.String,
  explanation: Schema.String,
});
export type ReviewRiskLabel = typeof ReviewRiskLabel.Type;

export const ReviewInboxItem = Schema.Struct({
  reviewId: TrimmedNonEmptyString,
  threadId: ThreadId,
  runId: Schema.NullOr(Schema.String),
  projectId: ProjectId,
  projectTitle: Schema.String,
  title: Schema.String,
  status: ReviewInboxStatus,
  providerKind: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  finishedAt: IsoDateTime,
  durationMs: NonNegativeInt,
  filesChanged: NonNegativeInt,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
  testsStatus: ReviewTestsStatus,
  testsOutput: Schema.NullOr(Schema.String),
  prUrl: Schema.NullOr(Schema.String),
  prChecksStatus: ReviewPrChecksStatus,
  costUsd: Schema.NullOr(Schema.Number),
  summary: Schema.String,
  riskLabels: Schema.Array(ReviewRiskLabel),
  diffPatch: Schema.String,
});
export type ReviewInboxItem = typeof ReviewInboxItem.Type;

export const ReviewInboxListResult = Schema.Struct({
  items: Schema.Array(ReviewInboxItem),
  waitingCount: NonNegativeInt,
});
export type ReviewInboxListResult = typeof ReviewInboxListResult.Type;

export const ReviewInboxApproveInput = Schema.Struct({
  reviewId: TrimmedNonEmptyString,
});
export type ReviewInboxApproveInput = typeof ReviewInboxApproveInput.Type;

export const ReviewInboxRequestFixInput = Schema.Struct({
  reviewId: TrimmedNonEmptyString,
  comment: TrimmedNonEmptyString,
});
export type ReviewInboxRequestFixInput = typeof ReviewInboxRequestFixInput.Type;

export const ReviewInboxDiscardInput = Schema.Struct({
  reviewId: TrimmedNonEmptyString,
  deleteWorktree: Schema.optionalKey(Schema.Boolean),
});
export type ReviewInboxDiscardInput = typeof ReviewInboxDiscardInput.Type;

export const ReviewInboxMergeInput = Schema.Struct({
  reviewId: TrimmedNonEmptyString,
});
export type ReviewInboxMergeInput = typeof ReviewInboxMergeInput.Type;

export const ReviewInboxActionResult = Schema.Struct({
  ok: Schema.Boolean,
  status: ReviewInboxStatus,
  message: Schema.optionalKey(Schema.String),
});
export type ReviewInboxActionResult = typeof ReviewInboxActionResult.Type;

export class ReviewInboxError extends Schema.TaggedError<
  ReviewInboxError,
  { readonly brand: unique symbol }
>()("ReviewInboxError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Review inbox '${this.operation}' failed: ${this.detail}`;
  }
}
