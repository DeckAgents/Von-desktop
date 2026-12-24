import type { DocumentBlock, DocumentContent } from "@von/contracts";

import { renderChartPng, renderDiagramPng } from "./charts.ts";

/** CSV, Markdown and HTML: plain-text writers over the same structured content. */

const csvCell = (value: string | number | null): string => {
  const text = value === null ? "" : String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const csvTable = (
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>,
): string => {
  const lines = [columns.map(csvCell).join(",")];
  for (const row of rows)
    lines.push(columns.map((_, index) => csvCell(row[index] ?? null)).join(","));
  return `${lines.join("\r\n")}\r\n`;
};

/**
 * CSV is a single table: the first sheet wins, then the first table block. A leading BOM keeps
 * Excel reading UTF-8 text such as names with accents.
 */
export const buildCsv = (content: DocumentContent): Uint8Array => {
  const sheet = content.sheets[0];
  const tableBlock = content.blocks.find(
    (block): block is Extract<DocumentBlock, { readonly type: "table" }> => block.type === "table",
  );
  const text =
    sheet !== undefined
      ? csvTable(sheet.columns, sheet.rows)
      : tableBlock !== undefined
        ? csvTable(tableBlock.columns, tableBlock.rows)
        : csvTable([content.title], []);
  return new Uint8Array(Buffer.from(`\uFEFF${text}`, "utf8"));
};

const mdCell = (value: string): string => value.replaceAll("|", "\\|").replaceAll("\n", " ");

const mdTable = (
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>,
): string => {
  const header = `| ${columns.map(mdCell).join(" | ")} |`;
  const rule = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows.map(
    (row) => `| ${columns.map((_, index) => mdCell(String(row[index] ?? ""))).join(" | ")} |`,
  );
  return [header, rule, ...body].join("\n");
};

/** Markdown blocks; charts and diagrams render as data tables so the file stays readable as text. */
export const markdownBlocks = (blocks: ReadonlyArray<DocumentBlock>): string => {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        parts.push(`${"#".repeat(block.level + 1)} ${block.text}`);
        break;
      case "paragraph":
        parts.push(block.text);
        break;
      case "bullets":
        parts.push(block.items.map((item) => `- ${item}`).join("\n"));
        break;
      case "numbered":
        parts.push(block.items.map((item, index) => `${index + 1}. ${item}`).join("\n"));
        break;
      case "table":
        parts.push(mdTable(block.columns, block.rows));
        break;
      case "chart":
        parts.push(
          `**${block.title}**\n\n${mdTable(
            block.labels,
            block.labels.map((label, index) => [label, String(block.values[index])]),
          )}`,
        );
        break;
      case "diagram":
        parts.push(
          `**${block.title}**\n\n${block.nodes.map((node) => `- ${node.label}`).join("\n")}${
            block.edges.length > 0
              ? `\n\n${block.edges
                  .map((edge) => {
                    const from =
                      block.nodes.find((node) => node.id === edge.from)?.label ?? edge.from;
                    const to = block.nodes.find((node) => node.id === edge.to)?.label ?? edge.to;
                    return `- ${from} → ${to}`;
                  })
                  .join("\n")}`
              : ""
          }`,
        );
        break;
      case "pageBreak":
        parts.push("---");
        break;
    }
  }
  return parts.join("\n\n");
};

export const buildMarkdown = (content: DocumentContent): Uint8Array => {
  const lines: string[] = [`# ${content.title}`];
  if (content.subtitle !== undefined && content.subtitle.length > 0) {
    lines.push(`*${content.subtitle}*`);
  }
  const body = markdownBlocks(content.blocks);
  if (body.length > 0) lines.push(body);
  return new Uint8Array(Buffer.from(`${lines.join("\n\n")}\n`, "utf8"));
};

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const htmlTable = (
  columns: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>,
): string =>
  [
    "<table>",
    `<thead><tr>${columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}</tr></thead>`,
    `<tbody>${rows
      .map(
        (row) =>
          `<tr>${columns.map((_, index) => `<td>${escapeHtml(String(row[index] ?? ""))}</td>`).join("")}</tr>`,
      )
      .join("")}</tbody>`,
    "</table>",
  ].join("\n");

const pngDataUri = (png: Uint8Array): string =>
  `data:image/png;base64,${Buffer.from(png).toString("base64")}`;

/** Standalone styled HTML: one self-contained file, charts inline as PNG data URIs. */
export const buildHtml = async (content: DocumentContent): Promise<Uint8Array> => {
  const body: string[] = [
    `<header class="title"><h1>${escapeHtml(content.title)}</h1>${
      content.subtitle !== undefined && content.subtitle.length > 0
        ? `<p class="subtitle">${escapeHtml(content.subtitle)}</p>`
        : ""
    }</header>`,
  ];
  for (const block of content.blocks) {
    switch (block.type) {
      case "heading":
        body.push(`<h${block.level + 1}>${escapeHtml(block.text)}</h${block.level + 1}>`);
        break;
      case "paragraph":
        body.push(`<p>${escapeHtml(block.text)}</p>`);
        break;
      case "bullets":
        body.push(`<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`);
        break;
      case "numbered":
        body.push(`<ol>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>`);
        break;
      case "table":
        body.push(htmlTable(block.columns, block.rows));
        break;
      case "chart":
        body.push(
          `<figure><img src="${pngDataUri(await renderChartPng(block))}" alt="${escapeHtml(block.title)}"><figcaption>${escapeHtml(block.title)}</figcaption></figure>`,
        );
        break;
      case "diagram":
        body.push(
          `<figure><img src="${pngDataUri(await renderDiagramPng(block))}" alt="${escapeHtml(block.title)}"><figcaption>${escapeHtml(block.title)}</figcaption></figure>`,
        );
        break;
      case "pageBreak":
        body.push('<hr class="page-break">');
        break;
    }
  }
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(content.title)}</title>
<style>
  body { font-family: -apple-system, "Segoe UI", sans-serif; color: #1f2937; max-width: 760px; margin: 0 auto; padding: 32px 24px; line-height: 1.55; }
  .title { border-bottom: 3px solid #4472c4; padding-bottom: 12px; margin-bottom: 24px; }
  h1 { color: #4472c4; margin: 0 0 4px; }
  .subtitle { color: #6b7280; font-style: italic; margin: 0; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th { background: #4472c4; color: #fff; text-align: left; }
  th, td { border: 1px solid #d9d9d9; padding: 6px 10px; }
  tr:nth-child(even) td { background: #f3f6fc; }
  figure { margin: 20px 0; text-align: center; }
  figure img { max-width: 100%; }
  figcaption { color: #6b7280; font-size: 0.9em; margin-top: 6px; }
  hr.page-break { border: none; border-top: 1px dashed #d9d9d9; margin: 32px 0; }
</style>
</head>
<body>
${body.join("\n")}
</body>
</html>
`;
  return new Uint8Array(Buffer.from(html, "utf8"));
};
