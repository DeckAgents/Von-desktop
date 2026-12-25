import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

/**
 * Sources the Import settings page can read. `claude-chat` covers claude.ai
 * conversations/projects via the official data export; `claude-cowork` covers
 * Claude Desktop Cowork sessions and "spaces" found on the local machine.
 */
export const ImportSourceId = Schema.Literals([
  "claude-chat",
  "claude-cowork",
  "chatgpt",
  "antigravity",
  "opencode",
  "kilo-code",
  "grok-build",
]);
export type ImportSourceId = typeof ImportSourceId.Type;

/** Human-facing label for a source; kept in contracts so server + web agree. */
export const IMPORT_SOURCE_LABELS: Readonly<Record<ImportSourceId, string>> = {
  "claude-chat": "Claude",
  "claude-cowork": "Claude Cowork",
  chatgpt: "ChatGPT",
  antigravity: "Antigravity",
  opencode: "OpenCode",
  "kilo-code": "Kilo Code",
  "grok-build": "Grok Build",
};

/** Claude/ChatGPT conversations land in chat mode; code sources land in code mode. */
export const importSourceNotebookKind = (source: ImportSourceId): "chat" | "code" =>
  source === "claude-chat" || source === "claude-cowork" || source === "chatgpt" ? "chat" : "code";

/** Normalized conversation role. `tool` items are collapsed, never replayed. */
export const ImportMessageRole = Schema.Literals(["user", "assistant", "system", "tool"]);
export type ImportMessageRole = typeof ImportMessageRole.Type;

export const ImportedMessage = Schema.Struct({
  role: ImportMessageRole,
  text: Schema.String,
  /** Original timestamp, ISO-8601; falls back to thread time when unknown. */
  at: Schema.optional(IsoDateTime),
  /** Display-only attachment names; files are never copied. */
  attachments: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ImportedMessage = typeof ImportedMessage.Type;

export const ImportedThread = Schema.Struct({
  source: ImportSourceId,
  /** Stable id within the source; used for deterministic thread ids + dedupe. */
  externalId: TrimmedNonEmptyString,
  /** Stable id of the owning project/conversation-group, if any. */
  externalProjectId: Schema.optional(TrimmedNonEmptyString),
  title: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  messages: Schema.Array(ImportedMessage),
  /** Messages dropped to honor truncation limits. */
  omittedMessageCount: NonNegativeInt,
  /** SHA-256 of the normalized content; re-imports converge. */
  contentHash: TrimmedNonEmptyString,
});
export type ImportedThread = typeof ImportedThread.Type;

export const ImportedProject = Schema.Struct({
  source: ImportSourceId,
  /** Stable id within the source. */
  externalId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  /** Project-level instructions/knowledge note, stored as a header note. */
  instructions: Schema.optional(Schema.String),
  /** Code projects: canonical working directory on the environment host. */
  workspaceRoot: Schema.optional(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  threadCount: NonNegativeInt,
});
export type ImportedProject = typeof ImportedProject.Type;

export const ImportDetection = Schema.Struct({
  source: ImportSourceId,
  /** `auto` = found local app data; `none` = needs a user-supplied export. */
  availability: Schema.Literals(["auto", "none"]),
  /** Filesystem location read, when auto-detected. */
  location: Schema.optional(Schema.String),
  /** Library/store version hint, when cheaply discoverable. */
  versionHint: Schema.optional(Schema.String),
  projectCount: NonNegativeInt,
  threadCount: NonNegativeInt,
  /** Source exists but holds no importable conversations. */
  empty: Schema.Boolean,
});
export type ImportDetection = typeof ImportDetection.Type;

export const ImportCandidateThread = Schema.Struct({
  externalId: TrimmedNonEmptyString,
  externalProjectId: Schema.optional(TrimmedNonEmptyString),
  title: TrimmedNonEmptyString,
  messageCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  /** A previous import created this thread already. */
  alreadyImported: Schema.Boolean,
});
export type ImportCandidateThread = typeof ImportCandidateThread.Type;

export const ImportCandidateProject = Schema.Struct({
  externalId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  kind: Schema.Literals(["chat", "code"]),
  workspaceRoot: Schema.optional(TrimmedNonEmptyString),
  threadCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
});
export type ImportCandidateProject = typeof ImportCandidateProject.Type;

export const ImportSourceInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("detected") }),
  /** User-picked export ZIP / JSON file, or a folder. */
  Schema.Struct({ kind: Schema.Literal("path"), path: TrimmedNonEmptyString }),
]);
export type ImportSourceInput = typeof ImportSourceInput.Type;

