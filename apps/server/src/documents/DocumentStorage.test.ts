// @effect-diagnostics nodeBuiltinImport:off -- Tests verify real files on disk, so the raw fs and path modules are the point here.
import { layer } from "@effect/vitest";
import { ProjectId, ThreadId } from "@von/contracts";
import * as NodePathModule from "@effect/platform-node-shared/NodePath";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as HostProcess from "@von/shared/HostProcess";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";

import { DocumentStorage } from "./DocumentStorage.ts";
import * as DocumentStorageModule from "./DocumentStorage.ts";

/**
 * Storage unit tests over an injectable Documents root: the HomeDirectory reference is pointed at
 * a temp folder, so generated files must land under `<temp>/Documents/Von/<notebook>/` and
 * nowhere else. The store runs on an in-memory sqlite client with the real chat_documents schema.
 * The layer rebuilds per test, so each test gets a fresh temp home and a fresh database.
 */

class TestFsError extends Schema.TaggedError<TestFsError, { readonly brand: unique symbol }>()(
  "TestFsError",
  {
    cause: Schema.Defect(),
  },
) {}

/** Test file operations wrap their failure, so a failed assertion shows the real cause. */
const fsTry = <A>(operation: () => Promise<A>): Effect.Effect<A, TestFsError> =>
  Effect.tryPromise({ try: operation, catch: (cause) => new TestFsError({ cause }) });

const clientLayer = NodeSqliteClient.layer({ filename: ":memory:" }).pipe(Layer.orDie);

