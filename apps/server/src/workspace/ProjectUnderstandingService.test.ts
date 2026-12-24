// @effect-diagnostics nodeBuiltinImport:off -- Test fixture creates a temporary workspace directory on disk.
import { ProjectId } from "@von/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProjectUnderstandingService from "./ProjectUnderstandingService.ts";

describe("ProjectUnderstandingService", () => {
  it.layer(ProjectUnderstandingService.layer.pipe(Layer.provide(Sqlite.layerMemory)), {
    buildPerTest: true,
  })("local semantic & incremental index", (it) => {
    it.effect("surfaces billing/invoices/payments for a 'refunds' query and respects pause", () =>
      Effect.gen(function* () {
        const service = yield* ProjectUnderstandingService.ProjectUnderstandingService;
        const projectId = ProjectId.make("proj-understanding-1");
        const tmpDir = yield* Effect.promise(() =>
          NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "deck-proj-idx-")),
        );
        try {
          yield* Effect.promise(async () => {
            await NodeFSP.mkdir(NodePath.join(tmpDir, "src"), { recursive: true });
            await NodeFSP.writeFile(
              NodePath.join(tmpDir, "src", "billing.ts"),
              "export function createInvoice() { return 'payment'; }",
            );
            await NodeFSP.writeFile(
              NodePath.join(tmpDir, "src", "readme.ts"),
              "export const title = 'hello';",
            );
          });

          const state = yield* service.indexWorkspace({ projectId, workspacePath: tmpDir });
          expect(state.status).toBe("ready");
          expect(state.fileCount).toBe(2);

          const related = yield* service.queryRelated({
            projectId,
            query: "Where do we handle refunds?",
          });
          expect(related.some((f) => f.relativePath.includes("billing.ts") && f.related)).toBe(
            true,
          );

          const paused = yield* service.setPaused({ projectId, paused: true });
          expect(paused.status).toBe("paused");
        } finally {
          yield* Effect.promise(() => NodeFSP.rm(tmpDir, { recursive: true, force: true }));
        }
      }),
    );
  });
});
