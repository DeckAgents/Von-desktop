// @effect-diagnostics nodeBuiltinImport:off

import * as NodeFSP from "node:fs/promises";

import { runFormatterForFile } from "../config/formatter.ts";
import {
  createUnifiedDiff,
  resolvePath,
  ToolError,
  truncateToolOutput,
  type ToolRegistration,
} from "./common.ts";

export const editTool: ToolRegistration = {
  definition: {
    name: "edit",
    description:
      "Replace an exact string in an existing file. Errors when old_string is missing or ambiguous (unless replace_all is true).",
    parameters: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute or workspace-relative file path." },
        old_string: { type: "string", description: "Exact text to find." },
        new_string: { type: "string", description: "Replacement text." },
        replace_all: {
          type: "boolean",
          description: "Replace all occurrences instead of requiring a unique match.",
        },
      },
      required: ["file_path", "old_string", "new_string"],
    },
  },
  execute: async (input, ctx) => {
    const rawPath = input["file_path"] ?? input["path"];
    const oldString = input["old_string"];
    const newString = input["new_string"];
    const replaceAll = input["replace_all"] === true;
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new ToolError("edit requires a non-empty file_path");
    }
    if (typeof oldString !== "string" || oldString.length === 0 || typeof newString !== "string") {
      throw new ToolError("edit requires non-empty old_string and string new_string");
    }
    if (oldString === newString) {
      throw new ToolError("old_string and new_string must differ");
    }

    const resolved = resolvePath(ctx.cwd, rawPath);
    const before = await NodeFSP.readFile(resolved, "utf8").catch((err: unknown) => {
      throw new ToolError(
        `Failed to read ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    const parts = before.split(oldString);
    const occurrences = parts.length - 1;
    if (occurrences === 0) {
      throw new ToolError(`old_string not found in ${resolved}`);
    }
    if (!replaceAll && occurrences > 1) {
      throw new ToolError(
        `old_string matched ${occurrences} times in ${resolved}. Provide more surrounding context or set replace_all=true.`,
      );
    }

    const replaced = replaceAll
      ? parts.join(newString)
      : before.slice(0, before.indexOf(oldString)) +
        newString +
        before.slice(before.indexOf(oldString) + oldString.length);

    ctx.recordSnapshot?.(resolved);
    await NodeFSP.writeFile(resolved, replaced, "utf8");
    const formatted = await runFormatterForFile(ctx.cwd, resolved, ctx.formatOnWrite !== false);
    const after = formatted
      ? await NodeFSP.readFile(resolved, "utf8").catch(() => replaced)
      : replaced;
    const diffInfo = createUnifiedDiff(resolved, before, after);
    ctx.onFileChanged?.({
      path: resolved,
      operation: "edit",
      before,
      after,
      diff: diffInfo.diff,
      additions: diffInfo.additions,
      deletions: diffInfo.deletions,
    });
    const note = formatted ? " (formatted)" : "";
    return truncateToolOutput(
      `Edited ${resolved}${note} (${replaceAll ? occurrences : 1} replacement(s), +${diffInfo.additions} -${diffInfo.deletions}).`,
    );
  },
};
