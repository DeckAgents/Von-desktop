import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * The Chat side shares the project/thread model with the Code side. A notebook is a project with
 * `kind = "chat"`; a notebook chat is a thread in that project with local environment mode.
 */
export const NotebookKind = Schema.Literals(["chat", "code"]);
export type NotebookKind = typeof NotebookKind.Type;

export const ChatSideMode = NotebookKind;
export type ChatSideMode = typeof ChatSideMode.Type;

export const DocumentId = TrimmedNonEmptyString.pipe(Schema.brand("DocumentId"));
export type DocumentId = typeof DocumentId.Type;

export const BUILDABLE_DOCUMENT_FORMATS = [
  "docx",
  "xlsx",
  "pptx",
  "pdf",
  "csv",
  "md",
  "html",
  "zip",
] as const;
export const BuildableDocumentFormat = Schema.Literals(BUILDABLE_DOCUMENT_FORMATS);
export type BuildableDocumentFormat = typeof BuildableDocumentFormat.Type;

export const DOCUMENT_FORMATS = [
  "docx",
  "doc",
  "rtf",
  "odt",
  "xlsx",
  "xls",
  "csv",
  "ods",
  "pptx",
  "ppt",
  "odp",
  "pdf",
  "md",
  "html",
  "zip",
] as const;
export const DocumentFormat = Schema.Literals(DOCUMENT_FORMATS);
export type DocumentFormat = typeof DocumentFormat.Type;

export const DOCUMENT_TEMPLATES = ["brief", "report", "deck", "budget"] as const;
export const DocumentTemplateId = Schema.Literals(DOCUMENT_TEMPLATES);
export type DocumentTemplateId = typeof DocumentTemplateId.Type;

/** A structured block the document builders turn into a real file. Models never emit binaries. */
export const DocumentBlock = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("heading"),
    level: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
    text: TrimmedNonEmptyString,
  }),
  Schema.Struct({ type: Schema.Literal("paragraph"), text: TrimmedNonEmptyString }),
  Schema.Struct({
    type: Schema.Literal("bullets"),
    items: Schema.NonEmptyArray(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: Schema.Literal("numbered"),
    items: Schema.NonEmptyArray(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: Schema.Literal("table"),
    columns: Schema.NonEmptyArray(TrimmedNonEmptyString),
    rows: Schema.Array(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    type: Schema.Literal("chart"),
    chartKind: Schema.Literals(["bar", "line", "pie"]),
    title: TrimmedNonEmptyString,
    labels: Schema.NonEmptyArray(Schema.String),
    values: Schema.NonEmptyArray(Schema.Number),
  }),
  Schema.Struct({
    type: Schema.Literal("diagram"),
    title: TrimmedNonEmptyString,
    nodes: Schema.NonEmptyArray(
      Schema.Struct({ id: TrimmedNonEmptyString, label: TrimmedNonEmptyString }),
    ),
    edges: Schema.Array(Schema.Struct({ from: TrimmedNonEmptyString, to: TrimmedNonEmptyString })),
  }),
  Schema.Struct({ type: Schema.Literal("pageBreak") }),
]);
export type DocumentBlock = typeof DocumentBlock.Type;

export const SpreadsheetSheet = Schema.Struct({
  name: TrimmedNonEmptyString,
  columns: Schema.Array(TrimmedNonEmptyString),
  rows: Schema.Array(Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Null]))),
  /** Formulas are real formulas (`=SUM(B2:B9)`), stored separately from display values. */
  formulas: Schema.Array(
    Schema.Struct({
      row: Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)),
      column: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      formula: TrimmedNonEmptyString,
    }),
  ),
});
export type SpreadsheetSheet = typeof SpreadsheetSheet.Type;

export const DeckSlide = Schema.Struct({
  title: TrimmedNonEmptyString,
  bullets: Schema.Array(TrimmedNonEmptyString),
  notes: Schema.optional(Schema.String),
});
export type DeckSlide = typeof DeckSlide.Type;

export const DocumentContent = Schema.Struct({
  title: TrimmedNonEmptyString,
  subtitle: Schema.optional(Schema.String),
  blocks: Schema.Array(DocumentBlock),
  sheets: Schema.Array(SpreadsheetSheet),
  slides: Schema.Array(DeckSlide),
  /** Extra files folded into a zip archive: name -> UTF-8 text or an already-built document. */
  archiveMembers: Schema.Array(
    Schema.Struct({
      name: TrimmedNonEmptyString,
      text: Schema.optional(Schema.String),
      filePath: Schema.optional(Schema.String),
    }),
  ),
});
export type DocumentContent = typeof DocumentContent.Type;

export const CreateDocumentInput = Schema.Struct({
  /** Requested file name without a directory; the builder adds the format extension when missing. */
  fileName: TrimmedNonEmptyString,
  format: BuildableDocumentFormat,
  template: Schema.optional(DocumentTemplateId),
  content: DocumentContent,
});
export type CreateDocumentInput = typeof CreateDocumentInput.Type;

export const GeneratedDocument = Schema.Struct({
  documentId: DocumentId,
  projectId: ProjectId,
  threadId: ThreadId,
  fileName: Schema.String,
  format: DocumentFormat,
  template: Schema.NullOr(DocumentTemplateId),
  relativePath: Schema.String,
  absolutePath: Schema.String,
  sizeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  buildId: Schema.String,
  /** Mode in which the document was created ("chat" or "code"). */
  sourceMode: Schema.optional(ChatSideMode),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  deletedAt: Schema.NullOr(IsoDateTime),
});
export type GeneratedDocument = typeof GeneratedDocument.Type;

