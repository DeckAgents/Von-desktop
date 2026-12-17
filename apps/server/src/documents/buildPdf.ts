import * as PdfLib from "pdf-lib";

import type { DocumentBlock, DocumentContent } from "@deckcode/contracts";

import { renderChartPng, renderDiagramPng } from "./charts.ts";

/** PDFs: structured content laid out with pdf-lib — real text, tables, and rendered chart images. */

const PAGE = PdfLib.PageSizes.A4;
const MARGIN = 56;
const CONTENT_WIDTH = PAGE[0] - MARGIN * 2;
const LINE_HEIGHT = 1.35;

const BRAND: [number, number, number] = [0.13, 0.24, 0.62];
const TEXT: [number, number, number] = [0.12, 0.16, 0.22];
const MUTED: [number, number, number] = [0.42, 0.45, 0.5];
const GRID: [number, number, number] = [0.85, 0.87, 0.9];

/**
 * pdf-lib's standard fonts are WinAnsi-encoded: a character outside that encoding throws. Map
 * the common punctuation, then replace anything else — structured content may be any language,
 * and a PDF with a replaced character beats a failed build.
 */
const winAnsiMap: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u2018\u2019\u201A\u201B]/gu, "'"],
  [/[\u201C\u201D\u201E\u201F]/gu, '"'],
  [/[\u2013\u2014\u2012\u2015]/gu, "-"],
  [/[\u2026]/gu, "..."],
  [/[\u00A0]/gu, " "],
  [/[\u2022]/gu, "-"],
  [/[\u2192]/gu, "->"],
  [/[\u20AC]/gu, "EUR"],
];
const toWinAnsi = (text: string): string => {
  let mapped = text.normalize("NFC");
  for (const [pattern, replacement] of winAnsiMap) mapped = mapped.replace(pattern, replacement);
  // WinAnsi covers Latin-1 plus the mapped punctuation; anything above U+00FF cannot encode.
  return mapped.replace(/[\u0100-\u{10FFFF}]/gu, "?");
};

