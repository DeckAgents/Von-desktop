import {
  ChatSideMode,
  DocumentId,
  DocumentFormat,
  DocumentTemplateId,
  GeneratedDocument,
  ProjectId,
  ThreadId,
} from "@von/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A document row needs a fresh identity and build id.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as SqlSchema from "effect/sql/SqlSchema";

/**
 * `chat_documents` rows: one live row per (notebook, requested file name). A rebuild of the same
 * logical file updates that row in place (new `buildId`); a new name inserts a row.
 */

export class ChatDocumentStoreError extends Schema.TaggedError<
  ChatDocumentStoreError,
  { readonly brand: unique symbol }
>()("ChatDocumentStoreError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Chat document operation '${this.operation}' failed.`;
  }
}

const ChatDocumentDbRow = Schema.Struct({
  documentId: DocumentId,
  projectId: ProjectId,
  threadId: ThreadId,
  logicalName: Schema.String,
  fileName: Schema.String,
  format: DocumentFormat,
  template: Schema.NullOr(DocumentTemplateId),
  relativePath: Schema.String,
  absolutePath: Schema.String,
  sizeBytes: Schema.Int,
  buildId: Schema.String,
  sourceMode: Schema.optional(ChatSideMode),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  deletedAt: Schema.NullOr(Schema.String),
});

const ChatDocumentWithContainerDbRow = Schema.Struct({
  ...ChatDocumentDbRow.fields,
  containerTitle: Schema.NullOr(Schema.String),
  containerKind: Schema.NullOr(Schema.String),
  containerIsDefaultChat: Schema.NullOr(Schema.Int),
});

const decodeRow = Schema.decodeUnknownSync(ChatDocumentDbRow);
const decodeLiveRow = Schema.decodeUnknownSync(ChatDocumentWithContainerDbRow);

const toGeneratedDocument = (row: typeof ChatDocumentDbRow.Type): GeneratedDocument => ({
  documentId: row.documentId,
  projectId: row.projectId,
  threadId: row.threadId,
  fileName: row.fileName,
  format: row.format,
  template: row.template,
  relativePath: row.relativePath,
  absolutePath: row.absolutePath,
  sizeBytes: row.sizeBytes,
  buildId: row.buildId,
  sourceMode: row.sourceMode ?? "chat",
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  deletedAt: row.deletedAt,
});

export interface LiveChatDocument {
  readonly document: GeneratedDocument;
  readonly containerTitle: string | null;
  readonly containerKind: "chat" | "code";
  readonly isDefaultChat: boolean;
}

export interface RegisterDocumentInput {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  /** The requested (sanitized) name: the logical file identity of this notebook. */
  readonly logicalName: string;
  /** The on-disk name, which a collision may have renamed (`report (2).docx`). */
  readonly fileName: string;
  readonly format: DocumentFormat;
  readonly template: DocumentTemplateId | null;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly sizeBytes: number;
  readonly sourceMode?: ChatSideMode | undefined;
}

export interface RegisteredDocument {
  readonly document: GeneratedDocument;
  /** True when an existing live row was updated in place rather than inserted. */
  readonly rebuilt: boolean;
}

export class ChatDocumentStore extends Context.Service<
  ChatDocumentStore,
  {
    /** The live row for a requested logical name, if this notebook already built one. */
    readonly findLive: (
      projectId: ProjectId,
      logicalName: string,
    ) => Effect.Effect<Option.Option<GeneratedDocument>, ChatDocumentStoreError>;
    /**
     * Inserts the notebook's first build of a name, or updates the existing row in place with a
     * new `buildId` — never a second live row for the same name.
     */
    readonly register: (
      input: RegisterDocumentInput,
    ) => Effect.Effect<RegisteredDocument, ChatDocumentStoreError>;
    readonly get: (
      documentId: DocumentId,
    ) => Effect.Effect<Option.Option<GeneratedDocument>, ChatDocumentStoreError>;
    readonly listByThread: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<GeneratedDocument>, ChatDocumentStoreError>;
    /** Every live document across all containers, joined with its project metadata. */
    readonly listAllLive: () => Effect.Effect<
      ReadonlyArray<LiveChatDocument>,
      ChatDocumentStoreError
    >;
    /** Soft-deletes a live document row; leaves the generated file on disk untouched. */
    readonly softDelete: (documentId: DocumentId) => Effect.Effect<boolean, ChatDocumentStoreError>;
    /** Notebooks are projects with `kind = 'chat'`; absent kind reads as `'code'`. */
    readonly projectKind: (
      projectId: ProjectId,
    ) => Effect.Effect<Option.Option<"chat" | "code">, ChatDocumentStoreError>;
  }
