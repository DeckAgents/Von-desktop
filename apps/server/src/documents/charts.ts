import type * as Canvas from "@napi-rs/canvas";

import type { DocumentBlock } from "@von/contracts";

let canvasModulePromise: Promise<typeof import("@napi-rs/canvas")> | undefined;

const loadCanvas = (): Promise<typeof import("@napi-rs/canvas")> =>
  (canvasModulePromise ??= import("@napi-rs/canvas"));

/**
 * Charts and diagrams render to PNG through @napi-rs/canvas (already the PDF stack's rasterizer
 * via pdfjs-dist). The model emits structured content; this module draws it. Rendering is
 * deterministic given the same input apart from font metrics.
 */

const PALETTE = [
  "#4472c4",
  "#e15759",
  "#76b7b2",
  "#f28e2b",
  "#59a14f",
  "#edc949",
  "#af7aa1",
  "#ff9da7",
  "#9c755f",
  "#bab0ac",
] as const;

const WIDTH = 900;
const HEIGHT = 520;
const BACKGROUND = "#ffffff";
const TEXT = "#1f2937";
const MUTED = "#6b7280";
const GRID = "#e5e7eb";

const DIAGRAM_NODE_FILL = "#eef2fb";
const DIAGRAM_NODE_BORDER = "#4472c4";
const DIAGRAM_EDGE = "#94a3b8";

const paletteColor = (index: number): string => PALETTE[index % PALETTE.length] ?? "#4472c4";

export type ChartSpec = Extract<DocumentBlock, { readonly type: "chart" }>;
export type DiagramSpec = Extract<DocumentBlock, { readonly type: "diagram" }>;

