// @effect-diagnostics nodeBuiltinImport:off
// Bulletproof file edit tool ported from D:\Opencode\packages\core\src\tool\plugin\edit.ts.
// Supports single edits, atomic multi-edit arrays (`edits: [...]`), multiple parallel calls
// to the same file (serialized by step.ts), CRLF/LF preservation, 4-tier matching, and miss hints.

import * as NodeFSP from "node:fs/promises";

import { runFormatterForFile } from "../config/formatter.ts";
import {
  createUnifiedDiff,
  resolvePath,
  ToolError,
  truncateToolOutput,
  type ToolRegistration,
} from "./common.ts";

const CRLF = "\r\n";
const HINT_LINES = 12;
const HINT_LINE_LENGTH = 200;

interface Match {
  readonly start: number;
  readonly end: number;
}

interface EditOperation {
  readonly oldString: string;
  readonly newString: string;
  readonly replaceAll: boolean;
}

const normalizeForMatch = (value: string): string =>
  value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");

const findOccurrences = (content: string, search: string): Match[] => {
  const result: Match[] = [];
  let offset = 0;
  while ((offset = content.indexOf(search, offset)) !== -1) {
    result.push({ start: offset, end: offset + search.length });
    offset += search.length;
  }
  return result;
};

interface ViewLine {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly contentEnd: number;
  readonly newline: boolean;
}

const splitViewLines = (content: string): ViewLine[] =>
  [...content.matchAll(/[^\n]*(?:\n|$)/g)].flatMap((match) => {
    if (match[0] === "") return [];
    const newline = match[0].endsWith("\n");
    const text = newline ? match[0].slice(0, -1) : match[0];
    return [
      {
        start: match.index ?? 0,
        end: (match.index ?? 0) + match[0].length,
        text,
        contentEnd: (match.index ?? 0) + text.length - (text.endsWith("\r") ? 1 : 0),
        newline,
      },
    ];
  });

const findLineOccurrences = (
  content: string,
  search: string,
  compare: (actual: string, expected: string) => boolean,
): Match[] => {
  const trailingNewline = search.endsWith("\n");
  const expected = search.split("\n");
  if (trailingNewline) expected.pop();
  if (expected.length === 0) return [];
  const lines = splitViewLines(content);
  const candidates: Match[] = [];
  for (let index = 0; index <= lines.length - expected.length; index++) {
    const slice = lines.slice(index, index + expected.length);
    if (!slice.every((item, i) => compare(item.text, expected[i]!))) continue;
    const last = slice.at(-1)!;
    if (trailingNewline && !last.newline) continue;
    candidates.push({
      start: slice[0]!.start,
      end: trailingNewline ? last.end : last.contentEnd,
    });
  }
  return candidates.reduce<Match[]>((result, candidate) => {
    if (result.some((m) => m.end > candidate.start && m.start < candidate.end)) return result;
    result.push(candidate);
    return result;
  }, []);
};

const leadingIndent = (line: string): string => line.match(/^[ \t]*/)?.[0] ?? "";

const findIndentFlexibleOccurrences = (
  content: string,
  search: string,
): Array<Match & { readonly indentDelta: string; readonly baseSearchIndent: string }> => {
  const trailingNewline = search.endsWith("\n");
  const expected = search.split("\n");
  if (trailingNewline) expected.pop();
  if (expected.length < 2) return [];
  const firstNonEmpty = expected.find((l) => l.trim().length > 0);
  if (!firstNonEmpty) return [];
  const baseSearchIndent = leadingIndent(firstNonEmpty);
  const lines = splitViewLines(content);
  const results: Array<
    Match & { readonly indentDelta: string; readonly baseSearchIndent: string }
  > = [];

  for (let index = 0; index <= lines.length - expected.length; index++) {
    const slice = lines.slice(index, index + expected.length);
    const ok = slice.every((item, i) => {
      return normalizeForMatch(item.text.trim()) === normalizeForMatch(expected[i]!.trim());
    });
    if (!ok) continue;
    const firstNonEmptyIdx = expected.findIndex((l) => l.trim().length > 0);
    const actualIndent = leadingIndent(slice[firstNonEmptyIdx]!.text);
    const last = slice.at(-1)!;
    if (trailingNewline && !last.newline) continue;
    if (
      results.some(
        (m) => m.end > slice[0]!.start && m.start < (trailingNewline ? last.end : last.contentEnd),
      )
    ) {
      continue;
    }
    results.push({
      start: slice[0]!.start,
      end: trailingNewline ? last.end : last.contentEnd,
      indentDelta: actualIndent,
      baseSearchIndent,
    });
  }
  return results;
};

