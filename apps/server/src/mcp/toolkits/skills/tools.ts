import { OrchestratorMcpFailure, TrimmedNonEmptyString } from "@deckcode/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SkillRegistryService from "../../../skills/SkillRegistryService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    SkillRegistryService.SkillRegistryService,
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

export const SkillsToolkit = Toolkit.make(
  Tool.make("skills_list", {
    ...shared,
    description:
      "List installed Von skills across global (~/.agents/skills, ~/.claude/skills) and project scopes.",
    parameters: Schema.Struct({
      projectPath: Schema.optional(Schema.String),
    }),
    success: Schema.Unknown,
  }).annotate(Tool.Destructive, false),

  Tool.make("skills_read", {
    ...shared,
    description: "Read a skill's SKILL.md instructions and file list by skillId.",
    parameters: Schema.Struct({
      skillId: TrimmedNonEmptyString,
      projectPath: Schema.optional(Schema.String),
    }),
    success: Schema.Unknown,
  }).annotate(Tool.Destructive, false),

  Tool.make("skills_create", {
    ...shared,
    description:
      "Create a new reusable SKILL.md skill on disk so it appears in Customize → Skills.",
    parameters: Schema.Struct({
      name: TrimmedNonEmptyString,
      description: Schema.String,
      scope: Schema.Literals(["global", "project"]),
      body: Schema.String,
      projectPath: Schema.optional(Schema.String),
    }),
    success: Schema.Unknown,
  }).annotate(Tool.Destructive, true),

  Tool.make("skills_install", {
    ...shared,
    description:
      "Install a skill from a GitHub URL or raw SKILL.md URL into global or project skills.",
    parameters: Schema.Struct({
      url: TrimmedNonEmptyString,
      scope: Schema.Literals(["global", "project"]),
      projectPath: Schema.optional(Schema.String),
    }),
    success: Schema.Unknown,
  }).annotate(Tool.Destructive, true),
);
