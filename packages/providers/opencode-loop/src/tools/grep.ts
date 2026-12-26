// @effect-diagnostics nodeBuiltinImport:off

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  globToRegex,
  isBinaryBuffer,
  resolvePath,
  ToolError,
  truncateToolOutput,
  walkFiles,
  type ToolRegistration,
} from "./common.ts";

export const grepTool: ToolRegistration = {
  definition: {
    name: "grep",
    description:
      "Search file contents using regex or literal text with optional file glob filter and context lines.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression or literal string to match." },
        path: {
          type: "string",
          description: "File or directory path (defaults to workspace cwd).",
        },
        include: { type: "string", description: "Optional filename glob filter (e.g. '*.ts')." },
        context: {
          type: "number",
          description: "Optional number of context lines before/after each match.",
        },
        case_sensitive: {
          type: "boolean",
          description: "Whether matching is case-sensitive (default false).",
        },
        literal: {
          type: "boolean",
          description: "Treat pattern as a literal string instead of regex.",
        },
      },
      required: ["pattern"],
    },
  },
  execute: async (input, ctx) => {
    const pattern = input["pattern"];
    if (typeof pattern !== "string" || !pattern.trim()) {
      throw new ToolError("grep requires a non-empty pattern");
    }
    const target =
      typeof input["path"] === "string" && input["path"].trim()
        ? resolvePath(ctx.cwd, input["path"])
        : ctx.cwd;
    const includeGlob =
      typeof input["include"] === "string" && input["include"].trim()
        ? globToRegex(input["include"].trim())
        : null;
    const flags = input["case_sensitive"] === true ? "" : "i";
    const ctxLines =
      typeof input["context"] === "number" && input["context"] > 0
        ? Math.min(5, Math.floor(input["context"]))
        : 0;
    const isLiteral = input["literal"] === true;

    let regex: RegExp;
    try {
      regex = isLiteral
        ? new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags)
        : new RegExp(pattern, flags);
    } catch {
      regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
    }

    const stat = await NodeFSP.stat(target).catch(() => null);
    const files: string[] = [];
    if (stat?.isFile()) {
      files.push(target);
    } else {
      await walkFiles(target, files, 1500);
    }

    const hits: string[] = [];
    let matchCount = 0;
    const maxMatches = 200;

    for (const file of files) {
      if (matchCount >= maxMatches) break;
      if (includeGlob) {
        const rel = NodePath.relative(ctx.cwd, file).replace(/\\/g, "/");
        if (!includeGlob.test(NodePath.basename(file)) && !includeGlob.test(rel)) continue;
      }
      const buf = await NodeFSP.readFile(file).catch(() => null);
      if (!buf || buf.length > 2 * 1024 * 1024 || isBinaryBuffer(buf)) continue;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (matchCount >= maxMatches) break;
        if (!regex.test(lines[i]!)) continue;
        matchCount++;
        if (ctxLines > 0) {
          const from = Math.max(0, i - ctxLines);
          const to = Math.min(lines.length - 1, i + ctxLines);
          for (let j = from; j <= to; j++) {
            const sep = j === i ? ":" : "-";
            hits.push(`${file}${sep}${j + 1}${sep} ${lines[j]!.slice(0, 240)}`);
          }
          hits.push("--");
        } else {
          hits.push(`${file}:${i + 1}: ${lines[i]!.slice(0, 240)}`);
        }
      }
    }

    if (hits.length === 0) return "(no matches)";
    const tail = matchCount >= maxMatches ? `\n\n[capped at ${maxMatches} matches]` : "";
    return truncateToolOutput(`${hits.join("\n")}${tail}`);
  },
};
