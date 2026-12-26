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

export function extractPatchTargetPaths(patchText: string): ReadonlyArray<string> {
  try {
    const actions = parsePatch(patchText);
    const paths: string[] = [];
    for (const action of actions) {
      paths.push(action.path);
      if (action.kind === "update" && action.moveTo) {
        paths.push(action.moveTo);
      }
    }
    return paths;
  } catch {
    return [];
  }
}

function matchBlockAt(
  lines: ReadonlyArray<string>,
  start: number,
  expected: ReadonlyArray<string>,
  mode: "exact" | "trimEnd" | "trim",
): boolean {
  for (let k = 0; k < expected.length; k++) {
    const actual = lines[start + k]!;
    const want = expected[k]!;
    if (mode === "exact") {
      if (actual !== want) return false;
    } else if (mode === "trimEnd") {
      if (actual.trimEnd() !== want.trimEnd()) return false;
    } else {
      if (actual.trim() !== want.trim()) return false;
    }
  }
  return true;
}

function findHunkMatch(
  lines: ReadonlyArray<string>,
  expected: ReadonlyArray<string>,
  cursor: number,
): { readonly index: number; readonly mode: "exact" | "trimEnd" | "trim" } | null {
  const maxStart = lines.length - expected.length;
  if (maxStart < 0) return null;
  for (const mode of ["exact", "trimEnd", "trim"] as const) {
    for (let start = cursor; start <= maxStart; start++) {
      if (matchBlockAt(lines, start, expected, mode)) return { index: start, mode };
    }
    for (let start = 0; start < cursor && start <= maxStart; start++) {
      if (matchBlockAt(lines, start, expected, mode)) return { index: start, mode };
    }
  }
  return null;
}

function leadingSpaces(line: string): string {
  const m = line.match(/^[\t ]*/);
  return m ? m[0] : "";
}

function reindentReplacement(
  matchedLines: ReadonlyArray<string>,
  expected: ReadonlyArray<string>,
  replacement: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const anchorIdx = expected.findIndex((l) => l.trim().length > 0);
  if (anchorIdx === -1) return replacement;
  const expectedIndent = leadingSpaces(expected[anchorIdx]!);
  const actualIndent = leadingSpaces(matchedLines[anchorIdx]!);
  if (expectedIndent === actualIndent) return replacement;
  return replacement.map((line) => {
    if (line.trim().length === 0) return line;
    if (expectedIndent.length === 0) return actualIndent + line;
    if (line.startsWith(expectedIndent)) {
      return actualIndent + line.slice(expectedIndent.length);
    }
    return actualIndent + line.trimStart();
  });
}

function closestPatchLinesHint(
  lines: ReadonlyArray<string>,
  expected: ReadonlyArray<string>,
): string {
  const probe = expected.find((l) => l.trim().length > 0)?.trim();
  if (!probe) return "";
  const tokens = probe
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < lines.length; i++) {
    const candidate = lines[i]!.trim().toLowerCase();
    if (!candidate) continue;
    let score =
      candidate === probe.toLowerCase() ? 100 : candidate.includes(probe.toLowerCase()) ? 50 : 0;
    for (const tok of tokens) {
      if (candidate.includes(tok)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  if (bestScore <= 0) return "";
  const from = Math.max(0, bestIdx - 3);
  const to = Math.min(lines.length, bestIdx + 7);
  const excerpt = lines
    .slice(from, to)
    .map((l, idx) => `${from + idx + 1}: ${l}`)
    .join("\n");
  return `\nClosest lines in file:\n${excerpt}`;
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

    const match = findHunkMatch(lines, expected, cursor);
    if (!match) {
      throw new ToolError(
        `Failed to apply patch hunk in ${filePath}: context did not match:\n${expected.slice(0, 6).join("\n")}${closestPatchLinesHint(lines, expected)}`,
      );
    }
    const nextBlock =
      match.mode === "trim"
        ? reindentReplacement(
            lines.slice(match.index, match.index + expected.length),
            expected,
            replacement,
          )
        : replacement;
    lines = [
      ...lines.slice(0, match.index),
      ...nextBlock,
      ...lines.slice(match.index + expected.length),
    ];
    cursor = match.index + nextBlock.length;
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
        if (!ctx.deferFormat) {
          await runFormatterForFile(ctx.cwd, resolved, ctx.formatOnWrite !== false);
        }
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
        if (!ctx.deferFormat) {
          await runFormatterForFile(ctx.cwd, dest, ctx.formatOnWrite !== false);
        }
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