export const ImportScanInput = Schema.Struct({
  /** Limit the scan to one source; omitted scans every source. */
  source: Schema.optional(ImportSourceId),
});
export type ImportScanInput = typeof ImportScanInput.Type;

export const ImportScanResult = Schema.Struct({
  detections: Schema.Array(ImportDetection),
  scannedAt: IsoDateTime,
});
export type ImportScanResult = typeof ImportScanResult.Type;

export const ImportPreviewInput = Schema.Struct({
  source: ImportSourceId,
  input: ImportSourceInput,
});
export type ImportPreviewInput = typeof ImportPreviewInput.Type;

export const ImportPreviewResult = Schema.Struct({
  source: ImportSourceId,
  projects: Schema.Array(ImportCandidateProject),
  threads: Schema.Array(ImportCandidateThread),
});
export type ImportPreviewResult = typeof ImportPreviewResult.Type;

export const ImportThreadSelection = Schema.Struct({
  externalId: TrimmedNonEmptyString,
  externalProjectId: Schema.optional(TrimmedNonEmptyString),
});
export type ImportThreadSelection = typeof ImportThreadSelection.Type;

export const ImportStartInput = Schema.Struct({
  source: ImportSourceId,
  input: ImportSourceInput,
  /** Which conversations to import; omitted imports everything found. */
  selection: Schema.optional(Schema.Array(ImportThreadSelection)),
  /** Model for the first Deck turn after import. */
  modelSelection: Schema.optional(ModelSelection),
});
export type ImportStartInput = typeof ImportStartInput.Type;

export const ImportThreadOutcome = Schema.Struct({
  externalId: TrimmedNonEmptyString,
  status: Schema.Literals(["imported", "skipped", "failed"]),
  threadId: Schema.optional(ThreadId),
  projectId: Schema.optional(ProjectId),
  /** skipped: why (already up to date / no transcript); failed: error message. */
  reason: Schema.optional(Schema.String),
  messageCount: NonNegativeInt,
});
export type ImportThreadOutcome = typeof ImportThreadOutcome.Type;

export const ImportResult = Schema.Struct({
  source: ImportSourceId,
  importedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
  failedCount: NonNegativeInt,
  /** Notebooks/projects created. */
  createdProjectIds: Schema.Array(ProjectId),
  outcomes: Schema.Array(ImportThreadOutcome),
});
export type ImportResult = typeof ImportResult.Type;

export class ImportSourceUnavailableError extends Schema.TaggedError<
  ImportSourceUnavailableError,
  { readonly brand: unique symbol }
>()("ImportSourceUnavailableError", { source: ImportSourceId, reason: Schema.String }) {
  override get message(): string {
    return `Import source '${this.source}' is not available: ${this.reason}`;
  }
}

export class ImportPathNotAllowedError extends Schema.TaggedError<
  ImportPathNotAllowedError,
  { readonly brand: unique symbol }
>()("ImportPathNotAllowedError", { path: Schema.String, reason: Schema.String }) {
  override get message(): string {
    return `Path '${this.path}' is not allowed: ${this.reason}`;
  }
}

export class ImportArchiveInvalidError extends Schema.TaggedError<
  ImportArchiveInvalidError,
  { readonly brand: unique symbol }
>()("ImportArchiveInvalidError", { path: Schema.String, reason: Schema.String }) {
  override get message(): string {
    return `Archive '${this.path}' could not be read: ${this.reason}`;
  }
}
