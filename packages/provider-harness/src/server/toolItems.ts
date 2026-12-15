import { TrimmedNonEmptyString, type OrchestrationV2TurnItem } from "@deckcode/contracts";
import type { Tool } from "@deckcode/harness-schema/tool";
import { parseGrepOutput } from "@deckcode/shared/grepOutput";
import { formatReadToolLabel, formatSearchToolLabel } from "@deckcode/shared/toolActivity";
import {
  MAX_TOOL_OUTPUT_IMAGES,
  readToolOutputImage,
  type ToolOutputImage,
} from "@deckcode/shared/toolOutput";

const SEARCH_PREVIEW_MAX_CHARS = 8_000;

export type ToolItemBase = Omit<
  Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
  "type" | "toolName" | "input" | "output"
>;

export type ToolProjectionKind =
  | "command_execution"
  | "file_change"
  | "file_search"
  | "web_search"
  | "dynamic_tool";

export function classifyHarnessToolKind(toolName: string): ToolProjectionKind {
  const normalized = toolName.toLowerCase();
  if (normalized === "todowrite" || normalized === "question" || normalized === "read") {
    return "dynamic_tool";
  }
  if (normalized === "shell" || normalized === "bash" || normalized.includes("shell")) {
    return "command_execution";
  }
  if (normalized === "edit" || normalized === "write" || normalized === "patch") {
    return "file_change";
  }
  if (normalized === "webfetch" || normalized === "websearch" || normalized === "codesearch") {
    return "web_search";
  }
  if (normalized === "glob" || normalized === "grep") {
    return "file_search";
  }
  return "dynamic_tool";
}

function recordString(input: unknown, ...keys: ReadonlyArray<string>): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}

function recordText(input: Record<string, unknown>, ...keys: ReadonlyArray<string>) {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

export function recordNumber(input: unknown, ...keys: ReadonlyArray<string>): number | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function stableJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function extractToolContentOutput(content: ReadonlyArray<Tool.Content> | undefined): {
  readonly output: string | undefined;
  readonly files: ReadonlyArray<{ readonly uri: string; readonly mime: string }>;
} {
  if (!content || content.length === 0) {
    return { output: undefined, files: [] };
  }
  const textParts: Array<string> = [];
  const files: Array<{ readonly uri: string; readonly mime: string }> = [];
  for (const part of content) {
    if (part.type === "text") {
      if (part.text.length > 0) textParts.push(part.text);
    } else if (part.type === "file") {
      files.push({ uri: part.uri, mime: part.mime });
    }
  }
  return {
    output: textParts.length > 0 ? textParts.join("\n") : undefined,
    files,
  };
}

export function formatDynamicToolOutput(
  output: string | undefined,
  files: ReadonlyArray<{ readonly uri: string; readonly mime: string }> = [],
) {
  const images: Array<ToolOutputImage & { type: "image" }> = [];
  for (const file of files) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(file.uri);
    if (match?.[1]?.toLowerCase() !== file.mime.toLowerCase()) continue;
    const image = readToolOutputImage({ type: "image", mimeType: file.mime, data: match[2] });
    if (image === null) continue;
    images.push({ type: "image", ...image });
    if (images.length >= MAX_TOOL_OUTPUT_IMAGES) break;
  }
  return images.length === 0
    ? output
    : { content: [...(output ? [{ type: "text", text: output }] : []), ...images] };
}

function unwrapReadOutput(output: string): string {
  const header = /^<path>[^\r\n]+<\/path>\r?\n<type>(directory|file)<\/type>\r?\n/.exec(output);
  if (header === null) return output;
  const body = output.slice(header[0].length);
  const envelope =
    header[1] === "directory"
      ? /^<entries>\r?\n([\s\S]*?)\r?\n<\/entries>(?=\r?\n|$)/.exec(body)
      : /^<content>(?:\r?\n)?([\s\S]*?)\r?\n<\/content>(?=\r?\n|$)/.exec(body);
  return envelope === null ? output : envelope[1] + body.slice(envelope[0].length);
}