const roundRect = (
  ctx: Canvas.SKRSContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.arcTo(x + width, y, x + width, y + radius, radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.arcTo(x + width, y + height, x + width - radius, y + height, radius);
  ctx.lineTo(x + radius, y + height);
  ctx.arcTo(x, y + height, x, y + height - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
};

const clipText = (ctx: Canvas.SKRSContext2D, text: string, maxWidth: number): string => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
};

const drawTitle = (ctx: Canvas.SKRSContext2D, title: string): number => {
  ctx.fillStyle = TEXT;
  ctx.font = "600 26px sans-serif";
  ctx.textBaseline = "top";
  ctx.fillText(clipText(ctx, title, WIDTH - 96), 48, 36);
  return 92;
};

/** Bar and line charts share the axis frame; the y range always includes zero. */
const drawValueFrame = (
  ctx: Canvas.SKRSContext2D,
  values: ReadonlyArray<number>,
  labels: ReadonlyArray<string>,
  top: number,
): { readonly plotLeft: number; readonly plotTop: number; readonly plotBottom: number } => {
  const plotLeft = 92;
  const plotRight = WIDTH - 48;
  const plotBottom = HEIGHT - 84;
  const plotTop = top;
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const y = (value: number): number => plotBottom - ((value - min) / span) * (plotBottom - plotTop);

  ctx.strokeStyle = GRID;
  ctx.fillStyle = MUTED;
  ctx.font = "14px sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = min + (span * tick) / 4;
    const tickY = y(value);
    ctx.beginPath();
    ctx.moveTo(plotLeft, tickY);
    ctx.lineTo(plotRight, tickY);
    ctx.stroke();
    const text = formatTick(value);
    ctx.fillText(clipText(ctx, text, plotLeft - 12), plotLeft - 12, tickY);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const slot = (plotRight - plotLeft) / labels.length;
  labels.forEach((label, index) => {
    ctx.fillStyle = MUTED;
    ctx.fillText(
      clipText(ctx, label, Math.max(24, slot - 10)),
      plotLeft + slot * (index + 0.5),
      plotBottom + 10,
    );
  });
  return { plotLeft, plotTop, plotBottom };
};

const formatTick = (value: number): string => {
  const rounded =
    Math.abs(value) >= 1000
      ? `${Math.round(value / 100) / 10}k`
      : String(Math.round(value * 100) / 100);
  return rounded;
};

const drawBarChart = (ctx: Canvas.SKRSContext2D, spec: ChartSpec, top: number): void => {
  const { plotLeft, plotTop, plotBottom } = drawValueFrame(ctx, spec.values, spec.labels, top);
  const max = Math.max(0, ...spec.values);
  const min = Math.min(0, ...spec.values);
  const span = max - min || 1;
  const plotRight = WIDTH - 48;
  const slot = (plotRight - plotLeft) / spec.values.length;
  const barWidth = Math.min(120, slot * 0.62);
  ctx.textAlign = "center";
  spec.values.forEach((value, index) => {
    const centerX = plotLeft + slot * (index + 0.5);
    const y = plotBottom - ((value - min) / span) * (plotBottom - plotTop);
    ctx.fillStyle = paletteColor(index);
    ctx.fillRect(
      centerX - barWidth / 2,
      Math.min(y, plotBottom),
      barWidth,
      Math.abs(y - plotBottom),
    );
    ctx.fillStyle = TEXT;
    ctx.font = "600 13px sans-serif";
    ctx.textBaseline = value >= 0 ? "bottom" : "top";
    ctx.fillText(formatTick(value), centerX, value >= 0 ? y - 4 : y + 4);
  });
};

const drawLineChart = (ctx: Canvas.SKRSContext2D, spec: ChartSpec, top: number): void => {
  const { plotLeft, plotTop, plotBottom } = drawValueFrame(ctx, spec.values, spec.labels, top);
  const max = Math.max(0, ...spec.values);
  const min = Math.min(0, ...spec.values);
  const span = max - min || 1;
  const plotRight = WIDTH - 48;
  const step = spec.values.length > 1 ? (plotRight - plotLeft) / (spec.values.length - 1) : 0;
  const x = (index: number): number =>
    spec.values.length > 1 ? plotLeft + step * index : (plotLeft + plotRight) / 2;
  const y = (value: number): number => plotBottom - ((value - min) / span) * (plotBottom - plotTop);
  ctx.strokeStyle = paletteColor(0);
  ctx.lineWidth = 3;
  ctx.beginPath();
  spec.values.forEach((value, index) => {
    if (index === 0) ctx.moveTo(x(index), y(value));
    else ctx.lineTo(x(index), y(value));
  });
  ctx.stroke();
  spec.values.forEach((value, index) => {
    ctx.fillStyle = paletteColor(0);
    ctx.beginPath();
    ctx.arc(x(index), y(value), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = TEXT;
    ctx.font = "600 13px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = value >= max && value >= 0 ? "top" : "bottom";
    ctx.fillText(formatTick(value), x(index), value >= 0 ? y(value) - 10 : y(value) + 10);
  });
};

const drawPieChart = (ctx: Canvas.SKRSContext2D, spec: ChartSpec, top: number): void => {
  const total = spec.values.reduce((sum, value) => sum + Math.max(0, value), 0) || 1;
  const centerX = (WIDTH - 260) / 2 + 24;
  const centerY = (top + HEIGHT) / 2;
  const radius = Math.min((HEIGHT - top) / 2 - 36, (WIDTH - 300) / 2 - 24);
  let angle = -Math.PI / 2;
  spec.values.forEach((value, index) => {
    const slice = (Math.max(0, value) / total) * Math.PI * 2;
    ctx.fillStyle = paletteColor(index);
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.arc(centerX, centerY, radius, angle, angle + slice);
    ctx.closePath();
    ctx.fill();
    angle += slice;
  });
  // Legend to the right: swatch, label, share.
  const legendLeft = WIDTH - 240;
  const rowHeight = 30;
  const legendTop = top + 16;
  ctx.font = "15px sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  spec.labels.forEach((label, index) => {
    const rowY = legendTop + index * rowHeight;
    if (rowY > HEIGHT - 24) return;
    ctx.fillStyle = paletteColor(index);
    ctx.fillRect(legendLeft, rowY - 7, 14, 14);
    ctx.fillStyle = TEXT;
    const share = Math.round((Math.max(0, spec.values[index] ?? 0) / total) * 100);
    ctx.fillText(
      clipText(ctx, `${label} (${share}%)`, WIDTH - legendLeft - 24),
      legendLeft + 22,
      rowY,
    );
  });
};

export const renderChartPng = async (spec: ChartSpec): Promise<Buffer> => {
  const Canvas = await loadCanvas();
  const canvas = Canvas.createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const top = drawTitle(ctx, spec.title);
  if (spec.chartKind === "bar") drawBarChart(ctx, spec, top);
  else if (spec.chartKind === "line") drawLineChart(ctx, spec, top);
  else drawPieChart(ctx, spec, top);
  return canvas.encode("png");
};

