// exceljs is CJS: the default import is its module.exports (Workbook lives there) under every loader.
import ExcelJS from "exceljs";

import type { DocumentBlock, DocumentContent, SpreadsheetSheet } from "@deckcode/contracts";

import { renderChartPng, renderDiagramPng } from "./charts.ts";

/** Workbooks: sheets with real formulas, styled headers and sized columns; blocks land on extra sheets. */

const BRAND = "FF4472C4";
const MIN_COLUMN_WIDTH = 10;
const MAX_COLUMN_WIDTH = 60;

const IMAGE_WIDTH = 640;
const IMAGE_HEIGHT = 370;

const cellText = (value: string | number | null): string | number | null =>
  typeof value === "number" ? value : value;

const addSheet = (workbook: ExcelJS.Workbook, sheet: SpreadsheetSheet): void => {
  const worksheet = workbook.addWorksheet(sheet.name);
  worksheet.columns = sheet.columns.map((column, index) => {
    const widest = Math.max(
      column.length,
      ...sheet.rows.map((row) => String(row[index] ?? "").length),
      MIN_COLUMN_WIDTH - 2,
    );
    return {
      header: column,
      width: Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, widest + 2)),
    };
  });
  // Real formulas, not precomputed strings: Excel evaluates them on open.
  const formulas = new Map<string, string>();
  for (const formula of sheet.formulas) {
    formulas.set(`${formula.row}:${formula.column}`, formula.formula);
  }
  sheet.rows.forEach((row, rowIndex) => {
    const added = worksheet.addRow(row.map(cellText));
    // Address cells directly: eachCell skips empty cells, exactly where formulas often sit.
    for (let columnNumber = 1; columnNumber <= sheet.columns.length; columnNumber += 1) {
      const formula = formulas.get(`${rowIndex + 2}:${columnNumber}`);
      if (formula !== undefined) {
        // exceljs stores formulas without the leading equals sign.
        added.getCell(columnNumber).value = { formula: formula.replace(/^=/, "") };
      }
    }
  });
  const header = worksheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
  header.alignment = { vertical: "middle", horizontal: "left" };
  header.height = 20;
  if (sheet.rows.length > 0) {
    worksheet.views = [{ state: "frozen", ySplit: 1 } as ExcelJS.WorksheetView];
  }
};

/** Table blocks render as formatted areas; returns the last row used on that sheet. */
const addTableBlock = (
  worksheet: ExcelJS.Worksheet,
  block: Extract<DocumentBlock, { readonly type: "table" }>,
  startRow: number,
): number => {
  const header = worksheet.getRow(startRow);
  header.values = block.columns.map((column) => column);
  header.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
  let row = startRow;
  for (const cells of block.rows) {
    row += 1;
    worksheet.getRow(row).values = cells.map((cell) => cell);
  }
  return row;
};

export const buildXlsx = async (content: DocumentContent): Promise<Uint8Array> => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Von";
  // exceljs's workbook metadata wants a plain Date; this builder runs outside an Effect context.
  // @effect-diagnostics-next-line globalDate:off
  workbook.created = new Date();

  const usableSheets =
    content.sheets.length > 0
      ? content.sheets
      : [{ name: "Sheet1", columns: ["Item"], rows: [[content.title]], formulas: [] }];
  for (const sheet of usableSheets) {
    addSheet(workbook, sheet);
  }

  const blocks = content.blocks;
  const hasNotes = blocks.some(
    (block) => block.type !== "chart" && block.type !== "diagram" && block.type !== "pageBreak",
  );
  const hasVisuals = blocks.some((block) => block.type === "chart" || block.type === "diagram");
  if (hasNotes) {
    const notes = workbook.addWorksheet("Notes");
    notes.columns = [{ width: 28 }, { width: 100 }];
    notes.getRow(1).values = ["Section", "Content"];
    notes.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    notes.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
    let row = 1;
    for (const block of blocks) {
      if (block.type === "heading") {
        row += 1;
        const added = notes.addRow(["Heading", block.text]);
        added.font = { bold: true };
      } else if (block.type === "paragraph") {
        row += 1;
        notes.addRow(["Paragraph", block.text]);
      } else if (block.type === "bullets" || block.type === "numbered") {
        for (const item of block.items) {
          row += 1;
          notes.addRow([block.type === "bullets" ? "Bullet" : "Step", item]);
        }
      } else if (block.type === "table") {
        row += 2;
        row = addTableBlock(notes, block, row + 1);
      }
    }
  }
  if (hasVisuals) {
    const visuals = workbook.addWorksheet("Charts");
    let imageRow = 1;
    for (const block of blocks) {
      if (block.type !== "chart" && block.type !== "diagram") continue;
      const titleCell = visuals.getCell(`A${imageRow}`);
      titleCell.value = block.title;
      titleCell.font = { bold: true, size: 12 };
      const png =
        block.type === "chart" ? await renderChartPng(block) : await renderDiagramPng(block);
      // exceljs's own Buffer type predates the generic Node Buffer, so the widths overlap
      // imperfectly and the cast goes through unknown.
      const imageId = workbook.addImage({
        buffer: png as unknown as ExcelJS.Buffer,
        extension: "png",
      });
      visuals.addImage(imageId, {
        tl: { col: 0, row: imageRow },
        ext: { width: IMAGE_WIDTH, height: IMAGE_HEIGHT },
      });
      // Rows are 20px by default; leave room for the image below the title row.
      imageRow += Math.ceil(IMAGE_HEIGHT / 20) + 2;
    }
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
};
