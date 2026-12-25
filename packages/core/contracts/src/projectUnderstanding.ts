import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ProjectUnderstandingStatus = Schema.Literals([
  "idle",
  "reading",
  "ready",
  "paused",
  "disabled",
]);
export type ProjectUnderstandingStatus = typeof ProjectUnderstandingStatus.Type;

export const ProjectUnderstandingState = Schema.Struct({
  projectId: ProjectId,
  status: ProjectUnderstandingStatus,
  progressPercent: NonNegativeInt,
  paused: Schema.Boolean,
  disabled: Schema.Boolean,
  fileCount: NonNegativeInt,
  symbolCount: NonNegativeInt,
  updatedAt: IsoDateTime,
});
export type ProjectUnderstandingState = typeof ProjectUnderstandingState.Type;

export const ProjectUnderstandingRelatedFile = Schema.Struct({
  relativePath: Schema.String,
  score: Schema.Number,
  reason: Schema.String,
  related: Schema.Boolean,
});
export type ProjectUnderstandingRelatedFile = typeof ProjectUnderstandingRelatedFile.Type;

export const ProjectUnderstandingQueryInput = Schema.Struct({
  projectId: ProjectId,
  query: TrimmedNonEmptyString,
  limit: Schema.optionalKey(NonNegativeInt),
});
export type ProjectUnderstandingQueryInput = typeof ProjectUnderstandingQueryInput.Type;

export const ProjectUnderstandingQueryResult = Schema.Struct({
  files: Schema.Array(ProjectUnderstandingRelatedFile),
});
export type ProjectUnderstandingQueryResult = typeof ProjectUnderstandingQueryResult.Type;

export class ProjectUnderstandingError extends Schema.TaggedError<
  ProjectUnderstandingError,
  { readonly brand: unique symbol }
>()("ProjectUnderstandingError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Project understanding '${this.operation}' failed: ${this.detail}`;
  }
}