const reindentReplacement = (
  replacement: string,
  actualBaseIndent: string,
  searchBaseIndent: string,
): string => {
  if (actualBaseIndent === searchBaseIndent) return replacement;
  return replacement
    .split("\n")
    .map((line) => {
      if (line.trim().length === 0) return line;
      if (searchBaseIndent.length === 0) return `${actualBaseIndent}${line}`;
      const trimmed = line.startsWith(searchBaseIndent)
        ? line.slice(searchBaseIndent.length)
        : line.trimStart();
      return `${actualBaseIndent}${trimmed}`;
    })
    .join("\n");
};

const hasBareLf = (text: string): boolean => {
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    if (index === 0 || text.charCodeAt(index - 1) !== 13) return true;
  }
  return false;
};

const lineEnding = (text: string, fallback: string): string => {
  if (!text.includes(CRLF)) return text.includes("\n") ? "\n" : fallback;
  const crlfCount = text.split(CRLF).length - 1;
  const lfCount = text.split("\n").length - 1 - crlfCount;
  if (crlfCount === lfCount) return fallback;
  return crlfCount > lfCount ? CRLF : "\n";
};

const alignLines = (before: string[], after: string[]): Array<number | undefined> => {
  const width = after.length + 1;
  const table = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i * width + j] =
        before[i] === after[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const result: Array<number | undefined> = [];
  const gap: { before: number[]; after: number[] } = { before: [], after: [] };
  const flush = () => {
    gap.after.forEach((j, k) => {
      result[j] = gap.before[k];
    });
    gap.before = [];
    gap.after = [];
  };
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      flush();
      result[j++] = i++;
      continue;
    }
    if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) gap.before.push(i++);
    else gap.after.push(j++);
  }
  while (i < before.length) gap.before.push(i++);
  while (j < after.length) gap.after.push(j++);
  flush();
  return result;
};

const withRegionEndings = (region: string, replacement: string, fallback: string): string => {
  if (!replacement.includes("\n")) return replacement;
  if (!region.includes("\n"))
    return fallback === "\n" ? replacement : replacement.replaceAll("\n", fallback);
  if (fallback === "\n" && !region.includes(CRLF)) return replacement;
  if (fallback === CRLF && !hasBareLf(region)) return replacement.replaceAll("\n", CRLF);
  const before = region.split(/\r?\n/);
  const endings = [...region.matchAll(/\r?\n/g)].map((m) => m[0]);
  const after = replacement.split("\n");
  const key = (line: string) => normalizeForMatch(line.trimEnd());
  const source = alignLines(before.map(key), after.map(key));
  return after
    .map((line, index) => {
      if (index === after.length - 1) return line;
      const sourceIndex = source[index];
      return line + (sourceIndex === undefined ? fallback : (endings[sourceIndex] ?? fallback));
    })
    .join("");
};

const countBefore = (positions: number[], offset: number): number => {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (positions[mid]! < offset) low = mid + 1;
    else high = mid;
  }
  return low;
};

function missHint(source: string, oldString: string, newString: string): string | undefined {
  const view = source.replaceAll(CRLF, "\n");
  const replacement = newString.replaceAll(CRLF, "\n");
  if (
    replacement.trim().length >= 20 &&
    normalizeForMatch(view).includes(normalizeForMatch(replacement))
  ) {
    return "new_string is already present in the file, so this edit may already be applied.";
  }
  if (/^\s*\d+:\s/m.test(oldString)) {
    return "It looks like old_string may include line-number prefixes (e.g. '12: '). Omit line numbers from old_string and new_string.";
  }
  const key = (line: string) => normalizeForMatch(line).replace(/\s+/g, " ").trim();
  const distinct = (line: string) => /[\p{L}\p{N}]/u.test(line);
  const lines = view.split("\n");
  const search = oldString.replaceAll(CRLF, "\n").split("\n");
  const positions = new Map<string, number[]>();
  lines.forEach((line, index) => {
    const value = key(line);
    if (!distinct(value)) return;
    const found = positions.get(value);
    if (found) found.push(index);
    else positions.set(value, [index]);
  });
  const votes = new Map<number, number>();
  const wanted = search.filter((line, offset) => {
    const value = key(line);
    if (!distinct(value)) return false;
    for (const index of positions.get(value) ?? []) {
      votes.set(index - offset, (votes.get(index - offset) ?? 0) + 1);
    }
    return true;
  }).length;
  const [start, count] = [...votes].reduce(
    (best, vote) => (vote[1] > best[1] ? vote : best),
    [0, 0],
  );
  if (count === 0 || count * 2 < wanted) return undefined;
  const matched = search.flatMap((line, offset) => {
    const value = key(line);
    const index = start + offset;
    return value !== "" && index >= 0 && index < lines.length && key(lines[index]!) === value
      ? [index]
      : [];
  });
  const from = matched[0]!;
  const to = Math.min(matched.at(-1)! + 1, from + HINT_LINES);
  return [
    "Closest matching lines in the file:",
    ...lines
      .slice(from, to)
      .map(
        (line, idx) =>
          `${from + idx + 1}: ${line.length > HINT_LINE_LENGTH ? `${line.slice(0, HINT_LINE_LENGTH)}…` : line}`,
      ),
  ].join("\n");
}