/** Layered left-to-right flow: nodes with no incoming edges start level 0. */
const diagramLevels = (spec: DiagramSpec): Map<string, number> => {
  const levels = new Map<string, number>();
  const incoming = new Map<string, ReadonlyArray<string>>(spec.nodes.map((node) => [node.id, []]));
  for (const edge of spec.edges) {
    const current = incoming.get(edge.to);
    if (current !== undefined) incoming.set(edge.to, [...current, edge.from]);
  }
  const visit = (id: string, level: number, seen: Set<string>): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const known = levels.get(id);
    if (known !== undefined && known >= level) return;
    levels.set(id, level);
    for (const edge of spec.edges) {
      if (edge.from === id) visit(edge.to, level + 1, seen);
    }
  };
  for (const node of spec.nodes) {
    if ((incoming.get(node.id) ?? []).length === 0) visit(node.id, 0, new Set());
  }
  // Cycles never got a level; place them after their first parent.
  for (const node of spec.nodes) {
    if (!levels.has(node.id)) visit(node.id, 0, new Set());
  }
  return levels;
};

export const renderDiagramPng = async (spec: DiagramSpec): Promise<Buffer> => {
  const Canvas = await loadCanvas();
  const levels = diagramLevels(spec);
  const byLevel = new Map<number, string[]>();
  for (const node of spec.nodes) {
    const level = levels.get(node.id) ?? 0;
    byLevel.set(level, [...(byLevel.get(level) ?? []), node.id]);
  }
  const levelCount = Math.max(1, ...byLevel.keys().map((level) => level + 1));

  // Measure first, then lay out: boxes size to their label.
  const probe = Canvas.createCanvas(10, 10).getContext("2d");
  probe.font = "15px sans-serif";
  const nodeWidth = new Map<string, number>();
  for (const node of spec.nodes) {
    nodeWidth.set(node.id, Math.min(220, Math.max(96, probe.measureText(node.label).width + 32)));
  }
  const nodeHeight = 56;
  const gapX = 56;
  const gapY = 108;
  const positions = new Map<string, { readonly x: number; readonly y: number }>();
  const levelIds = [...byLevel].sort((a, b) => a[0] - b[0]);
  const levelWidths = levelIds.map(([, ids]) => {
    const width =
      ids.reduce((sum, id) => sum + (nodeWidth.get(id) ?? 0), 0) +
      gapX * Math.max(0, ids.length - 1);
    return Math.max(96, width);
  });
  const maxLevelWidth = Math.max(320, ...levelWidths);
  const canvasWidth = Math.ceil(maxLevelWidth + 96);
  const canvasHeight = Math.ceil(120 + levelCount * gapY + 40);
  const canvas = Canvas.createCanvas(canvasWidth, canvasHeight);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  const top = drawTitle(ctx, spec.title);
  const originY = top + 24;

  levelIds.forEach(([level, ids], index) => {
    // levelWidths has one entry per level.
    let x = (canvasWidth - (levelWidths[index] ?? maxLevelWidth)) / 2;
    const y = originY + level * gapY;
    for (const id of ids) {
      const nodeWidthValue = nodeWidth.get(id) ?? 120;
      positions.set(id, { x: x + nodeWidthValue / 2, y });
      x += nodeWidthValue + gapX;
    }
  });

  // Edges first so boxes overlay their endpoints.
  ctx.strokeStyle = DIAGRAM_EDGE;
  ctx.fillStyle = DIAGRAM_EDGE;
  ctx.lineWidth = 2;
  for (const edge of spec.edges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const startY = from.y + nodeHeight;
    const endY = to.y - 12;
    ctx.beginPath();
    ctx.moveTo(from.x, startY);
    ctx.lineTo(to.x, endY - 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(to.x, endY);
    ctx.lineTo(to.x - 5, endY - 8);
    ctx.lineTo(to.x + 5, endY - 8);
    ctx.closePath();
    ctx.fill();
  }

  ctx.font = "15px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const node of spec.nodes) {
    const position = positions.get(node.id);
    if (position === undefined) continue;
    const width = nodeWidth.get(node.id) ?? 120;
    ctx.fillStyle = DIAGRAM_NODE_FILL;
    ctx.strokeStyle = DIAGRAM_NODE_BORDER;
    roundRect(ctx, position.x - width / 2, position.y, width, nodeHeight, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = TEXT;
    ctx.fillText(clipText(ctx, node.label, width - 16), position.x, position.y + nodeHeight / 2);
  }
  return canvas.encode("png");
};
