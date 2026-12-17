import type { ChatDocumentContainer, DocumentFormat, GeneratedDocument } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  categoryForDocumentFormat,
  documentFormatBadgeLabel,
  documentMatchesCategory,
  fallbackWorkspaceRootFromAbsolutePath,
  formatArtifactCreatedTime,
  groupArtifactsByContainer,
  resolveArtifactContainerTitle,
} from "./artifactsPage.logic";

function makeDoc(
  overrides: Omit<Partial<GeneratedDocument>, "documentId" | "projectId" | "threadId"> & {
    readonly documentId: string;
    readonly projectId: string;
    readonly threadId?: string;
    readonly fileName: string;
    readonly format: DocumentFormat;
  },
): GeneratedDocument {
  return {
    documentId: overrides.documentId as GeneratedDocument["documentId"],
    projectId: overrides.projectId as GeneratedDocument["projectId"],
    threadId: (overrides.threadId ?? "thread-1") as GeneratedDocument["threadId"],
    fileName: overrides.fileName,
    format: overrides.format,
    template: overrides.template ?? null,
    relativePath: overrides.relativePath ?? `Von/Notebook/${overrides.fileName}`,
    absolutePath:
      overrides.absolutePath ?? `/Users/me/Documents/Von/Notebook/${overrides.fileName}`,
    sizeBytes: overrides.sizeBytes ?? 1024,
    buildId: overrides.buildId ?? `build-${overrides.documentId}`,
    createdAt: overrides.createdAt ?? "2026-01-10T10:00:00.000Z",
    updatedAt: overrides.updatedAt ?? overrides.createdAt ?? "2026-01-10T10:00:00.000Z",
    deletedAt: null,
  };
}

function makeContainer(
  projectId: string,
  title: string,
  isDefaultChat = false,
): ChatDocumentContainer {
  return {
    projectId: projectId as ChatDocumentContainer["projectId"],
    title,
    isDefaultChat,
  };
}

