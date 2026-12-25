import * as Schema from "effect/Schema";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const SkillScanPreviewInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.String,
  sourceUrl: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  updatedAt: Schema.optionalKey(Schema.String),
});
export type SkillScanPreviewInput = typeof SkillScanPreviewInput.Type;

export const SkillScanPreviewResult = Schema.Struct({
  verified: Schema.Boolean,
  findings: Schema.Array(Schema.String),
  domains: Schema.Array(Schema.String),
  reads: Schema.Array(Schema.String),
  writes: Schema.Array(Schema.String),
  runs: Schema.Array(Schema.String),
});
export type SkillScanPreviewResult = typeof SkillScanPreviewResult.Type;

export const SafetyRecordKind = Schema.Literals([
  "skill_run",
  "file_write",
  "network_attempt",
  "approval",
]);
export type SafetyRecordKind = typeof SafetyRecordKind.Type;

export const SafetyRecordEntry = Schema.Struct({
  entryId: Schema.String,
  kind: SafetyRecordKind,
  skillName: Schema.String,
  projectTitle: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
  detail: Schema.String,
  result: Schema.String,
  createdAt: IsoDateTime,
});
export type SafetyRecordEntry = typeof SafetyRecordEntry.Type;

export const SafetyStateResult = Schema.Struct({
  safeBoxEnabled: Schema.Boolean,
  isolationMode: Schema.Literals(["approval_fallback", "sandbox_flag"]),
  records: Schema.Array(SafetyRecordEntry),
});
export type SafetyStateResult = typeof SafetyStateResult.Type;

export const SafetySetSafeBoxInput = Schema.Struct({
  enabled: Schema.Boolean,
});
export type SafetySetSafeBoxInput = typeof SafetySetSafeBoxInput.Type;

export class SafetyRequestError extends Schema.TaggedError<
  SafetyRequestError,
  { readonly brand: unique symbol }
>()("SafetyRequestError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Safety request '${this.operation}' failed: ${this.detail}`;
  }
}
