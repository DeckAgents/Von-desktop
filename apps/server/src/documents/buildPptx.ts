import PptxGenJS from "pptxgenjs";

import type { DocumentBlock, DocumentContent, DeckSlide } from "@von/contracts";

import { renderChartPng, renderDiagramPng } from "./charts.ts";

/** Decks: 16:9 slides with title layouts, styled body text, tables and rendered visuals. */

// pptxgenjs's default import is typed as its module namespace under NodeNext even though the
// runtime default export is the class, so the builder speaks to it through these narrow
// structural types covering exactly what this builder uses.
interface PptxTextRun {
  readonly text: string;
  readonly options?: { readonly bullet?: boolean; readonly breakLine?: boolean };
}
interface PptxTextOptions {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h?: number;
  readonly fontSize?: number;
  readonly bold?: boolean;
  readonly color?: string;
  readonly fontFace?: string;
  readonly lineSpacingMultiple?: number;
}
interface PptxSlide {
  background: { readonly color: string };
  readonly addText: (
    text: string | ReadonlyArray<PptxTextRun>,
    options: PptxTextOptions,
  ) => unknown;
  readonly addShape: (
    shape: "rect",
    options: {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly fill: { readonly color: string };
    },
  ) => unknown;
  readonly addTable: (
    rows: ReadonlyArray<ReadonlyArray<{ readonly text: string; readonly options?: object }>>,
    options: {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly fontFace?: string;
      readonly fontSize?: number;
      readonly border?: { readonly type: "solid"; readonly color: string; readonly pt: number };
    },
  ) => unknown;
  readonly addImage: (image: {
    readonly data: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }) => unknown;
  readonly addNotes: (notes: string) => unknown;
}
interface PptxPresentation {
  layout: string;
  readonly addSlide: () => PptxSlide;
  readonly write: (options: { readonly outputType: "nodebuffer" }) => Promise<Buffer>;
}
const PptxGenJs = PptxGenJS as unknown as new () => PptxPresentation;

const BRAND = "4472C4";
const TEXT = "1F2937";
const MUTED = "6B7280";
const IMAGE_WIDTH = 8.4; // inches, inside a 10" slide with margins

const toBase64 = (png: Uint8Array): string =>
  `image/png;base64,${Buffer.from(png).toString("base64")}`;

type SlideWithTable = DeckSlide & {
  readonly table?: {
    readonly columns: ReadonlyArray<string>;
    readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  };
};

/** Blocks become slides: a level-1 heading starts one, everything else fills it. */
const slidesFromBlocks = async (
  blocks: ReadonlyArray<DocumentBlock>,
): Promise<ReadonlyArray<SlideWithTable>> => {
  const slides: SlideWithTable[] = [];
  let current: { title: string; bullets: string[] } | null = null;
  const push = (): void => {
    if (current !== null && (current.bullets.length > 0 || current.title.length > 0)) {
      slides.push({ ...current });
    }
  };
  for (const block of blocks) {
    if (block.type === "heading") {
      push();
      current = { title: block.text, bullets: [] };
    } else if (block.type === "paragraph") {
      if (current === null) current = { title: "", bullets: [] };
      current.bullets.push(block.text);
    } else if (block.type === "bullets" || block.type === "numbered") {
      if (current === null) current = { title: "", bullets: [] };
      current.bullets.push(...block.items);
    } else if (block.type === "table") {
      push();
      current = null;
      slides.push({ title: "", bullets: [], table: { columns: block.columns, rows: block.rows } });
    }
    // Chart and diagram blocks render as images below; page breaks fall out of slide boundaries.
  }
  push();
  return slides;
};

export const buildPptx = async (content: DocumentContent): Promise<Uint8Array> => {
  const pptx = new PptxGenJs();
  pptx.layout = "LAYOUT_16x9";

  const title = pptx.addSlide();
  title.background = { color: "FFFFFF" };
  title.addText(content.title, {
    x: 0.6,
    y: 2.1,
    w: 8.8,
    h: 1.2,
    fontSize: 40,
    bold: true,
    color: BRAND,
    fontFace: "Calibri",
  });
  if (content.subtitle !== undefined && content.subtitle.length > 0) {
    title.addText(content.subtitle, {
      x: 0.6,
      y: 3.3,
      w: 8.8,
      h: 0.7,
      fontSize: 20,
      color: MUTED,
      fontFace: "Calibri",
    });
  }

  const blockSlides = await slidesFromBlocks(content.blocks);
  const deckSlides: ReadonlyArray<SlideWithTable> =
    content.slides.length > 0
      ? [...blockSlides, ...content.slides]
      : blockSlides.length > 0
        ? blockSlides
        : [];

  for (const slide of deckSlides) {
    const added = pptx.addSlide();
    added.background = { color: "FFFFFF" };
    let bodyTop = 0.6;
    if (slide.title.length > 0) {
      added.addText(slide.title, {
        x: 0.6,
        y: 0.45,
        w: 8.8,
        h: 0.9,
        fontSize: 28,
        bold: true,
        color: TEXT,
        fontFace: "Calibri",
      });
      // A thin brand rule under the title keeps slides anchored.
      added.addShape("rect", { x: 0.62, y: 1.35, w: 1.6, h: 0.045, fill: { color: BRAND } });
      bodyTop = 1.7;
    }
    if (slide.table !== undefined) {
      added.addTable(
        [
          slide.table.columns.map((column) => ({
            text: column,
            options: { bold: true, color: "FFFFFF", fill: { color: BRAND } },
          })),
          ...slide.table.rows.map((row) => row.map((cell) => ({ text: cell, options: {} }))),
        ],
        {
          x: 0.6,
          y: bodyTop,
          w: 8.8,
          fontFace: "Calibri",
          fontSize: 14,
          border: { type: "solid", color: "D9D9D9", pt: 0.5 },
        },
      );
    } else if (slide.bullets.length > 0) {
      added.addText(
        slide.bullets.map((text) => ({ text, options: { bullet: true, breakLine: true } })),
        {
          x: 0.6,
          y: bodyTop,
          w: 8.8,
          h: 3.4,
          fontSize: 18,
          color: TEXT,
          fontFace: "Calibri",
          lineSpacingMultiple: 1.2,
        },
      );
    }
    if (slide.notes !== undefined && slide.notes.length > 0) added.addNotes(slide.notes);
  }

  for (const block of content.blocks) {
    if (block.type !== "chart" && block.type !== "diagram") continue;
    const added = pptx.addSlide();
    added.background = { color: "FFFFFF" };
    added.addText(block.title, {
      x: 0.6,
      y: 0.45,
      w: 8.8,
      h: 0.8,
      fontSize: 24,
      bold: true,
      color: TEXT,
      fontFace: "Calibri",
    });
    const png =
      block.type === "chart" ? await renderChartPng(block) : await renderDiagramPng(block);
    const height = (IMAGE_WIDTH * 520) / 900;
    added.addImage({ data: toBase64(png), x: 0.8, y: 1.5, w: IMAGE_WIDTH, h: height });
  }

  const buffer = await pptx.write({ outputType: "nodebuffer" });
  return new Uint8Array(buffer);
};
