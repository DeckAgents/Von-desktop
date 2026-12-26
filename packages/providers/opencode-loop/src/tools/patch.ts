// @effect-diagnostics nodeBuiltinImport:off
// Multi-file patch applier supporting OpenCode / Codex patch format:
// *** Begin Patch
// *** Add File: path
// *** Update File: path
// *** Move to: new_path
// *** Delete File: path
// @@ optional header
//  context / -removed / +added
// *** End Patch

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

interface Hunk {
  readonly lines: Array<{ readonly kind: "context" | "add" | "remove"; readonly text: string }>;
}

type PatchAction =
  | { readonly kind: "add"; readonly path: string; readonly content: string }
  | { readonly kind: "delete"; readonly path: string }
  | {
      readonly kind: "update";
      readonly path: string;
      readonly moveTo?: string | undefined;
      readonly hunks: ReadonlyArray<Hunk>;
    };

function parsePatch(raw: string): ReadonlyArray<PatchAction> {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => l.trim() === "*** Begin Patch");
  const end = lines.findIndex((l, idx) => idx > start && l.trim() === "*** End Patch");
  if (start === -1 || end === -1) {
    throw new ToolError("Patch must start with '*** Begin Patch' and end with '*** End Patch'.");
  }

  const body = lines.slice(start + 1, end);
  const actions: PatchAction[] = [];
  let i = 0;

  while (i < body.length) {
    const line = body[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith("*** Add File:")) {
      const target = line.slice("*** Add File:".length).trim();
      i++;
      const added: string[] = [];
      while (i < body.length && !body[i]!.startsWith("*** ")) {
        const entry = body[i]!;
        if (entry.startsWith("+")) added.push(entry.slice(1));
        else added.push(entry);
        i++;
      }
      actions.push({ kind: "add", path: target, content: added.join("\n") });
      continue;
    }
    if (line.startsWith("*** Delete File:")) {
      const target = line.slice("*** Delete File:".length).trim();
      i++;
      actions.push({ kind: "delete", path: target });
      continue;
    }
    if (line.startsWith("*** Update File:")) {
      const target = line.slice("*** Update File:".length).trim();
      i++;
      let moveTo: string | undefined;
      if (i < body.length && body[i]!.startsWith("*** Move to:")) {
        moveTo = body[i]!.slice("*** Move to:".length).trim();
        i++;
      }
      const hunks: Hunk[] = [];
      let current: Hunk | null = null;
      while (i < body.length && !body[i]!.startsWith("*** ")) {
        const entry = body[i]!;
        if (entry.startsWith("@@")) {
          if (current && current.lines.length > 0) hunks.push(current);
          current = { lines: [] };
          i++;
          continue;
        }
        if (entry === "*** End of File") {
          i++;
          continue;
        }
        if (!current) current = { lines: [] };
        if (entry.startsWith("+")) {
          current.lines.push({ kind: "add", text: entry.slice(1) });
        } else if (entry.startsWith("-")) {
          current.lines.push({ kind: "remove", text: entry.slice(1) });
        } else if (entry.startsWith(" ")) {
          current.lines.push({ kind: "context", text: entry.slice(1) });
        } else {
          current.lines.push({ kind: "context", text: entry });
        }
        i++;
      }
      if (current && current.lines.length > 0) hunks.push(current);
      actions.push({ kind: "update", path: target, moveTo, hunks });
      continue;
    }
    throw new ToolError(`Unexpected patch line: ${line}`);
  }

  if (actions.length === 0) {
    throw new ToolError("Patch contains no file operations.");
  }
  return actions;
}

