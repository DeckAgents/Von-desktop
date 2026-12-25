import * as Schema from "effect/Schema";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const SearchProviderKind = Schema.Literals([
  "tavily",
  "brave",
  "exa",
  "searxng",
  "provider",
]);
export type SearchProviderKind = typeof SearchProviderKind.Type;

export const ResearchSearchConfig = Schema.Struct({
  provider: Schema.NullOr(SearchProviderKind),
  endpoint: Schema.optionalKey(Schema.String),
  hasKey: Schema.Boolean,
});
export type ResearchSearchConfig = typeof ResearchSearchConfig.Type;

export const ResearchSetSearchConfigInput = Schema.Struct({
  provider: Schema.NullOr(SearchProviderKind),
  apiKey: Schema.optionalKey(Schema.String),
  endpoint: Schema.optionalKey(Schema.String),
});
export type ResearchSetSearchConfigInput = typeof ResearchSetSearchConfigInput.Type;

export const ResearchTestProviderInput = Schema.Struct({
  provider: SearchProviderKind,
  apiKey: Schema.optionalKey(Schema.String),
  endpoint: Schema.optionalKey(Schema.String),
});
export type ResearchTestProviderInput = typeof ResearchTestProviderInput.Type;

export const ResearchTestProviderResult = Schema.Struct({
  ok: Schema.Boolean,
  message: Schema.String,
});
export type ResearchTestProviderResult = typeof ResearchTestProviderResult.Type;

export const ResearchPlanStep = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
});
export type ResearchPlanStep = typeof ResearchPlanStep.Type;

export const ResearchSource = Schema.Struct({
  index: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  domain: Schema.String,
  snippet: Schema.String,
  untrusted: Schema.Boolean,
  warning: Schema.optionalKey(Schema.String),
});
export type ResearchSource = typeof ResearchSource.Type;

export const ResearchBuildPlanInput = Schema.Struct({
  query: TrimmedNonEmptyString,
});
export type ResearchBuildPlanInput = typeof ResearchBuildPlanInput.Type;

export const ResearchBuildPlanResult = Schema.Struct({
  steps: Schema.Array(ResearchPlanStep),
});
export type ResearchBuildPlanResult = typeof ResearchBuildPlanResult.Type;

export const ResearchExecuteInput = Schema.Struct({
  threadId: ThreadId,
  query: TrimmedNonEmptyString,
  plan: Schema.Array(ResearchPlanStep),
  reuseSources: Schema.optionalKey(Schema.Array(ResearchSource)),
  providerHasNativeSearch: Schema.optionalKey(Schema.Boolean),
});
export type ResearchExecuteInput = typeof ResearchExecuteInput.Type;

export const ResearchExecuteResult = Schema.Struct({
  missingProvider: Schema.Boolean,
  usedNativeSearch: Schema.Boolean,
  answerMarkdown: Schema.String,
  sources: Schema.Array(ResearchSource),
  suspiciousWarning: Schema.optionalKey(Schema.String),
});
export type ResearchExecuteResult = typeof ResearchExecuteResult.Type;

export const ResearchSaveReportInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  title: TrimmedNonEmptyString,
  markdown: TrimmedNonEmptyString,
});
export type ResearchSaveReportInput = typeof ResearchSaveReportInput.Type;

export const ResearchSaveReportResult = Schema.Struct({
  saved: Schema.Boolean,
  fileName: Schema.String,
});
export type ResearchSaveReportResult = typeof ResearchSaveReportResult.Type;

export class ResearchRequestError extends Schema.TaggedError<
  ResearchRequestError,
  { readonly brand: unique symbol }
>()("ResearchRequestError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Research request '${this.operation}' failed: ${this.detail}`;
  }
}
