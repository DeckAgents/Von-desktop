import { OrchestratorMcpFailure } from "@von/contracts";
import * as Effect from "effect/Effect";

import * as SkillRegistryService from "../../../skills/SkillRegistryService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { SkillsToolkit } from "./tools.ts";

const toMcpFailure = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(SkillsToolkit, {
  skills_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const skills = yield* SkillRegistryService.SkillRegistryService;
      return yield* skills
        .list(input.projectPath ? { projectPath: input.projectPath } : {})
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  skills_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const skills = yield* SkillRegistryService.SkillRegistryService;
      return yield* skills
        .read({
          skillId: input.skillId,
          ...(input.projectPath ? { projectPath: input.projectPath } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  skills_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const skills = yield* SkillRegistryService.SkillRegistryService;
      return yield* skills
        .create({
          name: input.name,
          description: input.description,
          scope: input.scope,
          body: input.body,
          ...(input.projectPath ? { projectPath: input.projectPath } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),

  skills_install: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const skills = yield* SkillRegistryService.SkillRegistryService;
      return yield* skills
        .importFromUrl({
          url: input.url,
          scope: input.scope,
          confirm: true,
          ...(input.projectPath ? { projectPath: input.projectPath } : {}),
        })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),
});
