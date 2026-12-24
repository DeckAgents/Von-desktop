import { OrchestratorMcpFailure } from "@von/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as DocumentStorage from "../../../documents/DocumentStorage.ts";
import { ChatDocumentStore } from "../../../documents/ChatDocumentStore.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { DocumentToolkit } from "./tools.ts";

/**
 * `create_document` acts as its calling thread: the notebook comes from the thread's project, so
 * a caller outside a notebook chat has nowhere to put the file and is refused.
 */

const handlers = {
  create_document: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const context = yield* loadCaller();
      const caller = context.caller;
      if (caller === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "create_document runs inside a notebook chat thread; there is no thread here to build the file for.",
        });
      }
      const store = yield* ChatDocumentStore;
      const kind = yield* store.projectKind(caller.projectId).pipe(Effect.mapError(unavailable));
      const isChatThread =
        caller.workspaceMode === "chat" || Option.getOrElse(kind, () => "code" as const) === "chat";
      const sourceMode = isChatThread ? ("chat" as const) : ("code" as const);
      if (!isChatThread && input.format === "md") {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Markdown files in code projects should be written directly to the repository instead of via create_document.",
        });
      }
      const projects = yield* ProjectService.ProjectService;
      const project = yield* projects.getById(caller.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(project)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project or notebook was not found.",
        });
      }
      const storage = yield* DocumentStorage.DocumentStorage;
      const stored = yield* storage
        .build(
          {
            projectId: caller.projectId,
            workspaceRoot: project.value.workspaceRoot,
            sourceMode,
          },
          { ...input, threadId: caller.id },
        )
        .pipe(
          Effect.mapError((error) =>
            error.code === "invalid_content" || error.code === "path_outside_notebook"
              ? new OrchestratorMcpFailure({ code: "invalid_request", message: error.message })
              : new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      return {
        event: stored.rebuilt ? ("document_rebuilt" as const) : ("document_created" as const),
        document: stored.document,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof DocumentToolkit.tools>;

export const layer = McpToolAccess.toLayer(DocumentToolkit, {
  create_document: handlers.create_document,
});
