import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { DocumentToolkit } from "./tools.ts";

/** The tool's result contract: documentId + fileName ride on every successful create_document. */

const sampleDocument = {
  documentId: "doc_test-1",
  projectId: "proj_test-1",
  threadId: "thread_test-1",
  fileName: "report.docx",
  format: "docx",
  template: null,
  relativePath: "Von/My Notebook/report.docx",
  absolutePath: "C:/Users/x/Documents/Von/My Notebook/report.docx",
  sizeBytes: 1024,
  buildId: "build_test-1",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  deletedAt: null,
};

const successSchema = DocumentToolkit.tools.create_document.successSchema;

describe("create_document tool result", () => {
  it("carries the event and the registered document with its documentId and fileName", () => {
    const decoded = Schema.decodeUnknownSync(successSchema)({
      event: "document_created",
      document: sampleDocument,
    });
    expect(decoded.document.documentId).toBe("doc_test-1");
    expect(decoded.document.fileName).toBe("report.docx");
  });

  it("accepts the rebuilt event for in-place overwrites", () => {
    const decoded = Schema.decodeUnknownSync(successSchema)({
      event: "document_rebuilt",
      document: { ...sampleDocument, buildId: "build_test-2" },
    });
    expect(decoded.event).toBe("document_rebuilt");
  });

  it("rejects results without a well-formed document", () => {
    expect(() =>
      Schema.decodeUnknownSync(successSchema)({
        event: "document_created",
        document: { ...sampleDocument, documentId: "" },
      }),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(successSchema)({ event: "document_created", document: {} }),
    ).toThrow();
  });
});
