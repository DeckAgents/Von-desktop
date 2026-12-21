const EXTENSION_LANGUAGES: Readonly<Record<string, string>> = {
  ts: "typescript",
  tsx: "tsx",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  md: "markdown",
  mdx: "markdown",
  py: "python",
  pyi: "python",
  rs: "rust",
  go: "go",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  rb: "ruby",
  php: "php",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  sql: "sql",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "bash",
  ps1: "powershell",
  psm1: "powershell",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "ini",
  env: "bash",
  lua: "lua",
  luau: "lua",
  graphql: "graphql",
  gql: "graphql",
  vue: "vue",
  svelte: "svelte",
  dockerfile: "dockerfile",
};

const SPECIAL_FILENAMES: Readonly<Record<string, string>> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  ".gitignore": "text",
  ".env": "bash",
};

const FILE_PATH_ARG_KEYS = new Set([
  "file_path",
  "filepath",
  "path",
  "file",
  "filename",
  "fileName",
  "Path",
  "target_file",
  "targetFile",
]);

const CODE_CONTENT_ARG_KEYS = new Set([
  "content",
  "Content",
  "code",
  "old_string",
  "new_string",
  "oldString",
  "newString",
  "old_str",
  "new_str",
  "Target",
  "Replacement",
  "replacement",
  "target",
  "body",
]);

export function detectCodeLanguage(filePath: string | undefined): string {
  if (!filePath) return "text";
  const cleaned = filePath
    .trim()
    .replaceAll("\\", "/")
    .replace(/:\d+(?::\d+)?$/, "");
  const base = cleaned.slice(cleaned.lastIndexOf("/") + 1).toLowerCase();
  if (!base) return "text";
  const special = SPECIAL_FILENAMES[base];
  if (special) return special;
  const dot = base.lastIndexOf(".");
  if (dot === -1 || dot === base.length - 1) return "text";
  const ext = base.slice(dot + 1);
  return EXTENSION_LANGUAGES[ext] ?? "text";
}