/** OpenCode's shell tool succeeds in execution even when the child process exits non-zero. */
export function harnessCommandFailed(toolName: string, metadata: unknown): boolean {
  const exitCode = recordNumber(metadata, "exit", "exitCode");
  return (
    classifyHarnessToolKind(toolName) === "command_execution" &&
    exitCode !== undefined &&
    exitCode !== 0
  );
}

export function harnessShellLiveOutput(metadata: unknown): string | undefined {
  return recordString(metadata, "output", "preview", "stdout");
}

function trimmedNonEmpty(
  candidate: string | undefined,
  fallback: string,
): typeof TrimmedNonEmptyString.Type {
  const trimmed = candidate?.trim();
  return TrimmedNonEmptyString.make(trimmed && trimmed.length > 0 ? trimmed : fallback);
}

export function harnessToolToTurnItem(
  base: ToolItemBase,
  tool: {
    readonly name: string;
    readonly input: Record<string, unknown>;
    readonly output: string | undefined;
    readonly metadata: unknown;
    readonly files?: ReadonlyArray<{ readonly uri: string; readonly mime: string }> | undefined;
  },
): OrchestrationV2TurnItem {
  const { input, output } = tool;
  switch (classifyHarnessToolKind(tool.name)) {
    case "command_execution": {
      const exitCode = recordNumber(tool.metadata, "exit", "exitCode");
      return {
        ...base,
        type: "command_execution",
        input: recordString(input, "command", "cmd") ?? stableJson(input),
        ...(output === undefined ? {} : { output }),
        ...(exitCode === undefined ? {} : { exitCode }),
      };
    }
    case "file_change": {
      const oldStr = recordText(input, "oldString", "oldText");
      const newStr = recordText(input, "newString", "content", "newText");
      const diffStr =
        recordString(tool.metadata, "diff", "patch") ??
        (base.status === "failed" && output?.trim() ? output : undefined);
      return {
        ...base,
        type: "file_change",
        fileName: trimmedNonEmpty(recordString(input, "filePath", "path", "file"), tool.name),
        ...(oldStr === undefined ? {} : { oldStr }),
        ...(newStr === undefined ? {} : { newStr }),
        ...(diffStr === undefined ? {} : { diffStr }),
      };
    }
    case "file_search": {
      const pattern = recordString(input, "pattern", "query", "path", "filePath");
      const searchRoot = (recordString(input, "path", "filePath") ?? pattern)?.trim();
      return {
        ...base,
        title:
          formatSearchToolLabel({ input, ...(pattern === undefined ? {} : { pattern }) }) ??
          base.title,
        type: "file_search",
        ...(pattern === undefined ? {} : { pattern }),
        ...(!output?.trim() || searchRoot === undefined
          ? {}
          : {
              results: [
                ...(parseGrepOutput(output, searchRoot) ?? [
                  { fileName: searchRoot, preview: output.slice(0, SEARCH_PREVIEW_MAX_CHARS) },
                ]),
              ],
            }),
      };
    }
    case "web_search": {
      const pattern = recordString(input, "query", "url", "pattern");
      const url = recordString(input, "url")?.trim();
      return {
        ...base,
        type: "web_search",
        ...(pattern === undefined ? {} : { patterns: [pattern] }),
        ...(!output?.trim()
          ? {}
          : {
              results: [
                {
                  ...(url === undefined ? {} : { url }),
                  snippet: output.slice(0, SEARCH_PREVIEW_MAX_CHARS),
                },
              ],
            }),
      };
    }
    case "dynamic_tool": {
      const readPath = recordString(input, "filePath", "path", "file");
      const cleanedOutput =
        tool.name === "read" && output !== undefined ? unwrapReadOutput(output) : output;
      return {
        ...base,
        title:
          tool.name.toLowerCase() === "read" && readPath !== undefined
            ? formatReadToolLabel(readPath)
            : base.title,
        type: "dynamic_tool",
        toolName: trimmedNonEmpty(tool.name, "tool"),
        input,
        ...(cleanedOutput === undefined && !tool.files?.length
          ? {}
          : { output: formatDynamicToolOutput(cleanedOutput, tool.files) }),
      };
    }
  }
}
