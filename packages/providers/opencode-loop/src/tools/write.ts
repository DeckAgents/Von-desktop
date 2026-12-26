// @effect-diagnostics nodeBuiltinImport:off

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { runFormatterForFile } from "../config/formatter.ts";
import {
  createUnifiedDiff,
  resolvePath,
  ToolError,
  truncateToolOutput,
  type ToolRegistration,
} from "./common.ts";

export const writeTool: ToolRegistration = {
  definition: {
    name: "write",
    description:
      "Create, overwrite, or append to a file. Use mode='append' to build large files cleanly in multiple chunks without shelling out. Creates parent directories and captures undo snapshots.",
    parameters: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute or workspace-relative file path." },
        content: { type: "string", description: "Text content to write or append." },
        mode: {
          type: "string",
          enum: ["overwrite", "append"],
          description:
            "Write mode: 'overwrite' (default) replaces the file; 'append' adds to the end.",
        },
      },
      required: ["file_path", "content"],
    },
  },
  execute: async (input, ctx) => {
    const rawPath = input["file_path"] ?? input["path"] ?? input["filePath"];
    const content = input["content"];
    const mode = input["mode"] === "append" ? "append" : "overwrite";
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new ToolError("write requires a non-empty file_path");
    }
    if (typeof content !== "string") {
      throw new ToolError("write requires string content");
    }
    const resolved = resolvePath(ctx.cwd, rawPath);
    const before = await NodeFSP.readFile(resolved, "utf8").catch(() => "");
    const next = mode === "append" ? `${before}${content}` : content;

    ctx.recordSnapshot?.(resolved);
    await NodeFSP.mkdir(NodePath.dirname(resolved), { recursive: true });
    await NodeFSP.writeFile(resolved, next, "utf8");
    const shouldFormat = ctx.formatOnWrite !== false && !ctx.deferFormat;
    const formatted = shouldFormat ? await runFormatterForFile(ctx.cwd, resolved, true) : false;
    const after = formatted ? await NodeFSP.readFile(resolved, "utf8").catch(() => next) : next;
    const diffInfo = createUnifiedDiff(resolved, before, after);
    ctx.onFileChanged?.({
      path: resolved,
      operation: "write",
      before,
      after,
      diff: diffInfo.diff,
      additions: diffInfo.additions,
      deletions: diffInfo.deletions,
    });
    const note = formatted ? " (formatted)" : "";
    const verb = mode === "append" ? "Appended" : "Wrote";
    return truncateToolOutput(
      `${verb} ${content.length} bytes to ${resolved}${note} (total ${after.length} bytes, +${diffInfo.additions} -${diffInfo.deletions}).`,
    );
  },
};
