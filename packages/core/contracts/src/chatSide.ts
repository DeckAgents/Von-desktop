import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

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

export const MemoryFactId = TrimmedNonEmptyString.pipe(Schema.brand("MemoryFactId"));
export type MemoryFactId = typeof MemoryFactId.Type;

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

export const MemoryScope = Schema.Literals(["personal", "work"]);
export type MemoryScope = typeof MemoryScope.Type;

export const MemoryFactKind = Schema.Literals([
  "preference",
  "profile",
  "convention",
  "decision",
  "detail",
]);
export type MemoryFactKind = typeof MemoryFactKind.Type;

export const MemoryCategory = Schema.Literals([
  "about_me",
  "taste",
  "rule",
  "project",
  "person",
  "goal",
]);
export type MemoryCategory = typeof MemoryCategory.Type;

export const MemorySource = Schema.Literals(["stated", "learned", "imported"]);
export type MemorySource = typeof MemorySource.Type;

export const MemoryConfidence = Schema.Literals(["certain", "likely", "unverified"]);
export type MemoryConfidence = typeof MemoryConfidence.Type;

export const MemoryCategoryToggles = Schema.Struct({
  about_me: Schema.Boolean,
  taste: Schema.Boolean,
  rule: Schema.Boolean,
  project: Schema.Boolean,
  person: Schema.Boolean,
  goal: Schema.Boolean,
});
export type MemoryCategoryToggles = typeof MemoryCategoryToggles.Type;

export const DEFAULT_MEMORY_CATEGORY_TOGGLES: MemoryCategoryToggles = {
  about_me: true,
  taste: true,
  rule: true,
  project: true,
  person: true,
  goal: true,
};

export const MemoryProfile = Schema.Struct({
  name: Schema.String,
  addressAs: Schema.String,
  role: Schema.String,
  designTaste: Schema.String,
  tone: Schema.String,
  stack: Schema.String,
  goals: Schema.String,
});
export type MemoryProfile = typeof MemoryProfile.Type;

export const EMPTY_MEMORY_PROFILE: MemoryProfile = {
  name: "",
  addressAs: "",
  role: "",
  designTaste: "",
  tone: "",
  stack: "",
  goals: "",
};

export const MemoryFact = Schema.Struct({
  factId: MemoryFactId,
  scope: MemoryScope,
  /** Personal facts have no owner; work facts are owned by exactly one project or notebook. */
  ownerProjectId: Schema.NullOr(ProjectId),
  text: TrimmedNonEmptyString,
  kind: MemoryFactKind,
  category: MemoryCategory,
  source: MemorySource,
  confidence: MemoryConfidence,
  pinned: Schema.Boolean,
  sensitive: Schema.Boolean,
  sourceLabel: TrimmedNonEmptyString,
  sourceThreadId: Schema.NullOr(ThreadId),
  importance: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  learnedAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  deletedAt: Schema.NullOr(IsoDateTime),
});
export type MemoryFact = typeof MemoryFact.Type;

export const MemorySettings = Schema.Struct({
  enabled: Schema.Boolean,
  firstUseNoteShownAt: Schema.NullOr(IsoDateTime),
});
export type MemorySettings = typeof MemorySettings.Type;

/**
 * The Memory settings page's readable fact row. It carries only what the UI shows — never storage
 * internals; if a blocked-by-design value ever appeared in `text`, the UI truncates and labels it
 * rather than rendering it (see MemoryFactDisplayText).
 */
export const MemoryFactView = Schema.Struct({
  factId: MemoryFactId,
  text: Schema.String,
  scope: MemoryScope,
  /** The project or notebook a work fact belongs to; null for personal facts. */
  ownerProjectId: Schema.NullOr(ProjectId),
  /** The container's title; null when the owning project row is gone. */
  containerTitle: Schema.NullOr(Schema.String),
  category: MemoryCategory,
  source: MemorySource,
  confidence: MemoryConfidence,
  pinned: Schema.Boolean,
  sensitive: Schema.Boolean,
  sourceLabel: Schema.String,
  learnedAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  /** Outside the decay window, so recall currently skips it. */
  stale: Schema.Boolean,
  /** Volatile fact (role, tools, goals, active projects) past the reconfirmation window. */
  reconfirmDue: Schema.optionalKey(Schema.Boolean),
});
export type MemoryFactView = typeof MemoryFactView.Type;

export const MemoryListFactsResult = Schema.Struct({
  facts: Schema.Array(MemoryFactView),
});
export type MemoryListFactsResult = typeof MemoryListFactsResult.Type;

/** The master switch and learning toggles; facts live in their own RPC so the page can read them while memory is off. */
export const MemorySettingsState = Schema.Struct({
  enabled: Schema.Boolean,
  learnAboutMe: Schema.Boolean,
  learnProjectFacts: Schema.Boolean,
  askBeforeSaving: Schema.Boolean,
  categoryToggles: MemoryCategoryToggles,
});
export type MemorySettingsState = typeof MemorySettingsState.Type;

export const MemorySetEnabledInput = Schema.Struct({
  enabled: Schema.Boolean,
});
export type MemorySetEnabledInput = typeof MemorySetEnabledInput.Type;