function applySingleEdit(
  source: string,
  op: EditOperation,
  fileLabel: string,
): { readonly next: string; readonly count: number; readonly tier: string } {
  if (op.oldString === op.newString) {
    throw new ToolError("old_string and new_string must differ");
  }
  if (op.oldString.length === 0) {
    throw new ToolError("old_string must not be empty. Use write to create or overwrite a file.");
  }

  const endingsOnly = op.oldString.replaceAll("\r", "") === op.newString.replaceAll("\r", "");
  if (endingsOnly) {
    const exactBytes = findOccurrences(source, op.oldString);
    if (exactBytes.length === 0) {
      throw new ToolError(`Could not find exact line-ending sequence in ${fileLabel}.`);
    }
    if (!op.replaceAll && exactBytes.length > 1) {
      throw new ToolError(
        `old_string matched ${exactBytes.length} times in ${fileLabel}. Provide more context or set replace_all=true.`,
      );
    }
    const chosen = op.replaceAll ? exactBytes : exactBytes.slice(0, 1);
    const next = [
      ...chosen.flatMap((m, idx) => [
        source.slice(chosen[idx - 1]?.end ?? 0, m.start),
        op.newString,
      ]),
      source.slice(chosen.at(-1)!.end),
    ].join("");
    return { next, count: chosen.length, tier: "exact-bytes" };
  }

  const hasCr = source.includes("\r");
  const view = hasCr ? source.replaceAll(CRLF, "\n") : source;
  const search = op.oldString.replaceAll(CRLF, "\n");
  const replacement = op.newString.replaceAll(CRLF, "\n");

  let tier = "exact";
  let matches: Match[] = findOccurrences(view, search);
  let replacementFor = (_idx: number) => replacement;

  if (matches.length === 0) {
    matches = findOccurrences(normalizeForMatch(view), normalizeForMatch(search));
    if (matches.length > 0) tier = "unicode-normalized";
  }
  if (matches.length === 0) {
    matches = findLineOccurrences(
      view,
      search,
      (actual, expected) =>
        normalizeForMatch(actual.trimEnd()) === normalizeForMatch(expected.trimEnd()),
    );
    if (matches.length > 0) tier = "line-trimmed-end";
  }
  if (matches.length === 0) {
    const flex = findIndentFlexibleOccurrences(view, search);
    if (flex.length > 0) {
      tier = "indent-flexible";
      matches = flex;
      replacementFor = (idx) =>
        reindentReplacement(replacement, flex[idx]!.indentDelta, flex[idx]!.baseSearchIndent);
    }
  }

  if (matches.length === 0) {
    const hint = missHint(source, op.oldString, op.newString);
    throw new ToolError(
      `Could not find old_string in ${fileLabel}. Preserve exact whitespace without line-number prefixes.${hint ? `\n\n${hint}` : ""}`,
    );
  }
  if (!op.replaceAll && matches.length > 1) {
    throw new ToolError(
      `old_string matched ${matches.length} times in ${fileLabel}. Add more surrounding context to make it unique, or set replace_all=true.`,
    );
  }

  const selected = op.replaceAll ? matches : matches.slice(0, 1);
  if (!hasCr) {
    const next = [
      ...selected.flatMap((m, idx) => [
        view.slice(selected[idx - 1]?.end ?? 0, m.start),
        replacementFor(idx),
      ]),
      view.slice(selected.at(-1)!.end),
    ].join("");
    return { next, count: selected.length, tier };
  }

  const removed = [...source.matchAll(/\r\n/g)].map((m, idx) => (m.index ?? 0) - idx);
  const fileEnding = lineEnding(source, "\n");
  const mapped = selected.map((m) => ({
    start: m.start + countBefore(removed, m.start),
    end: m.end + countBefore(removed, m.end),
  }));
  const next = [
    ...mapped.flatMap((m, idx) => {
      const region = source.slice(m.start, m.end);
      return [
        source.slice(mapped[idx - 1]?.end ?? 0, m.start),
        withRegionEndings(region, replacementFor(idx), lineEnding(region, fileEnding)),
      ];
    }),
    source.slice(mapped.at(-1)!.end),
  ].join("");
  return { next, count: selected.length, tier };
}