function applyHunks(content: string, hunks: ReadonlyArray<Hunk>, filePath: string): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  let lines = content.replace(/\r\n/g, "\n").split("\n");
  let cursor = 0;

  for (const hunk of hunks) {
    const expected = hunk.lines
      .filter((l) => l.kind === "context" || l.kind === "remove")
      .map((l) => l.text);
    const replacement = hunk.lines
      .filter((l) => l.kind === "context" || l.kind === "add")
      .map((l) => l.text);

    if (expected.length === 0) {
      lines.splice(cursor, 0, ...replacement);
      cursor += replacement.length;
      continue;
    }

    let matchIdx = -1;
    for (let start = cursor; start <= lines.length - expected.length; start++) {
      let ok = true;
      for (let k = 0; k < expected.length; k++) {
        if (lines[start + k] !== expected[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matchIdx = start;
        break;
      }
    }
    if (matchIdx === -1) {
      for (let start = 0; start < cursor && start <= lines.length - expected.length; start++) {
        let ok = true;
        for (let k = 0; k < expected.length; k++) {
          if (lines[start + k] !== expected[k]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          matchIdx = start;
          break;
        }
      }
    }
    if (matchIdx === -1) {
      throw new ToolError(
        `Failed to apply patch hunk in ${filePath}: context did not match:\n${expected.slice(0, 6).join("\n")}`,
      );
    }
    lines = [
      ...lines.slice(0, matchIdx),
      ...replacement,
      ...lines.slice(matchIdx + expected.length),
    ];
    cursor = matchIdx + replacement.length;
  }

  return lines.join(eol);
}

export const patchTool: ToolRegistration = {
  definition: {
    name: "patch",
    description:
      "Apply a multi-file structured patch (add, update, move, delete) using '*** Begin Patch' ... '*** End Patch' syntax.",
    parameters: {
      type: "object",
      properties: {
        patch: {
          type: "string",
          description: "Structured patch body wrapped in '*** Begin Patch' and '*** End Patch'.",
        },
      },
      required: ["patch"],
    },
  },
  execute: async (input, ctx) => {
    const patchText = input["patch"] ?? input["patchText"];
    if (typeof patchText !== "string" || !patchText.trim()) {
      throw new ToolError("patch requires a non-empty patch string");
    }
    const actions = parsePatch(patchText);
    const summary: string[] = [];

    for (const action of actions) {
      const resolved = resolvePath(ctx.cwd, action.path);
      if (action.kind === "add") {
        const before = await NodeFSP.readFile(resolved, "utf8").catch(() => "");
        ctx.recordSnapshot?.(resolved);
        await NodeFSP.mkdir(NodePath.dirname(resolved), { recursive: true });
        await NodeFSP.writeFile(resolved, action.content, "utf8");
        await runFormatterForFile(ctx.cwd, resolved, ctx.formatOnWrite !== false);
        const after = await NodeFSP.readFile(resolved, "utf8").catch(() => action.content);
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
        summary.push(`A ${resolved} (+${diffInfo.additions} -${diffInfo.deletions})`);
      } else if (action.kind === "delete") {
        const before = await NodeFSP.readFile(resolved, "utf8").catch((err: unknown) => {
          throw new ToolError(
            `Cannot delete ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
        ctx.recordSnapshot?.(resolved);
        await NodeFSP.rm(resolved, { force: true });
        const diffInfo = createUnifiedDiff(resolved, before, "");
        ctx.onFileChanged?.({
          path: resolved,
          operation: "delete",
          before,
          after: "",
          diff: diffInfo.diff,
          additions: diffInfo.additions,
          deletions: diffInfo.deletions,
        });
        summary.push(`D ${resolved} (-${diffInfo.deletions})`);
      } else {
        const before = await NodeFSP.readFile(resolved, "utf8").catch((err: unknown) => {
          throw new ToolError(
            `Cannot update ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
        const next = applyHunks(before, action.hunks, resolved);
        const dest = action.moveTo ? resolvePath(ctx.cwd, action.moveTo) : resolved;
        ctx.recordSnapshot?.(resolved);
        if (dest !== resolved) ctx.recordSnapshot?.(dest);
        await NodeFSP.mkdir(NodePath.dirname(dest), { recursive: true });
        await NodeFSP.writeFile(dest, next, "utf8");
        if (dest !== resolved) await NodeFSP.rm(resolved, { force: true });
        await runFormatterForFile(ctx.cwd, dest, ctx.formatOnWrite !== false);
        const after = await NodeFSP.readFile(dest, "utf8").catch(() => next);
        const diffInfo = createUnifiedDiff(dest, before, after);
        ctx.onFileChanged?.({
          path: dest,
          operation: dest !== resolved ? "move" : "edit",
          before,
          after,
          diff: diffInfo.diff,
          additions: diffInfo.additions,
          deletions: diffInfo.deletions,
        });
        summary.push(
          dest !== resolved
            ? `R ${resolved} -> ${dest} (+${diffInfo.additions} -${diffInfo.deletions})`
            : `M ${dest} (+${diffInfo.additions} -${diffInfo.deletions})`,
        );
      }
    }

    return truncateToolOutput(`Applied patch:\n${summary.join("\n")}`);
  },
};
