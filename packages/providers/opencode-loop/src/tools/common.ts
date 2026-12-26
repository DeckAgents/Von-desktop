// @effect-diagnostics nodeBuiltinImport:off extendsNativeError:off

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { QuestionPrompt, TodoItem, ToolDefinition } from "../types.ts";

export const MAX_OUTPUT_CHARS = 32_000;

export const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".venv",
  "target",
]);

export function truncateToolOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, Math.floor(limit * 0.7));
  const tail = text.slice(-Math.floor(limit * 0.25));
  return `${head}\n\n... [truncated ${text.length - head.length - tail.length} chars] ...\n\n${tail}`;
}

export class ToolError extends Error {
  readonly _tag = "Tool.Error" as const;
  readonly metadata?: Record<string, unknown> | undefined;
  constructor(message: string, metadata?: Record<string, unknown> | undefined) {
    super(message);
    this.name = "ToolError";
    this.metadata = metadata;
  }
}

export function resolvePath(cwd: string, rawPath: string): string {
  return NodePath.isAbsolute(rawPath)
    ? NodePath.normalize(rawPath)
    : NodePath.resolve(cwd, rawPath);
}

export function normalizePathKey(cwd: string, rawPath: string): string {
  const resolved = resolvePath(cwd, rawPath);
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Windows paths are case-insensitive
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isBinaryBuffer(buffer: Buffer): boolean {
  const len = Math.min(buffer.length, 4096);
  for (let i = 0; i < len; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export function createUnifiedDiff(
  filePath: string,
  before: string,
  after: string,
): { readonly diff: string; readonly additions: number; readonly deletions: number } {
  const beforeLines = before === "" ? [] : before.split(/\r?\n/);
  const afterLines = after === "" ? [] : after.split(/\r?\n/);
  let prefix = 0;
  const maxPrefix = Math.min(beforeLines.length, afterLines.length);
  while (prefix < maxPrefix && beforeLines[prefix] === afterLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix++;
  }
  const removed = beforeLines.slice(prefix, beforeLines.length - suffix);
  const added = afterLines.slice(prefix, afterLines.length - suffix);
  if (removed.length === 0 && added.length === 0) {
    return { diff: "", additions: 0, deletions: 0 };
  }
  const ctxStart = Math.max(0, prefix - 2);
  const ctxBefore = beforeLines.slice(ctxStart, prefix);
  const ctxAfter = afterLines.slice(afterLines.length - suffix, afterLines.length - suffix + 2);
  const header = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${ctxStart + 1},${ctxBefore.length + removed.length + ctxAfter.length} +${ctxStart + 1},${ctxBefore.length + added.length + ctxAfter.length} @@`,
  ];
  const body = [
    ...ctxBefore.map((line) => ` ${line}`),
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
    ...ctxAfter.map((line) => ` ${line}`),
  ];
  return {
    diff: [...header, ...body].join("\n"),
    additions: added.length,
    deletions: removed.length,
  };
}

export async function walkFiles(dir: string, results: string[], maxFiles = 2000): Promise<void> {
  if (results.length >= maxFiles) return;
  let entries;
  try {
    entries = await NodeFSP.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (results.length >= maxFiles) return;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walkFiles(NodePath.join(dir, entry.name), results, maxFiles);
    } else if (entry.isFile()) {
      results.push(NodePath.join(dir, entry.name));
    }
  }
}

export function globToRegex(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        out += ".*";
        i++;
        if (pattern[i + 1] === "/" || pattern[i + 1] === "\\") i++;
      } else {
        out += "[^/\\\\]*";
      }
    } else if (ch === "?") {
      out += "[^/\\\\]";
    } else if (".+^${}()|[]\\".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(out, "i");
}

export interface FileChangeEvent {
  readonly path: string;
  readonly operation: "write" | "edit" | "delete" | "move";
  readonly before: string;
  readonly after: string;
  readonly diff: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface ToolExecutionContext {
  readonly cwd: string;
  readonly threadId?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly formatOnWrite?: boolean | undefined;
  readonly deferFormat?: boolean | undefined;
  readonly recordSnapshot?: ((filePath: string) => void) | undefined;
  readonly onFileChanged?: ((change: FileChangeEvent) => void) | undefined;
  readonly getTodos?: (() => ReadonlyArray<TodoItem>) | undefined;
  readonly setTodos?: ((todos: ReadonlyArray<TodoItem>) => void) | undefined;
  readonly onAskQuestions?:
    | ((
        questions: ReadonlyArray<QuestionPrompt>,
      ) => Promise<ReadonlyArray<ReadonlyArray<string>> | null>)
    | undefined;
  readonly onProgress?: ((message: string) => void) | undefined;
}

export interface ToolRegistration {
  readonly definition: ToolDefinition;
  readonly endsTurn?: boolean | undefined;
  readonly execute: (input: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<string>;
}
