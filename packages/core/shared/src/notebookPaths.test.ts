import { describe, expect, it } from "vite-plus/test";

import {
  NOTEBOOK_FOLDER_NAME_MAX_LENGTH,
  notebookFolderCandidate,
  sanitizeNotebookFolderName,
} from "./notebookPaths.js";

describe("sanitizeNotebookFolderName", () => {
  it("replaces reserved characters and collapses whitespace", () => {
    expect(sanitizeNotebookFolderName("My / Notes: 2026")).toBe("My - Notes- 2026");
    expect(sanitizeNotebookFolderName("a<b>|c")).toBe("a-b-c");
    expect(sanitizeNotebookFolderName("  spaced   out  ")).toBe("spaced out");
  });

  it("normalizes unicode, trims edge dots and spaces, and caps the length", () => {
    expect(sanitizeNotebookFolderName("Cafe\u0301")).toBe("Café");
    expect(sanitizeNotebookFolderName("..notes..")).toBe("notes");
    expect(sanitizeNotebookFolderName("x".repeat(120)).length).toBe(
      NOTEBOOK_FOLDER_NAME_MAX_LENGTH,
    );
  });

  it("falls back for empty and Windows-reserved names", () => {
    for (const title of ["", "   ", "...", "CON", "nul", "COM4", "LPT9.txt"]) {
      expect(sanitizeNotebookFolderName(title)).toBe("Notebook");
    }
  });

  it("adds a numbered suffix once a candidate is taken", () => {
    expect(notebookFolderCandidate("Ideas", 1)).toBe("Ideas");
    expect(notebookFolderCandidate("Ideas", 2)).toBe("Ideas (2)");
    expect(notebookFolderCandidate("Ideas", 3)).toBe("Ideas (3)");
  });
});
