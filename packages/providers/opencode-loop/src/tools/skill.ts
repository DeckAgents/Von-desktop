import { discoverSkills, loadSkillContent } from "../skills/discovery.ts";
import { ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

export function makeSkillTool(cwd: string): ToolRegistration {
  return {
    definition: {
      name: "skill",
      description:
        "Load a discovered SKILL.md instruction package by name (or read one of its supporting files via resource).",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Skill name from <available_skills>." },
          resource: {
            type: "string",
            description: "Optional relative path to a supporting file inside the skill directory.",
          },
        },
        required: ["name"],
      },
    },
    execute: async (input, ctx) => {
      const name = typeof input["name"] === "string" ? input["name"].trim() : "";
      if (!name) throw new ToolError("skill requires a non-empty name");
      const resource =
        typeof input["resource"] === "string" && input["resource"].trim()
          ? input["resource"].trim()
          : undefined;
      const skills = discoverSkills(ctx.cwd || cwd);
      const match = skills.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (!match) {
        const available = skills.map((s) => s.name).join(", ") || "(none)";
        throw new ToolError(`Skill "${name}" not found. Available skills: ${available}`);
      }
      try {
        return truncateToolOutput(loadSkillContent(match, resource));
      } catch (err) {
        throw new ToolError(err instanceof Error ? err.message : String(err));
      }
    },
  };
}