export const MemoryUpdateSettingsInput = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  learnAboutMe: Schema.optionalKey(Schema.Boolean),
  learnProjectFacts: Schema.optionalKey(Schema.Boolean),
  askBeforeSaving: Schema.optionalKey(Schema.Boolean),
  categoryToggles: Schema.optionalKey(MemoryCategoryToggles),
});
export type MemoryUpdateSettingsInput = typeof MemoryUpdateSettingsInput.Type;

export const MemoryUpdateFactInput = Schema.Struct({
  factId: MemoryFactId,
  text: TrimmedNonEmptyString,
  category: Schema.optionalKey(MemoryCategory),
});
export type MemoryUpdateFactInput = typeof MemoryUpdateFactInput.Type;

export const MemoryUpdateFactResult = Schema.Struct({
  updated: Schema.Boolean,
});
export type MemoryUpdateFactResult = typeof MemoryUpdateFactResult.Type;

export const MemoryPinFactInput = Schema.Struct({
  factId: MemoryFactId,
  pinned: Schema.Boolean,
});
export type MemoryPinFactInput = typeof MemoryPinFactInput.Type;

export const MemoryPinFactResult = Schema.Struct({
  updated: Schema.Boolean,
});
export type MemoryPinFactResult = typeof MemoryPinFactResult.Type;

export const MemorySuggestionStatus = Schema.Literals(["pending", "accepted", "rejected"]);
export type MemorySuggestionStatus = typeof MemorySuggestionStatus.Type;

export const MemorySuggestion = Schema.Struct({
  suggestionId: Schema.String,
  scope: MemoryScope,
  ownerProjectId: Schema.NullOr(ProjectId),
  text: Schema.String,
  category: MemoryCategory,
  kind: MemoryFactKind,
  evidence: Schema.String,
  signalCount: Schema.Int,
  confidence: MemoryConfidence,
  status: MemorySuggestionStatus,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type MemorySuggestion = typeof MemorySuggestion.Type;

export const MemoryListSuggestionsResult = Schema.Struct({
  suggestions: Schema.Array(MemorySuggestion),
});
export type MemoryListSuggestionsResult = typeof MemoryListSuggestionsResult.Type;

export const MemoryAcceptSuggestionInput = Schema.Struct({
  suggestionId: TrimmedNonEmptyString,
  text: Schema.optionalKey(TrimmedNonEmptyString),
});
export type MemoryAcceptSuggestionInput = typeof MemoryAcceptSuggestionInput.Type;

export const MemoryAcceptSuggestionResult = Schema.Struct({
  accepted: Schema.Boolean,
});
export type MemoryAcceptSuggestionResult = typeof MemoryAcceptSuggestionResult.Type;

export const MemoryRejectSuggestionInput = Schema.Struct({
  suggestionId: TrimmedNonEmptyString,
});
export type MemoryRejectSuggestionInput = typeof MemoryRejectSuggestionInput.Type;

export const MemoryRejectSuggestionResult = Schema.Struct({
  rejected: Schema.Boolean,
});
export type MemoryRejectSuggestionResult = typeof MemoryRejectSuggestionResult.Type;

export const MemoryGuidedProfileState = Schema.Struct({
  completed: Schema.Boolean,
  skipped: Schema.Boolean,
  currentStep: NonNegativeInt,
  answers: Schema.Record(Schema.String, Schema.String),
});
export type MemoryGuidedProfileState = typeof MemoryGuidedProfileState.Type;

export const EMPTY_GUIDED_PROFILE_STATE: MemoryGuidedProfileState = {
  completed: false,
  skipped: false,
  currentStep: 0,
  answers: {},
};

export const MemoryExportResult = Schema.Struct({
  exportedAt: IsoDateTime,
  profile: MemoryProfile,
  facts: Schema.Array(MemoryFactView),
  history: Schema.Array(MemoryFactView),
});
export type MemoryExportResult = typeof MemoryExportResult.Type;

export const MemoryDeleteFactResult = Schema.Struct({ deleted: Schema.Boolean });
export type MemoryDeleteFactResult = typeof MemoryDeleteFactResult.Type;

export const MemoryForgetEverythingResult = Schema.Struct({
  forgotten: NonNegativeInt,
});
export type MemoryForgetEverythingResult = typeof MemoryForgetEverythingResult.Type;

/** Live-only replay start for the saved-facts subscription; omitting it skips past events. */
export const MemorySubscribeSavedInput = Schema.Struct({
  afterSequence: Schema.optionalKey(NonNegativeInt),
});
export type MemorySubscribeSavedInput = typeof MemorySubscribeSavedInput.Type;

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

export const ExtractedMemoryFact = Schema.Struct({
  text: TrimmedNonEmptyString,
  scope: MemoryScope,
  kind: MemoryFactKind,
  importance: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
});
export type ExtractedMemoryFact = typeof ExtractedMemoryFact.Type;

export const ChatSidePreferences = Schema.Struct({
  mode: ChatSideMode,
  panelWidth: Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 720 })),
});
export type ChatSidePreferences = typeof ChatSidePreferences.Type;

export const CHAT_SIDE_MODE_STORAGE_KEY = "deckcode.chatSide.mode";
export const CHAT_SIDE_PANEL_WIDTH_STORAGE_KEY = "deckcode.chatSide.panelWidth";
export const CHAT_SIDE_FIRST_USE_NOTE_KEY = "deckcode.chatSide.memoryFirstUseNote";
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
