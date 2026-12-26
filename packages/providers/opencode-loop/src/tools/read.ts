// @effect-diagnostics nodeBuiltinImport:off

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  isBinaryBuffer,
  resolvePath,
  ToolError,
  truncateToolOutput,
  type ToolRegistration,
} from "./common.ts";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico"]);
const MAX_READ_BYTES = 10 * 1024 * 1024;

export const readTool: ToolRegistration = {
  definition: {
    name: "read",
    description:
      "Read a file from disk with line numbers, or list entries when given a directory. Supports offset/limit, binary detection, and image/PDF metadata.",
    parameters: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute or workspace-relative path." },
        offset: { type: "number", description: "Optional 1-indexed start line." },
        limit: {
          type: "number",
          description: "Optional max number of lines to return (default 500).",
        },
      },
      required: ["file_path"],
    },
  },
  execute: async (input, ctx) => {
    const rawPath = input["file_path"] ?? input["path"] ?? input["filePath"];
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new ToolError("read requires a non-empty file_path");
    }
    const resolved = resolvePath(ctx.cwd, rawPath);
    const stat = await NodeFSP.stat(resolved).catch((err: unknown) => {
      throw new ToolError(
        `Failed to access ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    if (stat.isDirectory()) {
      const entries = await NodeFSP.readdir(resolved, { withFileTypes: true });
      const lines = entries
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 500)
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
      return truncateToolOutput(
        `Directory listing for ${resolved} (${entries.length} entries):\n${lines.join("\n")}`,
      );
    }

    const ext = NodePath.extname(resolved).toLowerCase();
    if (IMAGE_EXTS.has(ext) && ext !== ".svg") {
      return `Image file: ${resolved} (${stat.size} bytes, format ${ext.slice(1).toUpperCase()}). Binary image data is omitted from text output.`;
    }
    if (ext === ".pdf") {
      return `PDF file: ${resolved} (${stat.size} bytes). Attach PDF directly or use a PDF extraction tool to inspect text.`;
    }
    if (stat.size > MAX_READ_BYTES) {
      throw new ToolError(
        `File ${resolved} is ${stat.size} bytes (exceeds ${MAX_READ_BYTES} byte read limit).`,
      );
    }

    const buf = await NodeFSP.readFile(resolved);
    if (isBinaryBuffer(buf)) {
      return `Binary file: ${resolved} (${stat.size} bytes). Text preview omitted.`;
    }
    const raw = buf.toString("utf8");
    const lines = raw.split(/\r?\n/);
    const offset =
      typeof input["offset"] === "number" && input["offset"] > 0 ? Math.floor(input["offset"]) : 1;
    const limit =
      typeof input["limit"] === "number" && input["limit"] > 0 ? Math.floor(input["limit"]) : 500;
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    if (slice.length === 0) {
      return `(no lines in range; file has ${lines.length} lines)`;
    }
    const formatted = slice.map((line, idx) => `${offset + idx}: ${line}`).join("\n");
    const footer =
      offset - 1 + slice.length < lines.length
        ? `\n\n[showing lines ${offset}-${offset - 1 + slice.length} of ${lines.length}; use offset=${offset + slice.length} to read more]`
        : "";
    return truncateToolOutput(`${formatted}${footer}` || "(empty file)");
  },
};