>()("von/documents/ChatDocumentStore") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.mapError((cause) => new ChatDocumentStoreError({ operation, cause })));

  const selectLive = SqlSchema.findAll({
    Request: Schema.Struct({
      projectId: ProjectId,
      logicalName: Schema.String,
    }),
    Result: ChatDocumentDbRow,
    execute: (request) => sql`
      SELECT
        document_id AS "documentId",
        project_id AS "projectId",
        thread_id AS "threadId",
        logical_name AS "logicalName",
        file_name AS "fileName",
        format,
        template,
        relative_path AS "relativePath",
        absolute_path AS "absolutePath",
        size_bytes AS "sizeBytes",
        build_id AS "buildId",
        source_mode AS "sourceMode",
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        deleted_at AS "deletedAt"
      FROM chat_documents
      WHERE ${sql.and([
        sql`project_id = ${request.projectId}`,
        sql`logical_name = ${request.logicalName}`,
        sql`deleted_at IS NULL`,
      ])}
      LIMIT 1
    `,
  });

  const findLive: ChatDocumentStore["Service"]["findLive"] = (projectId, logicalName) =>
    selectLive({ projectId, logicalName }).pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) =>
        rows[0] === undefined ? Option.none() : Option.some(decodeRow(rows[0])),
      ),
      mapError("findLive"),
    );

  const register: ChatDocumentStore["Service"]["register"] = Effect.fn(
    "ChatDocumentStore.register",
  )(function* (input) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const sourceMode: ChatSideMode = input.sourceMode ?? "chat";
    const existing = yield* findLive(input.projectId, input.logicalName);
    if (Option.isSome(existing)) {
      const row = existing.value;
      const buildId = `build_${NodeCrypto.randomUUID()}`;
      yield* sql`
          UPDATE chat_documents SET
            thread_id = ${input.threadId},
            file_name = ${input.fileName},
            format = ${input.format},
            template = ${input.template},
            relative_path = ${input.relativePath},
            absolute_path = ${input.absolutePath},
            size_bytes = ${input.sizeBytes},
            build_id = ${buildId},
            source_mode = ${sourceMode},
            updated_at = ${now}
          WHERE document_id = ${row.documentId}
        `.pipe(Effect.asVoid, mapError("register.update"));
      return {
        document: { ...row, ...input, sourceMode, buildId, updatedAt: now },
        rebuilt: true,
      };
    }
    const documentId = DocumentId.make(`doc_${NodeCrypto.randomUUID()}`);
    const buildId = `build_${NodeCrypto.randomUUID()}`;
    yield* sql`
        INSERT INTO chat_documents (
          document_id, project_id, thread_id, logical_name, file_name, format, template,
          relative_path, absolute_path, size_bytes, build_id, source_mode,
          created_at, updated_at, deleted_at
        )
        VALUES (
          ${documentId}, ${input.projectId}, ${input.threadId}, ${input.logicalName}, ${input.fileName},
          ${input.format}, ${input.template}, ${input.relativePath}, ${input.absolutePath},
          ${input.sizeBytes}, ${buildId}, ${sourceMode}, ${now}, ${now}, NULL
        )
      `.pipe(Effect.asVoid, mapError("register.insert"));
    return {
      document: {
        documentId,
        projectId: input.projectId,
        threadId: input.threadId,
        logicalName: input.logicalName,
        fileName: input.fileName,
        format: input.format,
        template: input.template,
        relativePath: input.relativePath,
        absolutePath: input.absolutePath,
        sizeBytes: input.sizeBytes,
        buildId,
        sourceMode,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      rebuilt: false,
    };
  }, mapError("register"));

  const get: ChatDocumentStore["Service"]["get"] = Effect.fn("ChatDocumentStore.get")(
    function* (documentId) {
      const rows = yield* sql`
      SELECT
        document_id AS "documentId",
        project_id AS "projectId",
        thread_id AS "threadId",
        logical_name AS "logicalName",
        file_name AS "fileName",
        format,
        template,
        relative_path AS "relativePath",
        absolute_path AS "absolutePath",
        size_bytes AS "sizeBytes",
        build_id AS "buildId",
        source_mode AS "sourceMode",
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        deleted_at AS "deletedAt"
      FROM chat_documents
      WHERE document_id = ${documentId}
      LIMIT 1
    `.pipe(mapError("get"));
      const row = rows[0];
      if (row === undefined) return Option.none();
      return Option.some(decodeRow(row));
    },
  );

  const listByThread: ChatDocumentStore["Service"]["listByThread"] = Effect.fn(
    "ChatDocumentStore.listByThread",
  )(function* (threadId) {
    const rows = yield* sql`
      SELECT
        document_id AS "documentId",
        project_id AS "projectId",
        thread_id AS "threadId",
        logical_name AS "logicalName",
        file_name AS "fileName",
        format,
        template,
        relative_path AS "relativePath",
        absolute_path AS "absolutePath",
        size_bytes AS "sizeBytes",
        build_id AS "buildId",
        source_mode AS "sourceMode",
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        deleted_at AS "deletedAt"
      FROM chat_documents
      WHERE thread_id = ${threadId} AND deleted_at IS NULL
      ORDER BY updated_at DESC
    `.pipe(mapError("listByThread"));
    return rows.map((row) => toGeneratedDocument(decodeRow(row)));
  });

  const listAllLive: ChatDocumentStore["Service"]["listAllLive"] = Effect.fn(
    "ChatDocumentStore.listAllLive",
  )(function* () {
    const rows = yield* sql`
      SELECT
        d.document_id AS "documentId",
        d.project_id AS "projectId",
        d.thread_id AS "threadId",
        d.logical_name AS "logicalName",
        d.file_name AS "fileName",
        d.format,
        d.template,
        d.relative_path AS "relativePath",
        d.absolute_path AS "absolutePath",
        d.size_bytes AS "sizeBytes",
        d.build_id AS "buildId",
        d.source_mode AS "sourceMode",
        d.created_at AS "createdAt",
        d.updated_at AS "updatedAt",
        d.deleted_at AS "deletedAt",
        p.title AS "containerTitle",
        p.kind AS "containerKind",
        p.is_default_chat AS "containerIsDefaultChat"
      FROM chat_documents d
      LEFT JOIN projection_projects p ON p.project_id = d.project_id
      WHERE d.deleted_at IS NULL
      ORDER BY d.updated_at DESC, d.created_at DESC, d.document_id DESC
    `.pipe(NodeSqliteClient.readOnly, mapError("listAllLive"));
    return rows.map((raw) => {
      const row = decodeLiveRow(raw);
      return {
        document: toGeneratedDocument(row),
        containerTitle: row.containerTitle,
        containerKind: row.containerKind === "chat" ? ("chat" as const) : ("code" as const),
        isDefaultChat: row.containerIsDefaultChat === 1,
      };
    });
  });

  const softDelete: ChatDocumentStore["Service"]["softDelete"] = Effect.fn(
    "ChatDocumentStore.softDelete",
  )(function* (documentId) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const existing = yield* sql<{ readonly documentId: string }>`
      SELECT document_id AS "documentId"
      FROM chat_documents
      WHERE document_id = ${documentId} AND deleted_at IS NULL
      LIMIT 1
    `.pipe(mapError("softDelete.check"));
    if (existing.length === 0) return false;
    yield* sql`
      UPDATE chat_documents
      SET deleted_at = ${now}, updated_at = ${now}
      WHERE document_id = ${documentId} AND deleted_at IS NULL
    `.pipe(Effect.asVoid, mapError("softDelete.update"));
    return true;
  });

  const projectKind: ChatDocumentStore["Service"]["projectKind"] = Effect.fn(
    "ChatDocumentStore.projectKind",
  )(function* (projectId) {
    const rows = yield* sql<{ readonly kind: string | null }>`
      SELECT kind FROM projection_projects WHERE project_id = ${projectId} LIMIT 1
    `.pipe(mapError("projectKind"));
    const row = rows[0];
    if (row === undefined) return Option.none();
    return Option.some(row.kind === "chat" ? ("chat" as const) : ("code" as const));
  });

  return ChatDocumentStore.of({
    findLive,
    register,
    get,
    listByThread,
    listAllLive,
    softDelete,
    projectKind,
  });
});

export const layer = Layer.effect(ChatDocumentStore, make);
