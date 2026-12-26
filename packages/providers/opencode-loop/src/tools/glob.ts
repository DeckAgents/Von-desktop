// @effect-diagnostics nodeBuiltinImport:off

import * as NodePath from "node:path";

import {
  globToRegex,
  resolvePath,
  truncateToolOutput,
  walkFiles,
  type ToolRegistration,
} from "./common.ts";

export const globTool: ToolRegistration = {
  definition: {
    name: "glob",
    description:
      "Find files in a directory tree matching a glob pattern (e.g. '**/*.ts', '*.json', 'src/*'). Skips .git, node_modules, dist, build, .next.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern (default '*')." },
        path: {
          type: "string",
          description: "Directory path to search (defaults to workspace cwd).",
        },
        limit: { type: "number", description: "Max files returned (default 500)." },
      },
    },
  },
  execute: async (input, ctx) => {
    const dir =
      typeof input["path"] === "string" && input["path"].trim()
        ? resolvePath(ctx.cwd, input["path"])
        : ctx.cwd;
    const pattern =
      typeof input["pattern"] === "string" && input["pattern"].trim()
        ? input["pattern"].trim()
        : "*";
    const limit =
      typeof input["limit"] === "number" && input["limit"] > 0
        ? Math.min(2000, Math.floor(input["limit"]))
        : 500;
    const all: string[] = [];
    await walkFiles(dir, all, Math.max(limit * 4, 2000));
    const regex = pattern === "*" ? null : globToRegex(pattern);
    const matched = all
      .filter((file) => {
        if (!regex) return true;
        const rel = NodePath.relative(dir, file).replace(/\\/g, "/");
        return regex.test(NodePath.basename(file)) || regex.test(rel) || regex.test(file);
      })
      .sort((a, b) => a.localeCompare(b));
    const sliced = matched.slice(0, limit);
    if (sliced.length === 0) return "(no matching files)";
    const tail =
      matched.length > sliced.length
        ? `\n\n[showing ${sliced.length} of ${matched.length} matches]`
        : "";
    return truncateToolOutput(`${sliced.join("\n")}${tail}`);
  },
};
