/** Folder names stay well below every platform limit; 80 leaves room for collision suffixes. */
export const NOTEBOOK_FOLDER_NAME_MAX_LENGTH = 80;

const REPLACED_CHARACTERS = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;
const RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `LPT${index + 1}`),
]);
const FALLBACK_FOLDER_NAME = "Notebook";

function trimEdgeDotsAndSpaces(value: string): string {
  return value.replace(/^[.\s]+/u, "").replace(/[.\s]+$/u, "");
}

/**
 * Turns a notebook title into a single folder name. Invalid characters become `-`, runs of
 * whitespace and dashes collapse, and names that Windows reserves fall back to `Notebook`.
 */
export function sanitizeNotebookFolderName(title: string): string {
  const collapsed = title
    .normalize("NFC")
    .replace(REPLACED_CHARACTERS, "-")
    .replace(/\s+/gu, " ")
    .replace(/-+/g, "-");
  const trimmed = trimEdgeDotsAndSpaces(collapsed).slice(0, NOTEBOOK_FOLDER_NAME_MAX_LENGTH);
  const name = trimEdgeDotsAndSpaces(trimmed);
  if (name.length === 0) return FALLBACK_FOLDER_NAME;
  const base = name.split(".", 1)[0]?.toUpperCase() ?? "";
  return RESERVED_NAMES.has(base) ? FALLBACK_FOLDER_NAME : name;
}

/** A free-folder candidate: `Name`, then `Name (2)`, `Name (3)`, ... */
export function notebookFolderCandidate(title: string, attempt: number): string {
  const base = sanitizeNotebookFolderName(title);
  return attempt <= 1 ? base : `${base} (${attempt})`;
}
