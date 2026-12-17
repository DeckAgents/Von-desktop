import {
  type ChatSideMode,
  DocumentBuildError,
  type CreateDocumentInput,
  type GeneratedDocument,
  ProjectId,
  ThreadId,
} from "@deckcode/contracts";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The member reader runs inside a plain promise, where the FileSystem service cannot reach.
import * as NodeFSP from "node:fs/promises";

import { buildDocument } from "./buildDocument.ts";
import { formatExtension } from "./buildDocument.ts";
import { ChatDocumentStore, layer as layerChatDocumentStore } from "./ChatDocumentStore.ts";
import { collisionCandidate, fallbackDocumentName, sanitizeFileBaseName } from "./sanitize.ts";

/**
 * Document storage: files land in the notebook's folder under `<Documents>/Von/`, hostile
 * names are sanitized, a new name never overwrites anything (` (2)`, ` (3)`, …), and a rebuild of
 * an existing logical file overwrites its own path in place. Nothing here ever deletes a file.
 */

export interface NotebookTarget {
  readonly projectId: ProjectId;
  /** The notebook folder (under Documents/Von) or code project workspace root. */
  readonly workspaceRoot: string;
  /** Mode of the originating thread; defaults to "chat" for backwards compatibility. */
  readonly sourceMode?: ChatSideMode | undefined;
}

export interface BuildRequest extends CreateDocumentInput {
  readonly threadId: ThreadId;
}

export interface StoredDocument {
  readonly document: GeneratedDocument;
  /** True when an existing logical file was rebuilt rather than newly created. */
  readonly rebuilt: boolean;
}

export class DocumentStorage extends Context.Service<
  DocumentStorage,
  {
    /**
     * Builds the file and registers it. The same requested name in the same notebook rebuilds in
     * place; a new name picks the first free `name (n).ext` on disk.
     */
    readonly build: (
      notebook: NotebookTarget,
      request: BuildRequest,
    ) => Effect.Effect<StoredDocument, DocumentBuildError>;
  }
>()("deck/documents/DocumentStorage") {}

const isDocumentBuildError = Schema.is(DocumentBuildError);

export const makeDocumentStorage = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* ChatDocumentStore;

  const makeError = (
    code: "write_failed" | "path_outside_notebook" | "invalid_content",
    detail: string,
  ): DocumentBuildError => new DocumentBuildError({ code, detail });

  const build: DocumentStorage["Service"]["build"] = Effect.fn("DocumentStorage.build")(
    function* (notebook, request) {
      const sourceMode: ChatSideMode = notebook.sourceMode ?? "chat";
      const notebookFolder = path.resolve(notebook.workspaceRoot);
      let relativeFolderPrefix: string | null = null;
      if (sourceMode === "chat") {
        const documentsRoot = yield* Effect.map(HostProcess.HomeDirectory, (home) =>
          path.join(home, "Documents", "Von"),
        );
        // The notebook folder must stay under the documents root, whatever the record says.
        const relativeNotebook = path.relative(path.resolve(documentsRoot), notebookFolder);
        if (
          relativeNotebook.startsWith("..") ||
          path.isAbsolute(relativeNotebook) ||
          relativeNotebook.length === 0
        ) {
          return yield* makeError(
            "path_outside_notebook",
            "The notebook folder is not under the Documents/Von root.",
          );
        }
        relativeFolderPrefix = `Von/${relativeNotebook.split(path.sep).join("/")}`;
      }
      yield* fileSystem
        .makeDirectory(notebookFolder, { recursive: true })
        .pipe(
          Effect.mapError(() =>
            makeError(
              "write_failed",
              `The target folder could not be created at ${notebookFolder}.`,
            ),
          ),
        );

      // The logical name: sanitized, with the format's extension forced on.
      const extension = formatExtension(request.format);
      const withoutFormatExtension = request.fileName.replace(
        /\.(docx|xlsx|pptx|pdf|csv|md|html|zip)$/iu,
        "",
      );
      const base = sanitizeFileBaseName(withoutFormatExtension);
      const logicalName =
        base === sanitizeFileBaseName("") ? fallbackDocumentName(extension) : `${base}${extension}`;

      const existing = yield* store
        .findLive(notebook.projectId, logicalName)
        .pipe(Effect.mapError((cause) => makeError("write_failed", cause.message)));

      let targetPath: string;
      if (existing._tag === "Some") {
        // Rebuild: one file, one row. Never a ` (2)` copy of an existing document.
        targetPath = existing.value.absolutePath;
      } else {
        // A new name: the first free candidate on disk. An untracked user file with the same
        // name is never overwritten, so the check is the disk, not the table.
        let attempt = 1;
        for (;;) {
          const candidate = path.join(notebookFolder, collisionCandidate(logicalName, attempt));
          if (!(yield* fileSystem.exists(candidate).pipe(Effect.orDie))) {
            targetPath = candidate;
            break;
          }
          attempt += 1;
          if (attempt > 999) {
            return yield* makeError("write_failed", "No free file name in the notebook folder.");
          }
        }
      }

      const readMember = async (memberPath: string): Promise<Uint8Array> => {
        // Zip members may only pull files that are already inside the notebook folder.
        if (path.isAbsolute(memberPath)) {
          throw makeError(
            "path_outside_notebook",
            `Archive member ${memberPath} is outside the notebook folder.`,
          );
        }
        const resolved = path.resolve(notebookFolder, memberPath);
        if (path.relative(notebookFolder, resolved).startsWith("..")) {
          throw makeError(
            "path_outside_notebook",
            `Archive member ${memberPath} is outside the notebook folder.`,
          );
        }
        try {
          return new Uint8Array(await NodeFSP.readFile(resolved));
        } catch {
          throw makeError("invalid_content", `Archive member ${memberPath} could not be read.`);
        }
      };

      const bytes = yield* Effect.tryPromise({
        try: () => buildDocument(request, { readMember }),
        catch: (cause) =>
          isDocumentBuildError(cause)
            ? cause
            : makeError("invalid_content", `The document could not be built: ${String(cause)}`),
      });

      yield* fileSystem
        .writeFile(targetPath, bytes, { flag: "w" })
        .pipe(
          Effect.mapError(() =>
            makeError("write_failed", `The file could not be written to ${targetPath}.`),
          ),
        );

      const registered = yield* store
        .register({
          projectId: notebook.projectId,
          threadId: request.threadId,
          logicalName,
          fileName: path.basename(targetPath),
          format: request.format,
          template: request.template ?? null,
          relativePath:
            relativeFolderPrefix !== null
              ? `${relativeFolderPrefix}/${path.basename(targetPath)}`
              : path.basename(targetPath),
          absolutePath: targetPath,
          sizeBytes: bytes.byteLength,
          sourceMode,
        })
        .pipe(Effect.mapError((cause) => makeError("write_failed", cause.message)));
      return registered;
    },
  );

  return DocumentStorage.of({ build });
});

export const layerDocumentStorage = Layer.effect(DocumentStorage, makeDocumentStorage).pipe(
  Layer.provide(layerChatDocumentStore),
);