export function extractArgFilePath(
  args: ReadonlyArray<readonly [string, string]> | undefined,
): string | undefined {
  if (!args) return undefined;
  for (const [key, value] of args) {
    if (FILE_PATH_ARG_KEYS.has(key) && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

export function isCodeContentArgKey(key: string): boolean {
  return CODE_CONTENT_ARG_KEYS.has(key);
}

export interface ParsedCodeOutput {
  readonly code: string;
  readonly lineNumbers: ReadonlyArray<number> | null;
}

const NUMBERED_LINE_ARROW = /^\s*(\d+)(?:→|\t)(.*)$/;
const NUMBERED_LINE_COLON = /^\s*(\d+): ?(.*)$/;

/**
 * Strips leading Read-tool line prefixes (like `  12→code`, `  12\tcode`, or `12: code`)
 * so syntax highlighting tokenizes clean source code while line numbers render in a gutter.
 */
export function parseNumberedCodeOutput(raw: string): ParsedCodeOutput {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  // Drop trailing empty line from final newline.
  if (lines.length > 1 && lines.at(-1) === "") {
    lines.pop();
  }
  if (lines.length === 0) return { code: "", lineNumbers: null };

  const firstNonEmpty = lines.find((line) => line.trim().length > 0) ?? "";
  const pattern = NUMBERED_LINE_ARROW.test(firstNonEmpty)
    ? NUMBERED_LINE_ARROW
    : NUMBERED_LINE_COLON.test(firstNonEmpty)
      ? NUMBERED_LINE_COLON
      : null;

  if (!pattern) {
    return { code: raw.replace(/\r\n/g, "\n"), lineNumbers: null };
  }

  let matchedCount = 0;
  let nonEmptyCount = 0;
  const lineNumbers: Array<number | null> = [];
  const codeLines: string[] = [];
  for (const line of lines) {
    if (line.trim().length > 0) nonEmptyCount += 1;
    const match = pattern.exec(line);
    if (match) {
      matchedCount += 1;
      lineNumbers.push(Number.parseInt(match[1]!, 10));
      codeLines.push(match[2] ?? "");
    } else if (line.trim().length === 0) {
      lineNumbers.push(null);
      codeLines.push("");
    } else {
      lineNumbers.push(null);
      codeLines.push(line);
    }
  }

  if (nonEmptyCount === 0 || matchedCount / nonEmptyCount < 0.75) {
    return { code: raw.replace(/\r\n/g, "\n"), lineNumbers: null };
  }

  return {
    code: codeLines.join("\n"),
    lineNumbers: lineNumbers.map((num, index) => (num !== null ? num : index + 1)),
  };
}

const HTML_TAG_PATTERN = /<\/?[a-z][a-z0-9-]*(?:\s|>|\/)/i;
const CSS_DECLARATION_PATTERN = /(?:^|\n)\s*(?:--)?[a-z][a-z0-9-]*\s*:\s*[^;\n{}]+;/i;
const CSS_SELECTOR_PATTERN = /(?:^|\n)\s*(?:[.#@:][a-z0-9_-]|[a-z0-9_-]+\s*\{|\})/i;
const JS_SNIPPET_PATTERN =
  /\b(?:const|let|var|function|return|import|export|class|async|await|document\.|window\.)\b|=>/;

/**
 * Picks the best syntax language for a code snippet. In particular, slices of `.html`,
 * `.vue`, or `.svelte` files often contain pure CSS or JS inside `<style>`/`<script>`.
 */
export function resolveSnippetLanguage(baseLanguage: string, code: string): string {
  if (
    baseLanguage === "html" ||
    baseLanguage === "vue" ||
    baseLanguage === "svelte" ||
    baseLanguage === "text"
  ) {
    const hasHtmlTags = HTML_TAG_PATTERN.test(code);
    if (!hasHtmlTags) {
      if (
        CSS_DECLARATION_PATTERN.test(code) ||
        (CSS_SELECTOR_PATTERN.test(code) && code.includes(":"))
      ) {
        return "css";
      }
      if (JS_SNIPPET_PATTERN.test(code)) {
        return "javascript";
      }
    }
  }
  return baseLanguage;
}

/**
 * Returns true when a CSS snippet begins mid-declaration (e.g. a sliced read from
 * inside a CSS rule block) so tokenizing can prepend a dummy selector line and strip it.
 */
export function needsCssRuleWrapper(language: string, code: string): boolean {
  if (language !== "css" && language !== "scss" && language !== "less") return false;
  const firstOpen = code.indexOf("{");
  const firstClose = code.indexOf("}");
  if (firstClose !== -1 && (firstOpen === -1 || firstClose < firstOpen)) {
    return true;
  }
  if (firstOpen === -1 && CSS_DECLARATION_PATTERN.test(code)) {
    return true;
  }
  return false;
}

/**
 * Constructs a minimal unified diff when a provider supplies `oldStr`/`newStr`
 * without a precomputed `diffStr`.
 */
export function buildUnifiedDiffFromOldNew(
  fileName: string,
  oldStr: string,
  newStr: string,
): string | null {
  const cleanPath = fileName.trim().replaceAll("\\", "/");
  if (!cleanPath) return null;
  if (oldStr === newStr) return null;

  const oldLines = oldStr.length === 0 ? [] : oldStr.replace(/\r\n/g, "\n").split("\n");
  const newLines = newStr.length === 0 ? [] : newStr.replace(/\r\n/g, "\n").split("\n");

  const oldStart = oldLines.length === 0 ? 0 : 1;
  const newStart = newLines.length === 0 ? 0 : 1;
  const header = [
    `--- a/${cleanPath}`,
    `+++ b/${cleanPath}`,
    `@@ -${oldStart},${oldLines.length} +${newStart},${newLines.length} @@`,
  ];

  // Trim shared prefix/suffix so small edits stay compact.
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const contextStart = Math.max(0, prefix - 2);
  const oldContextEnd = Math.min(oldLines.length, oldEnd + 2);
  const newContextEnd = Math.min(newLines.length, newEnd + 2);

  const body: string[] = [];
  for (let i = contextStart; i < prefix; i += 1) {
    body.push(` ${oldLines[i]}`);
  }
  for (let i = prefix; i < oldEnd; i += 1) {
    body.push(`-${oldLines[i]}`);
  }
  for (let i = prefix; i < newEnd; i += 1) {
    body.push(`+${newLines[i]}`);
  }
  for (let i = oldEnd; i < oldContextEnd; i += 1) {
    body.push(` ${oldLines[i]}`);
  }

  const hunkOldCount = oldContextEnd - contextStart;
  const hunkNewCount = newContextEnd - contextStart;
  header[2] = `@@ -${hunkOldCount === 0 ? 0 : contextStart + 1},${hunkOldCount} +${hunkNewCount === 0 ? 0 : contextStart + 1},${hunkNewCount} @@`;
  return [...header, ...body].join("\n");
}
