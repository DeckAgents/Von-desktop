import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  type IRunOptions,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";

import type { DocumentBlock, DocumentContent } from "@von/contracts";

import { renderChartPng, renderDiagramPng } from "./charts.ts";

/** Word documents: structured content in, real .docx bytes out. */
const BRAND = "4472c4";
const IMAGE_WIDTH = 560;
const IMAGE_HEIGHT = 318; // 900x560 aspect, see charts.ts

const textRun = (text: string, options: Partial<IRunOptions> = {}) =>
  new TextRun({ text, font: "Calibri", size: 22, ...options });

const caption = (text: string): Paragraph =>
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 240 },
    children: [textRun(text, { italics: true, size: 18, color: "666666" })],
  });

const image = (png: Uint8Array): Paragraph =>
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 120, after: 60 },
    children: [
      new ImageRun({
        type: "png",
        data: png,
        transformation: { width: IMAGE_WIDTH, height: IMAGE_HEIGHT },
      }),
    ],
  });

const tableFrom = (block: Extract<DocumentBlock, { readonly type: "table" }>): Table => {
  const totalChars =
    block.columns.reduce((sum, column) => sum + column.length, 0) || block.columns.length;
  const pageWidthDxa = 9360; // letter, 1" margins
  const columnWidths = block.columns.map((column) => {
    const weight = column.length + 4;
    return Math.max(
      900,
      Math.round((weight / (totalChars + 4 * block.columns.length)) * pageWidthDxa),
    );
  });
  const headerCells = columnWidths.map(
    (width, index) =>
      new TableCell({
        width: { size: width, type: WidthType.DXA },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: BRAND },
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            children: [textRun(block.columns[index] ?? "", { bold: true, color: "FFFFFF" })],
          }),
        ],
      }),
  );
  const bodyRows = block.rows.map(
    (row) =>
      new TableRow({
        children: columnWidths.map(
          (width, index) =>
            new TableCell({
              width: { size: width, type: WidthType.DXA },
              children: [new Paragraph({ children: [textRun(row[index] ?? "")] })],
            }),
        ),
      }),
  );
  return new Table({
    width: { size: pageWidthDxa, type: WidthType.DXA },
    columnWidths,
    rows: [new TableRow({ tableHeader: true, children: headerCells }), ...bodyRows],
  });
};

export const docxBlocks = async (
  blocks: ReadonlyArray<DocumentBlock>,
): Promise<Array<Paragraph | Table>> => {
  const children: Array<Paragraph | Table> = [];
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        children.push(
          new Paragraph({
            heading:
              block.level === 1
                ? HeadingLevel.HEADING_1
                : block.level === 2
                  ? HeadingLevel.HEADING_2
                  : HeadingLevel.HEADING_3,
            spacing: { before: 240, after: 120 },
            children: [textRun(block.text)],
          }),
        );
        break;
      case "paragraph":
        children.push(new Paragraph({ spacing: { after: 120 }, children: [textRun(block.text)] }));
        break;
      case "bullets":
        for (const item of block.items) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 60 },
              children: [textRun(item)],
            }),
          );
        }
        break;
      case "numbered":
        for (const item of block.items) {
          children.push(
            new Paragraph({
              numbering: { reference: "deck-numbered", level: 0 },
              spacing: { after: 60 },
              children: [textRun(item)],
            }),
          );
        }
        break;
      case "table":
        children.push(tableFrom(block), new Paragraph({ children: [] }));
        break;
      case "chart":
        children.push(image(await renderChartPng(block)), caption(block.title));
        break;
      case "diagram":
        children.push(image(await renderDiagramPng(block)), caption(block.title));
        break;
      case "pageBreak":
        children.push(new Paragraph({ children: [], pageBreakBefore: true }));
        break;
    }
  }
  return children;
};

export const buildDocx = async (content: DocumentContent): Promise<Uint8Array> => {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 120 },
      children: [textRun(content.title, { bold: true, size: 48 })],
    }),
  ];
  if (content.subtitle !== undefined && content.subtitle.length > 0) {
    children.push(
      new Paragraph({
        spacing: { after: 240 },
        children: [textRun(content.subtitle, { italics: true, size: 26, color: "666666" })],
      }),
    );
  }
  children.push(...(await docxBlocks(content.blocks)));
  const document = new Document({
    numbering: {
      config: [
        {
          reference: "deck-numbered",
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.START,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
      ],
    },
    styles: {
      default: {
        document: { run: { font: "Calibri", size: 22 } },
      },
    },
    sections: [{ children }],
  });
  const buffer = await Packer.toBuffer(document);
  return new Uint8Array(buffer);
};
