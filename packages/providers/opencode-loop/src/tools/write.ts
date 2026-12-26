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
      "Create or overwrite a file with the provided content. Creates parent directories, captures undo snapshots, and formats when configured.",
    parameters: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute or workspace-relative file path." },
        content: { type: "string", description: "Full file contents to write." },
      },
      required: ["file_path", "content"],
    },
  },
  execute: async (input, ctx) => {
    const rawPath = input["file_path"] ?? input["path"];
    const content = input["content"];
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new ToolError("write requires a non-empty file_path");
    }
    if (typeof content !== "string") {
      throw new ToolError("write requires string content");
    }
    const resolved = resolvePath(ctx.cwd, rawPath);
    const before = await NodeFSP.readFile(resolved, "utf8").catch(() => "");
    ctx.recordSnapshot?.(resolved);
    await NodeFSP.mkdir(NodePath.dirname(resolved), { recursive: true });
    await NodeFSP.writeFile(resolved, content, "utf8");
    const formatted = await runFormatterForFile(ctx.cwd, resolved, ctx.formatOnWrite !== false);
    const after = formatted
      ? await NodeFSP.readFile(resolved, "utf8").catch(() => content)
      : content;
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
    return truncateToolOutput(
      `Wrote ${after.length} bytes to ${resolved}${note} (+${diffInfo.additions} -${diffInfo.deletions}).`,
    );
  },
};