export const buildPdf = async (content: DocumentContent): Promise<Uint8Array> => {
  const document = await PdfLib.PDFDocument.create();
  document.setTitle(content.title);
  document.setCreator("Von");
  const font = await document.embedFont(PdfLib.StandardFonts.Helvetica);
  const bold = await document.embedFont(PdfLib.StandardFonts.HelveticaBold);

  let page = document.addPage(PAGE);
  let y = PAGE[1] - MARGIN;

  const newPage = (): void => {
    page = document.addPage(PAGE);
    y = PAGE[1] - MARGIN;
  };
  const ensure = (needed: number): void => {
    if (y - needed < MARGIN) newPage();
  };

  const wrapped = (
    text: string,
    size: number,
    width: number,
    useBold = false,
  ): ReadonlyArray<string> => {
    const active = useBold ? bold : font;
    const lines: string[] = [];
    let line = "";
    for (const word of toWinAnsi(text).split(/\s+/u)) {
      const candidate = line.length === 0 ? word : `${line} ${word}`;
      if (active.widthOfTextAtSize(candidate, size) <= width || line.length === 0) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }
    if (line.length > 0) lines.push(line);
    return lines;
  };

  const drawTextLine = (
    text: string,
    size: number,
    color: [number, number, number],
    indent = 0,
    useBold = false,
    leading = size * LINE_HEIGHT,
  ): void => {
    for (const line of wrapped(text, size, CONTENT_WIDTH - indent, useBold)) {
      ensure(leading);
      page.drawText(line, {
        x: MARGIN + indent,
        y: y - size,
        size,
        font: useBold ? bold : font,
        color: PdfLib.rgb(color[0], color[1], color[2]),
      });
      y -= leading;
    }
  };

  const drawTable = (block: Extract<DocumentBlock, { readonly type: "table" }>): void => {
    const weights = block.columns.map((column) => column.length + 4);
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
    const widths = weights.map((weight) => (weight / weightSum) * CONTENT_WIDTH);
    const size = 9.5;
    const rowHeight = 20;
    const drawRow = (cells: ReadonlyArray<string>, header: boolean): void => {
      ensure(rowHeight + 2);
      const baseline = y - rowHeight;
      if (header) {
        page.drawRectangle({
          x: MARGIN,
          y: baseline,
          width: CONTENT_WIDTH,
          height: rowHeight,
          color: PdfLib.rgb(BRAND[0], BRAND[1], BRAND[2]),
        });
      }
      let x = MARGIN;
      block.columns.forEach((_, index) => {
        // widths has one entry per column.
        const width = widths[index] ?? CONTENT_WIDTH;
        const cell = toWinAnsi(cells[index] ?? "");
        let text = cell;
        while (text.length > 1 && bold.widthOfTextAtSize(text, size) > width - 8) {
          text = text.slice(0, -1);
        }
        if (text !== cell && text.length > 1) text = `${text.slice(0, -1).trimEnd()}…`;
        page.drawText(text, {
          x: x + 4,
          y: baseline + (rowHeight - size) / 2,
          size,
          font: header ? bold : font,
          color: header ? PdfLib.rgb(1, 1, 1) : PdfLib.rgb(TEXT[0], TEXT[1], TEXT[2]),
        });
        if (!header) {
          page.drawLine({
            start: { x, y: baseline },
            end: { x, y: baseline + rowHeight },
            color: PdfLib.rgb(GRID[0], GRID[1], GRID[2]),
          });
        }
        x += width;
      });
      page.drawLine({
        start: { x, y: baseline },
        end: { x, y: baseline + rowHeight },
        color: PdfLib.rgb(GRID[0], GRID[1], GRID[2]),
      });
      page.drawLine({
        start: { x: MARGIN, y: baseline },
        end: { x: MARGIN + CONTENT_WIDTH, y: baseline },
        color: PdfLib.rgb(GRID[0], GRID[1], GRID[2]),
      });
      y -= rowHeight;
    };
    y -= 6;
    drawRow(block.columns, true);
    for (const row of block.rows) drawRow(row, false);
    y -= 12;
  };

  const drawImage = async (png: Uint8Array, title: string): Promise<void> => {
    const image = await document.embedPng(png);
    const width = CONTENT_WIDTH;
    const height = (width * image.height) / image.width;
    ensure(height + 40);
    page.drawImage(image, { x: MARGIN, y: y - height, width, height });
    y -= height + 14;
    drawTextLine(title, 9, MUTED, 0, false, 14);
    y -= 10;
  };

  // Title block
  drawTextLine(content.title, 24, BRAND, 0, true, 30);
  if (content.subtitle !== undefined && content.subtitle.length > 0) {
    drawTextLine(content.subtitle, 12, MUTED, 0, false, 18);
  }
  y -= 8;

  for (const block of content.blocks) {
    switch (block.type) {
      case "heading":
        y -= block.level === 1 ? 10 : 6;
        drawTextLine(
          block.text,
          block.level === 1 ? 16 : block.level === 2 ? 13 : 11.5,
          TEXT,
          0,
          true,
        );
        y -= 2;
        break;
      case "paragraph":
        drawTextLine(block.text, 10.5, TEXT);
        y -= 6;
        break;
      case "bullets":
        for (const item of block.items) {
          drawTextLine(`•  ${item}`, 10.5, TEXT, 14);
        }
        y -= 6;
        break;
      case "numbered":
        block.items.forEach((item, index) => {
          drawTextLine(`${index + 1}.  ${item}`, 10.5, TEXT, 14);
        });
        y -= 6;
        break;
      case "table":
        drawTable(block);
        break;
      case "chart":
        await drawImage(await renderChartPng(block), block.title);
        break;
      case "diagram":
        await drawImage(await renderDiagramPng(block), block.title);
        break;
      case "pageBreak":
        newPage();
        break;
    }
  }
  return document.save();
};
