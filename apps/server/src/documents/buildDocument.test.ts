// @effect-diagnostics nodeBuiltinImport:off -- Tests verify real files on disk, so the raw fs and path modules are the point here.
import { CreateDocumentInput, DocumentContent } from "@von/contracts";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import JSZip from "jszip";
import { describe, expect, it } from "vite-plus/test";

import { buildDocument } from "./buildDocument.ts";

/** Compiled once at module scope; the lint rule forbids inline Schema.compile per call. */
const decodeContent = Schema.decodeSync(DocumentContent);
const decodeInput = Schema.decodeSync(CreateDocumentInput);

/** Structured content exercising every block kind the builders turn into real files. */
const sampleContent = decodeContent({
  title: "Quarterly Report",
  subtitle: "Q3 2026",
  blocks: [
    { type: "heading", level: 1, text: "Overview" },
    { type: "paragraph", text: "Revenue grew in every region." },
    { type: "bullets", items: ["North", "South"] },
    {
      type: "table",
      columns: ["Region", "Revenue"],
      rows: [
        ["North", "120"],
        ["South", "95"],
      ],
    },
  ],
  sheets: [
    {
      name: "Budget",
      columns: ["Item", "Amount"],
      rows: [
        ["Rent", 1200],
        ["Food", 400],
        ["Other", 100],
      ],
      formulas: [{ row: 3, column: 2, formula: "=SUM(B2:B3)" }],
    },
  ],
  slides: [{ title: "Intro", bullets: ["Hello"], notes: "Say hi" }],
  archiveMembers: [],
});

const build = async (
  format: CreateDocumentInput["format"],
  overrides: Partial<CreateDocumentInput> = {},
  context?: { readMember: (filePath: string) => Promise<Uint8Array> },
): Promise<Uint8Array> =>
  buildDocument(
    decodeInput({ fileName: "output", format, content: sampleContent, ...overrides }),
    context ?? { readMember: () => Promise.reject(new Error("no members")) },
  );

const unzip = async (bytes: Uint8Array): Promise<JSZip> => JSZip.loadAsync(bytes);

describe("docx", () => {
  it("is a zip container with the Word parts and the content inside", async () => {
    const zip = await unzip(await build("docx"));
    expect(Object.keys(zip.files)).toContain("[Content_Types].xml");
    expect(Object.keys(zip.files)).toContain("word/document.xml");
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml).toContain("Quarterly Report");
    expect(documentXml).toContain("Revenue grew in every region.");
  });

  it("applies the brief template with its section headings", async () => {
    const zip = await unzip(await build("docx", { template: "brief" }));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml).toContain("Key points");
    expect(documentXml).toContain("Next steps");
  });

  it("applies the report template with an executive summary", async () => {
    const zip = await unzip(await build("docx", { template: "report" }));
    const documentXml = await zip.file("word/document.xml")!.async("string");
    expect(documentXml).toContain("Executive summary");
  });
});

describe("xlsx", () => {
  it("is a zip container with workbook and sheet parts", async () => {
    const zip = await unzip(await build("xlsx"));
    expect(Object.keys(zip.files)).toContain("xl/workbook.xml");
    expect(Object.keys(zip.files)).toContain("xl/worksheets/sheet1.xml");
  });

  it("writes real formulas, not precomputed strings", async () => {
    const zip = await unzip(await build("xlsx"));
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheetXml).toContain("SUM(B2:B3)");
  });

  it("the budget template adds a SUM totals row", async () => {
    const zip = await unzip(
      await build("xlsx", {
        template: "budget",
        content: decodeContent({
          ...sampleContent,
          sheets: [
            {
              name: "Budget",
              columns: ["Item", "Amount"],
              rows: [
                ["Rent", 1200],
                ["Food", 400],
              ],
              formulas: [],
            },
          ],
        }),
      }),
    );
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    // The totals row is real data with a real SUM formula underneath.
    expect(sheetXml).toContain("SUM(B2:B3)");
  });
});

