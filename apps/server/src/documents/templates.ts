import type {
  DeckSlide,
  DocumentBlock,
  DocumentContent,
  DocumentTemplateId,
  SpreadsheetSheet,
} from "@von/contracts";

/**
 * The four templates are content transforms: they impose a proven structure (title blocks,
 * section headings, totals with real formulas) so a request that just says "use the report
 * template" comes out visibly better than raw blocks.
 */

/** Block item arrays require at least one entry; callers check length before calling. */
const nonEmpty = (items: ReadonlyArray<string>): [string, ...string[]] => {
  const [first, ...rest] = items;
  if (first === undefined) throw new Error("Expected at least one item.");
  return [first, ...rest];
};

/** One page: title block, an overview lead, key points, next steps. Content is trimmed to fit. */
export const briefTemplate = (content: DocumentContent): DocumentContent => {
  const paragraphs = content.blocks.filter(
    (block): block is Extract<DocumentBlock, { readonly type: "paragraph" }> =>
      block.type === "paragraph",
  );
  const bulletItems = content.blocks
    .filter(
      (block): block is Extract<DocumentBlock, { readonly type: "bullets" }> =>
        block.type === "bullets",
    )
    .flatMap((block) => block.items);
  const firstParagraph = paragraphs[0]?.text ?? content.subtitle ?? content.title;
  const points =
    bulletItems.length > 0
      ? bulletItems
      : paragraphs.slice(1, 4).map((paragraph) => paragraph.text);
  const steps = content.blocks.find(
    (block): block is Extract<DocumentBlock, { readonly type: "numbered" }> =>
      block.type === "numbered",
  )?.items ?? ["Review and share for comments."];
  return {
    ...content,
    blocks: [
      { type: "heading", level: 1, text: "Overview" },
      { type: "paragraph", text: firstParagraph },
      ...(points.length > 0
        ? [
            { type: "heading", level: 1, text: "Key points" } as const,
            { type: "bullets", items: nonEmpty(points.slice(0, 6)) } as const,
          ]
        : []),
      { type: "heading", level: 1, text: "Next steps" },
      { type: "numbered", items: nonEmpty(steps.slice(0, 5)) },
    ],
  };
};

/** A titled, sectioned report: an executive summary lead-in, then the body's own headings. */
export const reportTemplate = (content: DocumentContent): DocumentContent => {
  const firstParagraph = content.blocks.find(
    (block): block is Extract<DocumentBlock, { readonly type: "paragraph" }> =>
      block.type === "paragraph",
  );
  const body: DocumentBlock[] = [
    { type: "heading", level: 1, text: "Executive summary" },
    ...(firstParagraph === undefined
      ? [{ type: "paragraph", text: content.subtitle ?? content.title } as const]
      : [{ type: "paragraph", text: firstParagraph.text } as const]),
    { type: "pageBreak" },
    ...content.blocks,
  ];
  return { ...content, blocks: body };
};

/** Slides from prose: a heading starts a slide; following text and lists become its bullets. */
export const deckTemplate = (content: DocumentContent): DeckSlide[] => {
  const slides: DeckSlide[] = [];
  let current: { title: string; bullets: string[] } | null = null;
  const push = (): void => {
    if (current !== null && (current.title.length > 0 || current.bullets.length > 0)) {
      slides.push({ ...current });
    }
  };
  for (const block of content.blocks) {
    if (block.type === "heading") {
      push();
      current = { title: block.text, bullets: [] };
    } else if (block.type === "paragraph") {
      if (current === null) current = { title: content.title, bullets: [] };
      current.bullets.push(block.text);
    } else if (block.type === "bullets" || block.type === "numbered") {
      if (current === null) current = { title: content.title, bullets: [] };
      current.bullets.push(...block.items);
    } else if (block.type === "table") {
      push();
      current = null;
      slides.push({
        title: "",
        bullets: block.rows.map((row) => row.map((cell) => cell ?? "").join(" · ")),
      });
    }
  }
  push();
  return [...content.slides, ...slides];
};

/** Budget sheets gain a real SUM totals row under every numeric column. */
export const budgetTemplate = (sheets: ReadonlyArray<SpreadsheetSheet>): SpreadsheetSheet[] =>
  sheets.map((sheet) => {
    if (sheet.rows.length === 0) return sheet;
    // A column is summable when every data cell in it is a number.
    const summable = sheet.columns.map((_, index) =>
      sheet.rows.every((row) => typeof row[index] === "number"),
    );
    const anySummable = summable.some((value) => value);
    if (!anySummable) return sheet;
    const totalsRowIndex = sheet.rows.length + 2; // header is row 1
    const totalsRow = sheet.columns.map((_, index) =>
      index === 0 ? "Total" : summable[index] ? null : "",
    );
    const formulas = [...sheet.formulas];
    sheet.columns.forEach((_, index) => {
      if (index === 0 || !summable[index]) return;
      const letter = columnLetter(index + 1);
      formulas.push({
        row: totalsRowIndex,
        column: index + 1,
        formula: `=SUM(${letter}2:${letter}${totalsRowIndex - 1})`,
      });
    });
    // The totals row is data too, so the builder writes it; its cells come from the formulas.
    return { ...sheet, rows: [...sheet.rows, totalsRow], formulas };
  });

const columnLetter = (column: number): string => {
  let letter = "";
  let remaining = column;
  while (remaining > 0) {
    const offset = (remaining - 1) % 26;
    letter = `${String.fromCharCode(65 + offset)}${letter}`;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return letter;
};

/** A template that names no format still normalizes content, so any format benefits. */
export const applyTemplate = (
  template: DocumentTemplateId,
  content: DocumentContent,
): DocumentContent => {
  switch (template) {
    case "brief":
      return briefTemplate(content);
    case "report":
      return reportTemplate(content);
    case "deck":
      return { ...content, slides: deckTemplate(content) };
    case "budget":
      return {
        ...content,
        sheets:
          content.sheets.length > 0
            ? budgetTemplate(content.sheets)
            : budgetTemplate([
                {
                  name: "Budget",
                  columns: ["Item", "Amount"],
                  rows: content.blocks
                    .filter(
                      (block): block is Extract<DocumentBlock, { readonly type: "paragraph" }> =>
                        block.type === "paragraph",
                    )
                    .slice(0, 20)
                    .map((block) => [block.text, null]),
                  formulas: [],
                },
              ]),
      };
  }
};