function parseEditOperations(input: Record<string, unknown>): ReadonlyArray<EditOperation> {
  const rawEdits = input["edits"];
  if (Array.isArray(rawEdits) && rawEdits.length > 0) {
    return rawEdits.map((entry, idx) => {
      if (!entry || typeof entry !== "object") {
        throw new ToolError(`edits[${idx}] must be an object with old_string and new_string`);
      }
      const rec = entry as Record<string, unknown>;
      const oldString = rec["old_string"] ?? rec["oldString"];
      const newString = rec["new_string"] ?? rec["newString"];
      const replaceAll = rec["replace_all"] === true || rec["replaceAll"] === true;
      if (
        typeof oldString !== "string" ||
        oldString.length === 0 ||
        typeof newString !== "string"
      ) {
        throw new ToolError(`edits[${idx}] requires non-empty old_string and string new_string`);
      }
      return { oldString, newString, replaceAll };
    });
  }

  const oldString = input["old_string"] ?? input["oldString"];
  const newString = input["new_string"] ?? input["newString"];
  const replaceAll = input["replace_all"] === true || input["replaceAll"] === true;
  if (typeof oldString !== "string" || oldString.length === 0 || typeof newString !== "string") {
    throw new ToolError(
      "edit requires non-empty old_string and string new_string (or a non-empty edits array).",
    );
  }
  return [{ oldString, newString, replaceAll }];
}

export const editTool: ToolRegistration = {
  definition: {
    name: "edit",
    description:
      "Edit an existing file using exact text replacement. Supports either a single edit (old_string/new_string) or multiple sequential atomic edits on the same file via edits: [{ old_string, new_string, replace_all? }]. Preserves CRLF/LF line endings and omits line-number prefixes. Multiple parallel edit calls on the same file are automatically serialized in order.",
    parameters: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute or workspace-relative file path." },
        old_string: { type: "string", description: "Exact text to find (for single edit)." },
        new_string: { type: "string", description: "Replacement text (for single edit)." },
        replace_all: {
          type: "boolean",
          description: "Replace all occurrences instead of requiring a unique match.",
        },
        edits: {
          type: "array",
          description: "Optional batch of sequential edits applied atomically to this single file.",
          items: {
            type: "object",
            properties: {
              old_string: { type: "string" },
              new_string: { type: "string" },
              replace_all: { type: "boolean" },
            },
            required: ["old_string", "new_string"],
          },
        },
      },
      required: ["file_path"],
    },
  },
  execute: async (input, ctx) => {
    const rawPath = input["file_path"] ?? input["path"] ?? input["filePath"];
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new ToolError("edit requires a non-empty file_path");
    }
    const operations = parseEditOperations(input);
    const resolved = resolvePath(ctx.cwd, rawPath);
    const before = await NodeFSP.readFile(resolved, "utf8").catch((err: unknown) => {
      throw new ToolError(
        `Failed to read ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    // Apply all edits in memory first so a failure in edit #2 never leaves the file half-modified.
    let current = before;
    let totalReplacements = 0;
    const tiers = new Set<string>();
    for (let i = 0; i < operations.length; i++) {
      try {
        const applied = applySingleEdit(current, operations[i]!, resolved);
        current = applied.next;
        totalReplacements += applied.count;
        tiers.add(applied.tier);
      } catch (err) {
        const prefix = operations.length > 1 ? `edits[${i}] failed (no changes written): ` : "";
        throw new ToolError(`${prefix}${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (current === before) {
      throw new ToolError(`No changes to apply to ${resolved}.`);
    }

    ctx.recordSnapshot?.(resolved);
    await NodeFSP.writeFile(resolved, current, "utf8");
    const shouldFormat = ctx.formatOnWrite !== false && !ctx.deferFormat;
    const formatted = shouldFormat ? await runFormatterForFile(ctx.cwd, resolved, true) : false;
    const after = formatted
      ? await NodeFSP.readFile(resolved, "utf8").catch(() => current)
      : current;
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
    const tierNote =
      tiers.size > 0 && !(tiers.size === 1 && tiers.has("exact"))
        ? ` [matched: ${[...tiers].join(", ")}]`
        : "";
    return truncateToolOutput(
      `Edited ${resolved}${note}${tierNote} (${operations.length} edit(s), ${totalReplacements} replacement(s), +${diffInfo.additions} -${diffInfo.deletions}).`,
    );
  },
};
