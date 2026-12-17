import { layer } from "@effect/vitest";
import { DocumentId, ProjectId, ThreadId } from "@deckcode/contracts";
import * as NodeSqliteClient from "@deckcode/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { expect } from "vite-plus/test";

import { ChatDocumentStore, layer as layerChatDocumentStore } from "./ChatDocumentStore.ts";

const clientLayer = NodeSqliteClient.layer({ filename: ":memory:" }).pipe(Layer.orDie);

const schemaSetup = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE IF NOT EXISTS projection_projects (
        project_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'code',
        is_default_chat INTEGER NOT NULL DEFAULT 0
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS chat_documents (
        document_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        logical_name TEXT NOT NULL DEFAULT '',
        file_name TEXT NOT NULL,
        format TEXT NOT NULL,
        template TEXT,
        relative_path TEXT NOT NULL,
        absolute_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        build_id TEXT NOT NULL,
        source_mode TEXT NOT NULL DEFAULT 'chat',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )
    `;
    yield* sql`
      CREATE UNIQUE INDEX IF NOT EXISTS chat_documents_project_logical
      ON chat_documents (project_id, logical_name) WHERE deleted_at IS NULL
    `;
  }),
).pipe(Layer.provide(clientLayer), Layer.orDie);

const storeTestLayer = layerChatDocumentStore.pipe(
  Layer.provideMerge(schemaSetup.pipe(Layer.provideMerge(clientLayer))),
  Layer.orDie,
);

layer(storeTestLayer, { buildPerTest: true })("ChatDocumentStore", (it) => {
  const defaultProjectId = ProjectId.make("proj_default_chats");
  const notebookProjectId = ProjectId.make("proj_notebook_q4");
  const codeProjectId = ProjectId.make("proj_code_repo");
  const threadA = ThreadId.make("thread_a");
  const threadB = ThreadId.make("thread_b");
  const threadC = ThreadId.make("thread_c");

  const seedContainers = Effect.fn("ChatDocumentStore.test.seedContainers")(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_projects (project_id, title, kind, is_default_chat)
      VALUES
        (${defaultProjectId}, 'Chats', 'chat', 1),
        (${notebookProjectId}, 'Q4 Planning', 'chat', 0),
        (${codeProjectId}, 'Von', 'code', 0)
    `;
  });

  it.effect(
    "listAllLive joins documents across multiple containers with default chat metadata",
    () =>
      Effect.gen(function* () {
        yield* seedContainers();
        const store = yield* ChatDocumentStore;
        const sql = yield* SqlClient.SqlClient;

        const first = yield* store.register({
          projectId: defaultProjectId,
          threadId: threadA,
          logicalName: "summary.docx",
          fileName: "summary.docx",
          format: "docx",
          template: "brief",
          relativePath: "Von/Chats/summary.docx",
          absolutePath: "/Users/me/Documents/Von/Chats/summary.docx",
          sizeBytes: 1200,
        });
        const second = yield* store.register({
          projectId: notebookProjectId,
          threadId: threadB,
          logicalName: "budget.xlsx",
          fileName: "budget.xlsx",
          format: "xlsx",
          template: "budget",
          relativePath: "Von/Q4 Planning/budget.xlsx",
          absolutePath: "/Users/me/Documents/Von/Q4 Planning/budget.xlsx",
          sizeBytes: 3400,
        });
        const third = yield* store.register({
          projectId: codeProjectId,
          threadId: threadC,
          logicalName: "architecture.pdf",
          fileName: "architecture.pdf",
          format: "pdf",
          template: null,
          relativePath: "Von/Von/architecture.pdf",
          absolutePath: "/Users/me/Documents/Von/Von/architecture.pdf",
          sizeBytes: 9800,
        });

        // Set deterministic timestamps to verify newest-first ordering.
        yield* sql`UPDATE chat_documents SET created_at = '2026-01-01T10:00:00.000Z', updated_at = '2026-01-01T10:00:00.000Z' WHERE document_id = ${first.document.documentId}`;
        yield* sql`UPDATE chat_documents SET created_at = '2026-01-02T10:00:00.000Z', updated_at = '2026-01-02T10:00:00.000Z' WHERE document_id = ${second.document.documentId}`;
        yield* sql`UPDATE chat_documents SET created_at = '2026-01-03T10:00:00.000Z', updated_at = '2026-01-03T10:00:00.000Z' WHERE document_id = ${third.document.documentId}`;

        const rows = yield* store.listAllLive();
        expect(rows.map((r) => r.document.fileName)).toEqual([
          "architecture.pdf",
          "budget.xlsx",
          "summary.docx",
        ]);

        expect(rows[0]).toMatchObject({
          containerTitle: "Von",
          containerKind: "code",
          isDefaultChat: false,
        });
        expect(rows[1]).toMatchObject({
          containerTitle: "Q4 Planning",
          containerKind: "chat",
          isDefaultChat: false,
        });
        expect(rows[2]).toMatchObject({
          containerTitle: "Chats",
          containerKind: "chat",
          isDefaultChat: true,
        });
      }),
  );

  it.effect(
    "listAllLive excludes soft-deleted documents and keeps rebuilt documents deduplicated",
    () =>
      Effect.gen(function* () {
        yield* seedContainers();
        const store = yield* ChatDocumentStore;

        const built = yield* store.register({
          projectId: notebookProjectId,
          threadId: threadB,
          logicalName: "deck.pptx",
          fileName: "deck.pptx",
          format: "pptx",
          template: "deck",
          relativePath: "Von/Q4 Planning/deck.pptx",
          absolutePath: "/Users/me/Documents/Von/Q4 Planning/deck.pptx",
          sizeBytes: 2000,
        });

        // Rebuilding updates in place rather than producing a second live row.
        const rebuilt = yield* store.register({
          projectId: notebookProjectId,
          threadId: threadB,
          logicalName: "deck.pptx",
          fileName: "deck.pptx",
          format: "pptx",
          template: "deck",
          relativePath: "Von/Q4 Planning/deck.pptx",
          absolutePath: "/Users/me/Documents/Von/Q4 Planning/deck.pptx",
          sizeBytes: 4200,
        });
        expect(rebuilt.rebuilt).toBe(true);
        expect(rebuilt.document.documentId).toBe(built.document.documentId);

        const kept = yield* store.register({
          projectId: defaultProjectId,
          threadId: threadA,
          logicalName: "notes.md",
          fileName: "notes.md",
          format: "md",
          template: null,
          relativePath: "Von/Chats/notes.md",
          absolutePath: "/Users/me/Documents/Von/Chats/notes.md",
          sizeBytes: 512,
        });

        const beforeDelete = yield* store.listAllLive();
        expect(beforeDelete).toHaveLength(2);
        const deckRow = beforeDelete.find(
          (r) => r.document.documentId === built.document.documentId,
        );
        expect(deckRow?.document.sizeBytes).toBe(4200);
        expect(deckRow?.document.buildId).toBe(rebuilt.document.buildId);

        // Soft-deleting removes the document from listAllLive, findLive, and listByThread.
        expect(yield* store.softDelete(built.document.documentId)).toBe(true);
        expect(yield* store.softDelete(built.document.documentId)).toBe(false);
        expect(yield* store.softDelete(DocumentId.make("doc_missing"))).toBe(false);

        const afterDelete = yield* store.listAllLive();
        expect(afterDelete.map((r) => r.document.documentId)).toEqual([kept.document.documentId]);
        expect(Option.isNone(yield* store.findLive(notebookProjectId, "deck.pptx"))).toBe(true);
        expect(yield* store.listByThread(threadB)).toEqual([]);
      }),
  );

  it.effect("listAllLive handles documents whose project row is missing", () =>
    Effect.gen(function* () {
      const store = yield* ChatDocumentStore;
      const orphanProjectId = ProjectId.make("proj_orphan");

      yield* store.register({
        projectId: orphanProjectId,
        threadId: threadA,
        logicalName: "page.html",
        fileName: "page.html",
        format: "html",
        template: null,
        relativePath: "Von/Orphan/page.html",
        absolutePath: "/Users/me/Documents/Von/Orphan/page.html",
        sizeBytes: 800,
      });

      const rows = yield* store.listAllLive();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        containerTitle: null,
        containerKind: "code",
        isDefaultChat: false,
      });
    }),
  );
});