export const ChatDocumentContainer = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String,
  isDefaultChat: Schema.Boolean,
  kind: Schema.optional(NotebookKind),
});
export type ChatDocumentContainer = typeof ChatDocumentContainer.Type;

export const ChatDocumentListInput = Schema.Struct({});
export type ChatDocumentListInput = typeof ChatDocumentListInput.Type;

export const ChatDocumentListResult = Schema.Struct({
  documents: Schema.Array(GeneratedDocument),
  containers: Schema.Array(ChatDocumentContainer),
});
export type ChatDocumentListResult = typeof ChatDocumentListResult.Type;

export const ChatDocumentDeleteInput = Schema.Struct({
  documentId: DocumentId,
});
export type ChatDocumentDeleteInput = typeof ChatDocumentDeleteInput.Type;

export const ChatDocumentDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type ChatDocumentDeleteResult = typeof ChatDocumentDeleteResult.Type;

export class ChatDocumentRequestError extends Schema.TaggedError<
  ChatDocumentRequestError,
  { readonly brand: unique symbol }
>()("ChatDocumentRequestError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Chat document request '${this.operation}' failed: ${this.detail}`;
  }
}

export const DocumentBuildErrorCode = Schema.Literals([
  "unsupported_format",
  "invalid_content",
  "write_failed",
  "path_outside_notebook",
]);
export type DocumentBuildErrorCode = typeof DocumentBuildErrorCode.Type;

export class DocumentBuildError extends Schema.TaggedError<
  DocumentBuildError,
  { readonly brand: unique symbol }
>()("DocumentBuildError", {
  code: DocumentBuildErrorCode,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Document build failed (${this.code}): ${this.detail}`;
  }
}

export const ChatSidePreferences = Schema.Struct({
  mode: ChatSideMode,
  panelWidth: Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 720 })),
});
export type ChatSidePreferences = typeof ChatSidePreferences.Type;

export const CHAT_SIDE_MODE_STORAGE_KEY = "deckcode.chatSide.mode";
export const CHAT_SIDE_PANEL_WIDTH_STORAGE_KEY = "deckcode.chatSide.panelWidth";
export const DEFAULT_CHAT_SIDE_MODE: ChatSideMode = "chat";
export const DEFAULT_PANEL_WIDTH = 420;
export const DOCUMENTS_DIRECTORY_NAME = "Von";
/** The container a chat lands in when the profile has no notebook to put it in. */
export const DEFAULT_CHAT_CONTAINER_TITLE = "Chats";
export const DEFAULT_CHAT_CONTAINER_FOLDER = "Chats";
export const CHAT_SIDE_FEATURE_FLAG = "chat_side";

/** Whether a project row is a notebook. Absent `kind` is a Code-side project. */
export const isNotebookProject = (project: { readonly kind?: NotebookKind | undefined }): boolean =>
  project.kind === "chat";

export const MEMORY_TITLE_MAX_LENGTH = 80;
export const MEMORY_CONTENT_MAX_LENGTH = 320;
export const MEMORY_STALE_DAYS = 60;
export const MEMORY_RECALL_LIMIT = 12;

export const MemoryId = TrimmedNonEmptyString.pipe(Schema.brand("MemoryId"));
export type MemoryId = typeof MemoryId.Type;

export const MemorySource = Schema.Literals(["user", "auto"]);
export type MemorySource = typeof MemorySource.Type;

export const MemoryEntry = Schema.Struct({
  id: MemoryId,
  title: TrimmedNonEmptyString,
  content: TrimmedNonEmptyString,
  projectId: Schema.NullOr(ProjectId),
  pinned: Schema.Boolean,
  source: MemorySource,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
});
export type MemoryEntry = typeof MemoryEntry.Type;

export const MemoryListInput = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  query: Schema.optional(Schema.String),
});
export type MemoryListInput = typeof MemoryListInput.Type;

export const MemoryListResult = Schema.Struct({
  enabled: Schema.Boolean,
  memories: Schema.Array(MemoryEntry),
});
export type MemoryListResult = typeof MemoryListResult.Type;

export const MemorySaveInput = Schema.Struct({
  id: Schema.optional(MemoryId),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(MEMORY_TITLE_MAX_LENGTH)),
  content: TrimmedNonEmptyString.check(Schema.isMaxLength(MEMORY_CONTENT_MAX_LENGTH)),
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  pinned: Schema.optional(Schema.Boolean),
});
export type MemorySaveInput = typeof MemorySaveInput.Type;

export const MemorySaveResult = Schema.Struct({
  memory: MemoryEntry,
  created: Schema.Boolean,
});
export type MemorySaveResult = typeof MemorySaveResult.Type;

export const MemoryDeleteInput = Schema.Struct({
  id: MemoryId,
});
export type MemoryDeleteInput = typeof MemoryDeleteInput.Type;

export const MemoryDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type MemoryDeleteResult = typeof MemoryDeleteResult.Type;

export const MemoryClearResult = Schema.Struct({
  deletedCount: Schema.Int,
});
export type MemoryClearResult = typeof MemoryClearResult.Type;

export const MemorySetEnabledInput = Schema.Struct({
  enabled: Schema.Boolean,
});
export type MemorySetEnabledInput = typeof MemorySetEnabledInput.Type;

export const MemorySetEnabledResult = Schema.Struct({
  enabled: Schema.Boolean,
});
export type MemorySetEnabledResult = typeof MemorySetEnabledResult.Type;

export class MemoryRequestError extends Schema.TaggedError<
  MemoryRequestError,
  { readonly brand: unique symbol }
>()("MemoryRequestError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Memory request '${this.operation}' failed: ${this.detail}`;
  }
}