describe("artifactsPage.logic", () => {
  it("maps every document format to the expected category and badge label", () => {
    expect(categoryForDocumentFormat("docx")).toBe("documents");
    expect(categoryForDocumentFormat("doc")).toBe("documents");
    expect(categoryForDocumentFormat("rtf")).toBe("documents");
    expect(categoryForDocumentFormat("odt")).toBe("documents");
    expect(categoryForDocumentFormat("md")).toBe("documents");
    expect(categoryForDocumentFormat("xlsx")).toBe("sheets");
    expect(categoryForDocumentFormat("xls")).toBe("sheets");
    expect(categoryForDocumentFormat("csv")).toBe("sheets");
    expect(categoryForDocumentFormat("ods")).toBe("sheets");
    expect(categoryForDocumentFormat("pptx")).toBe("slides");
    expect(categoryForDocumentFormat("ppt")).toBe("slides");
    expect(categoryForDocumentFormat("odp")).toBe("slides");
    expect(categoryForDocumentFormat("pdf")).toBe("pdfs");
    expect(categoryForDocumentFormat("html")).toBe("pages");
    expect(categoryForDocumentFormat("zip")).toBeNull();

    expect(documentMatchesCategory("zip", "all")).toBe(true);
    expect(documentMatchesCategory("zip", "documents")).toBe(false);
    expect(documentMatchesCategory("csv", "sheets")).toBe(true);
    expect(documentMatchesCategory("md", "documents")).toBe(true);

    expect(documentFormatBadgeLabel("docx")).toBe("DOCX");
    expect(documentFormatBadgeLabel("xlsx")).toBe("XLSX");
    expect(documentFormatBadgeLabel("zip")).toBe("ZIP");
  });

  it("groups default container as Chats and orders documents newest first within each group", () => {
    const containers = [
      makeContainer("proj-default", "Internal Default Name", true),
      makeContainer("proj-q4", "Q4 Planning", false),
    ];
    const documents = [
      makeDoc({
        documentId: "doc-old",
        projectId: "proj-q4",
        fileName: "OldDraft.docx",
        format: "docx",
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
      }),
      makeDoc({
        documentId: "doc-new",
        projectId: "proj-q4",
        fileName: "Budget.xlsx",
        format: "xlsx",
        createdAt: "2026-01-05T10:00:00.000Z",
        updatedAt: "2026-01-05T10:00:00.000Z",
      }),
      makeDoc({
        documentId: "doc-chat",
        projectId: "proj-default",
        fileName: "Summary.pdf",
        format: "pdf",
        createdAt: "2026-01-03T10:00:00.000Z",
        updatedAt: "2026-01-03T10:00:00.000Z",
      }),
    ];

    const groups = groupArtifactsByContainer({
      documents,
      containers,
      category: "all",
      searchQuery: "",
    });

    expect(groups.map((g) => g.title)).toEqual(["Q4 Planning", "Chats"]);
    expect(groups[0]?.documents.map((d) => d.fileName)).toEqual(["Budget.xlsx", "OldDraft.docx"]);
    expect(groups[1]?.isDefaultChat).toBe(true);
    expect(groups[1]?.documents.map((d) => d.fileName)).toEqual(["Summary.pdf"]);
  });

  it("filters by pill tab category and search query across filename, container, and format", () => {
    const containers = [
      makeContainer("proj-default", "Chats", true),
      makeContainer("proj-travel", "Trip Planning", false),
    ];
    const documents = [
      makeDoc({
        documentId: "d1",
        projectId: "proj-travel",
        fileName: "Itinerary.docx",
        format: "docx",
        updatedAt: "2026-02-01T00:00:00.000Z",
      }),
      makeDoc({
        documentId: "d2",
        projectId: "proj-travel",
        fileName: "Expenses.csv",
        format: "csv",
        updatedAt: "2026-02-02T00:00:00.000Z",
      }),
      makeDoc({
        documentId: "d3",
        projectId: "proj-default",
        fileName: "Landing.html",
        format: "html",
        updatedAt: "2026-02-03T00:00:00.000Z",
      }),
      makeDoc({
        documentId: "d4",
        projectId: "proj-default",
        fileName: "Bundle.zip",
        format: "zip",
        updatedAt: "2026-02-04T00:00:00.000Z",
      }),
    ];

    // Category filter: Pages shows only HTML.
    const pages = groupArtifactsByContainer({
      documents,
      containers,
      category: "pages",
      searchQuery: "",
    });
    expect(pages.flatMap((g) => g.documents.map((d) => d.fileName))).toEqual(["Landing.html"]);

    // Category filter: Sheets shows CSV.
    const sheets = groupArtifactsByContainer({
      documents,
      containers,
      category: "sheets",
      searchQuery: "",
    });
    expect(sheets.flatMap((g) => g.documents.map((d) => d.fileName))).toEqual(["Expenses.csv"]);

    // Search matches container name.
    const byContainer = groupArtifactsByContainer({
      documents,
      containers,
      category: "all",
      searchQuery: "trip",
    });
    expect(byContainer.flatMap((g) => g.documents.map((d) => d.fileName))).toEqual([
      "Expenses.csv",
      "Itinerary.docx",
    ]);

    // Search matches format.
    const byFormat = groupArtifactsByContainer({
      documents,
      containers,
      category: "all",
      searchQuery: "zip",
    });
    expect(byFormat.flatMap((g) => g.documents.map((d) => d.fileName))).toEqual(["Bundle.zip"]);

    // Non-matching search yields empty groups.
    const none = groupArtifactsByContainer({
      documents,
      containers,
      category: "all",
      searchQuery: "nonexistent",
    });
    expect(none).toEqual([]);
  });

  it("formats created timestamps and resolves fallback titles and parent paths", () => {
    expect(formatArtifactCreatedTime("2026-01-12T15:30:00.000Z")).toBe("Jan 12, 2026");
    expect(formatArtifactCreatedTime("not-a-date")).toBe("not-a-date");

    expect(resolveArtifactContainerTitle(undefined)).toBe("Chats");
    expect(resolveArtifactContainerTitle({ title: "  ", isDefaultChat: false })).toBe("Chats");
    expect(resolveArtifactContainerTitle({ title: "Research", isDefaultChat: false })).toBe(
      "Research",
    );

    expect(
      fallbackWorkspaceRootFromAbsolutePath("C:\\Users\\me\\Documents\\Von\\Chats\\a.md"),
    ).toBe("C:\\Users\\me\\Documents\\Von\\Chats");
    expect(fallbackWorkspaceRootFromAbsolutePath("/Users/me/Documents/Von/Chats/a.md")).toBe(
      "/Users/me/Documents/Von/Chats",
    );
    expect(fallbackWorkspaceRootFromAbsolutePath("a.md")).toBeNull();
  });
});
