import type { GeneratedDocument } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import { chatDocumentsFromTimelineEntries } from "./chatDocuments";
import type { TimelineEntry } from "~/utils/session-logic";

function document(
  fileName: string,
  documentId: string,
  buildId = `build-${documentId}`,
): GeneratedDocument {
  return {
    documentId: documentId as GeneratedDocument["documentId"],
    projectId: "project-1" as GeneratedDocument["projectId"],
    threadId: "thread-1" as GeneratedDocument["threadId"],
    fileName,
    format: "docx",
    template: null,
    relativePath: `Von/Notebook/${fileName}`,
    absolutePath: `C:/Users/me/Documents/Von/Notebook/${fileName}`,
    sizeBytes: 10,
    buildId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  };
}

function workEntry(output: unknown): TimelineEntry {
  return {
    id: `entry-${Math.random()}`,
    kind: "work",
    createdAt: "2026-01-01T00:00:00.000Z",
    entry: {
      itemType: "dynamic_tool",
      tone: "tool",
      structuredPayload: { type: "dynamic_tool", output },
    },
  } as unknown as TimelineEntry;
}

describe("chat documents from the thread's timeline", () => {
  it("collects created documents in creation order and skips other tool rows", () => {
    const entries = [
      workEntry({ event: "document_created", document: document("Report.docx", "doc-1") }),
      { id: "e2", kind: "message", createdAt: "", message: {} } as unknown as TimelineEntry,
      workEntry({ event: "document_created", document: document("Budget.xlsx", "doc-2") }),
    ];
    const documents = chatDocumentsFromTimelineEntries(entries);
    expect(documents.map((document) => document.fileName)).toEqual(["Report.docx", "Budget.xlsx"]);
  });

  it("keeps the first position of a rebuilt document but carries its latest record", () => {
    const entries = [
      workEntry({ event: "document_created", document: document("Report.docx", "doc-1") }),
      workEntry({ event: "document_created", document: document("Budget.xlsx", "doc-2") }),
      workEntry({
        event: "document_rebuilt",
        document: document("Report.docx", "doc-1", "build-9"),
      }),
    ];
    const documents = chatDocumentsFromTimelineEntries(entries);
    expect(documents.map((document) => document.documentId)).toEqual(["doc-1", "doc-2"]);
    expect(documents[0]?.buildId).toBe("build-9");
  });

  it("ignores tool rows that name a file without a usable document record", () => {
    const entries = [
      workEntry({ fileName: "notes.txt" }),
      workEntry({ event: "document_created", document: document("Report.docx", "doc-1") }),
    ];
    expect(chatDocumentsFromTimelineEntries(entries).length).toBe(1);
  });
});