// The minimal tables ChatDocumentStore reads and writes; these unit tests do not need the whole
// migration history.
const schemaSetup = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE IF NOT EXISTS projection_projects (project_id TEXT PRIMARY KEY)`;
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

const makeStorageLayer = (home: string): Layer.Layer<DocumentStorage> =>
  DocumentStorageModule.layerDocumentStorage.pipe(
    Layer.provide(schemaSetup.pipe(Layer.provideMerge(clientLayer))),
    // provideMerge keeps FileSystem/Path/HomeDirectory in the resulting context, so storage.build
    // (and the tests) resolve the real Node filesystem and the temp home instead of the vitest
    // test-environment defaults.
    Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePathModule.layer)),
    Layer.provideMerge(Layer.succeed(HostProcess.HomeDirectory, home)),
    Layer.orDie,
  );

// A temp home is created when the layer builds and removed when its scope closes, so every test
// sees a clean Documents root and nothing leaks into the real home directory.
const storageTestLayer = Layer.unwrap(
  Effect.gen(function* () {
    const home = yield* Effect.acquireRelease(
      fsTry(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "deck-documents-"))),
      (home) => fsTry(() => NodeFSP.rm(home, { recursive: true, force: true })).pipe(Effect.orDie),
    );
    return makeStorageLayer(home);
  }),
);

layer(storageTestLayer, { buildPerTest: true })("DocumentStorage", (it) => {
  const projectId = ProjectId.make("proj_test");
  const threadId = ThreadId.make("thread_test");

  const notebookFolder = Effect.map(HostProcess.HomeDirectory, (home) =>
    NodePath.join(home, "Documents", "Von", "My Notebook"),
  );

  const buildDocx = Effect.fn("DocumentStorage.test.buildDocx")(function* (
    fileName: string,
    title = "Quarterly Report",
  ) {
    const storage = yield* DocumentStorage;
    const notebook = yield* notebookFolder;
    return yield* storage.build(
      { projectId, workspaceRoot: notebook },
      {
        fileName,
        format: "docx",
        threadId,
        content: {
          title,
          blocks: [{ type: "paragraph", text: title }],
          sheets: [],
          slides: [],
          archiveMembers: [],
        },
      },
    );
  });

  it.effect("lands generated files in Documents/Von/<notebook>/ and registers them", () =>
    Effect.gen(function* () {
      const home = yield* HostProcess.HomeDirectory;
      const notebook = yield* notebookFolder;
      const stored = yield* buildDocx("report");
      expect(stored.rebuilt).toBe(false);
      const { document } = stored;
      expect(document.documentId).toMatch(/^doc_/u);
      expect(document.fileName).toBe("report.docx");
      expect(document.absolutePath).toBe(NodePath.join(notebook, "report.docx"));
      expect(document.relativePath).toBe("Von/My Notebook/report.docx");
      expect(document.sizeBytes).toBeGreaterThan(0);
      const bytes = yield* fsTry(() => NodeFSP.readFile(document.absolutePath));
      // A docx is a zip container: the magic bytes are the local file header.
      expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
      expect(home).toContain("deck-documents-");
    }),
  );

  it.effect("adds the format extension when the name omits it", () =>
    Effect.gen(function* () {
      const stored = yield* buildDocx("agenda");
      expect(stored.document.fileName).toBe("agenda.docx");
    }),
  );

  it.effect("keeps hostile file names inside the notebook folder", () =>
    Effect.gen(function* () {
      const home = yield* HostProcess.HomeDirectory;
      const notebook = yield* notebookFolder;
      const cases: ReadonlyArray<readonly [string, string]> = [
        ["CON", "Document.docx"],
        ["../escape", "escape.docx"],
        ["name <3>.docx", "name -3.docx"],
        ["Café Résumé ☕", "Café Résumé ☕.docx"],
      ];
      for (const [requested, expectedName] of cases) {
        const stored = yield* buildDocx(requested);
        expect(stored.document.fileName).toBe(expectedName);
        expect(NodePath.resolve(stored.document.absolutePath)).toBe(
          NodePath.resolve(NodePath.join(notebook, expectedName)),
        );
      }
      // Nothing escaped the notebook folder: no file appeared at the home or documents root.
      // readdir order is unspecified, so both sides are sorted before the comparison.
      const escaped = (yield* fsTry(() => NodeFSP.readdir(home, { recursive: true })))
        .filter((entry) => entry.endsWith(".docx"))
        .sort();
      expect(escaped).toEqual(
        [
          NodePath.join("Documents", "Von", "My Notebook", "Document.docx"),
          NodePath.join("Documents", "Von", "My Notebook", "escape.docx"),
          NodePath.join("Documents", "Von", "My Notebook", "name -3.docx"),
          NodePath.join("Documents", "Von", "My Notebook", "Café Résumé ☕.docx"),
        ].sort(),
      );
    }),
  );

  it.effect("caps very long names instead of writing an over-long path", () =>
    Effect.gen(function* () {
      const stored = yield* buildDocx(`${"A".repeat(300)} budget`);
      expect(NodePath.basename(stored.document.absolutePath).length).toBeLessThanOrEqual(90);
      yield* fsTry(() => NodeFSP.access(stored.document.absolutePath));
    }),
  );

  it.effect("a new name never overwrites an existing file: collisions pick 'report (2).docx'", () =>
    Effect.gen(function* () {
      const notebook = yield* notebookFolder;
      yield* fsTry(() => NodeFSP.mkdir(notebook, { recursive: true }));
      const userFile = NodePath.join(notebook, "report.docx");
      yield* fsTry(() => NodeFSP.writeFile(userFile, "user file, not ours"));
      const stored = yield* buildDocx("report");
      expect(stored.document.fileName).toBe("report (2).docx");
      // The pre-existing user file is untouched.
      expect(yield* fsTry(() => NodeFSP.readFile(userFile, "utf8"))).toBe("user file, not ours");
      expect(yield* fsTry(() => NodeFSP.readFile(stored.document.absolutePath))).toBeTruthy();
    }),
  );

  it.effect("rebuilding the same name overwrites the same path in place", () =>
    Effect.gen(function* () {
      const notebook = yield* notebookFolder;
      const first = yield* buildDocx("report", "First title");
      const second = yield* buildDocx("report", "Second title");
      expect(second.rebuilt).toBe(true);
      expect(second.document.absolutePath).toBe(first.document.absolutePath);
      expect(second.document.documentId).toBe(first.document.documentId);
      const listing = yield* fsTry(() => NodeFSP.readdir(notebook));
      expect(listing.filter((name) => name.endsWith(".docx"))).toEqual(["report.docx"]);
      const bytes = yield* fsTry(() => NodeFSP.readFile(second.document.absolutePath));
      expect(bytes.byteLength).toBe(second.document.sizeBytes);
    }),
  );

  it.effect("refuses to build outside the Documents/Von root", () =>
    Effect.gen(function* () {
      const home = yield* HostProcess.HomeDirectory;
      const storage = yield* DocumentStorage;
      const error = yield* Effect.flip(
        storage.build(
          { projectId, workspaceRoot: NodePath.join(home, "elsewhere", "notebook") },
          {
            fileName: "report",
            format: "docx",
            threadId,
            content: {
              title: "Quarterly Report",
              blocks: [{ type: "paragraph", text: "Quarterly Report" }],
              sheets: [],
              slides: [],
              archiveMembers: [],
            },
          },
        ),
      );
      expect(error.code).toBe("path_outside_notebook");
      const escaped = yield* Effect.flip(
        fsTry(() => NodeFSP.access(NodePath.join(home, "elsewhere"))).pipe(Effect.asSome),
      );
      expect(escaped).toBeTruthy();
    }),
  );

  it.effect("zip members may only read files inside the notebook folder", () =>
    Effect.gen(function* () {
      const notebook = yield* notebookFolder;
      yield* fsTry(() => NodeFSP.mkdir(notebook, { recursive: true }));
      const storage = yield* DocumentStorage;
      const error = yield* Effect.flip(
        storage.build(
          { projectId, workspaceRoot: notebook },
          {
            fileName: "bundle.zip",
            format: "zip",
            threadId,
            content: {
              title: "Bundle",
              blocks: [],
              sheets: [],
              slides: [],
              archiveMembers: [{ name: "stolen.txt", filePath: "../../secret.txt" }],
            },
          },
        ),
      );
      expect(error.code).toBe("path_outside_notebook");
    }),
  );
});