describe("pptx", () => {
  it("is a zip container with the presentation parts and slides from content", async () => {
    const zip = await unzip(await build("pptx"));
    expect(Object.keys(zip.files)).toContain("ppt/presentation.xml");
    expect(Object.keys(zip.files)).toContain("ppt/slides/slide1.xml");
    const slideXml = await zip.file("ppt/slides/slide1.xml")!.async("string");
    expect(slideXml).toContain("Quarterly Report");
  });

  it("the deck template turns headings into slides", async () => {
    const zip = await unzip(await build("pptx", { template: "deck" }));
    const slideNames = Object.keys(zip.files).filter((name) =>
      /ppt\/slides\/slide\d+\.xml$/u.test(name),
    );
    const texts = await Promise.all(
      slideNames.map(async (name) => (await zip.file(name)!.async("string")).includes("Overview")),
    );
    // Slide 1 is the deck title; a later slide carries the heading.
    expect(texts).toContain(true);
  });
});

describe("pdf", () => {
  it("starts with the %PDF magic and ends with an EOF marker", async () => {
    const bytes = await build("pdf");
    const header = Buffer.from(bytes.subarray(0, 5)).toString("latin1");
    const tail = Buffer.from(bytes.subarray(bytes.length - 16)).toString("latin1");
    expect(header).toBe("%PDF-");
    expect(tail).toContain("%%EOF");
    expect(bytes.byteLength).toBeGreaterThan(100);
  });
});

describe("csv", () => {
  it("round-trips the first sheet as comma-separated text with a UTF-8 BOM", async () => {
    const bytes = await build("csv");
    const text = Buffer.from(bytes).toString("utf8");
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Item,Amount");
    expect(lines[1]).toBe("Rent,1200");
    expect(lines[2]).toBe("Food,400");
  });
});

describe("md", () => {
  it("round-trips headings, paragraphs and bullets as readable text", async () => {
    const bytes = await build("md");
    const text = Buffer.from(bytes).toString("utf8");
    expect(text).toContain("# Quarterly Report");
    expect(text).toContain("## Overview");
    expect(text).toContain("Revenue grew in every region.");
    expect(text).toContain("- North");
    expect(text).toContain("| Region | Revenue |");
  });
});

describe("html", () => {
  it("round-trips content into a standalone styled document", async () => {
    const bytes = await build("html");
    const text = Buffer.from(bytes).toString("utf8");
    expect(text).toContain("<!DOCTYPE html>");
    expect(text).toContain("<h1>Quarterly Report</h1>");
    expect(text).toContain("<table>");
    expect(text).toContain("<th>Region</th>");
  });

  it("escapes structured text so content cannot inject markup", async () => {
    const bytes = await build("html", {
      content: decodeContent({
        ...sampleContent,
        blocks: [{ type: "paragraph", text: "<img src=x onerror=alert(1)>" }],
      }),
    });
    const text = Buffer.from(bytes).toString("utf8");
    expect(text).not.toContain("<img src=x");
    expect(text).toContain("&lt;img src=x");
  });
});

describe("zip", () => {
  it("folds text members and already-built files into one archive", async () => {
    const staging = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "deck-zip-"));
    try {
      const memberPath = NodePath.join(staging, "report.docx");
      await NodeFSP.writeFile(memberPath, await build("docx"));
      const bytes = await build(
        "zip",
        {
          content: decodeContent({
            ...sampleContent,
            archiveMembers: [
              { name: "notes.txt", text: "Meeting notes" },
              { name: "report.docx", filePath: "report.docx" },
            ],
          }),
        },
        {
          readMember: async (filePath) =>
            new Uint8Array(await NodeFSP.readFile(NodePath.join(staging, filePath))),
        },
      );
      const zip = await unzip(bytes);
      expect(await zip.file("notes.txt")!.async("string")).toBe("Meeting notes");
      const folded = await zip.file("report.docx")!.async("uint8array");
      // The folded member is a real docx: its Word part is present.
      const foldedZip = await unzip(new Uint8Array(folded));
      expect(Object.keys(foldedZip.files)).toContain("word/document.xml");
    } finally {
      await NodeFSP.rm(staging, { recursive: true, force: true });
    }
  });
});

describe("charts", () => {
  it("renders chart blocks as real PNG images", async () => {
    const bytes = await build("html", {
      content: decodeContent({
        ...sampleContent,
        blocks: [
          {
            type: "chart",
            chartKind: "bar",
            title: "Revenue",
            labels: ["Q1", "Q2"],
            values: [10, 12],
          },
        ],
      }),
    });
    const text = Buffer.from(bytes).toString("utf8");
    expect(text).toContain('src="data:image/png;base64,');
  });
});
