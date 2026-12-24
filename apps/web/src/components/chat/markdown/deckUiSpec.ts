/**
 * The `deck-ui` fenced block: a small, data-only spec a reply can carry to render a
 * styled visual inline. The text is model output, so every reader returns `null`
 * rather than throwing, and an unreadable block degrades to an ordinary code block.
 */
export type DeckUiTone = "info" | "success" | "warning" | "error";

export interface DeckUiStatBlock {
  readonly type: "stat";
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly tone?: DeckUiTone;
}

export interface DeckUiBarsBlock {
  readonly type: "bars";
  readonly items: ReadonlyArray<{ readonly label: string; readonly value: number }>;
  readonly unit?: string;
}

export interface DeckUiTableBlock {
  readonly type: "table";
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
}

export interface DeckUiCalloutBlock {
  readonly type: "callout";
  readonly text: string;
  readonly title?: string;
  readonly tone?: DeckUiTone;
}

export interface DeckUiListBlock {
  readonly type: "list";
  readonly items: ReadonlyArray<string>;
  readonly ordered?: boolean;
}

export interface DeckUiDividerBlock {
  readonly type: "divider";
}

export interface DeckUiTabsBlock {
  readonly type: "tabs";
  readonly tabs: ReadonlyArray<{
    readonly label: string;
    readonly blocks: ReadonlyArray<DeckUiBlock>;
  }>;
}

export type DeckUiBlock =
  | DeckUiStatBlock
  | DeckUiBarsBlock
  | DeckUiTableBlock
  | DeckUiCalloutBlock
  | DeckUiListBlock
  | DeckUiDividerBlock
  | DeckUiTabsBlock;

export interface DeckUiSpec {
  readonly title?: string;
  readonly blocks: ReadonlyArray<DeckUiBlock>;
}

/** Keeps a runaway block from growing a reply's parse cost without bound. */
export const DECK_UI_MAX_BLOCKS = 40;
const MAX_TEXT = 2_000;
const MAX_COLUMNS = 12;
const MAX_ROWS = 60;
const MAX_BARS = 24;
const MAX_LIST_ITEMS = 24;
const MAX_TABS = 8;

const TONES: ReadonlyArray<DeckUiTone> = ["info", "success", "warning", "error"];

function readText(value: unknown, maxLength = MAX_TEXT): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.slice(0, maxLength) : undefined;
}

function readTone(value: unknown): DeckUiTone | undefined {
  return TONES.find((tone) => tone === value);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readArray(value: unknown, limit: number): ReadonlyArray<unknown> | null {
  return Array.isArray(value) && value.length > 0 && value.length <= limit ? value : null;
}

function readBlock(value: unknown, depth: number): DeckUiBlock | null {
  const record = readRecord(value);
  if (!record) return null;
  switch (record.type) {
    case "stat": {
      const label = readText(record.label);
      const stat = readText(record.value, 120);
      if (!label || !stat) return null;
      const hint = readText(record.hint, 240);
      const tone = readTone(record.tone);
      return {
        type: "stat",
        label,
        value: stat,
        ...(hint ? { hint } : {}),
        ...(tone ? { tone } : {}),
      };
    }
    case "bars": {
      const entries = readArray(record.items, MAX_BARS);
      if (!entries) return null;
      const items = entries.flatMap((entry) => {
        const item = readRecord(entry);
        const label = readText(item?.label, 120);
        const value =
          typeof item?.value === "number" && Number.isFinite(item.value) ? item.value : null;
        return label && value !== null ? [{ label, value }] : [];
      });
      if (items.length !== entries.length) return null;
      const unit = readText(record.unit, 24);
      return { type: "bars", items, ...(unit ? { unit } : {}) };
    }
    case "table": {
      const columns = readArray(record.columns, MAX_COLUMNS);
      const rows = readArray(record.rows, MAX_ROWS);
      if (!columns || !rows) return null;
      const headings = columns.flatMap((column) => readText(column, 120) ?? []);
      if (headings.length !== columns.length) return null;
      const cells = rows.flatMap((row) => {
        const values = Array.isArray(row) ? row : null;
        if (!values || values.length !== headings.length) return [];
        const texts = values.flatMap((cell) => readText(cell, 400) ?? []);
        return texts.length === values.length ? [texts] : [];
      });
      if (cells.length !== rows.length) return null;
      return { type: "table", columns: headings, rows: cells };
    }
    case "callout": {
      const text = readText(record.text);
      if (!text) return null;
      const title = readText(record.title, 160);
      const tone = readTone(record.tone);
      return { type: "callout", text, ...(title ? { title } : {}), ...(tone ? { tone } : {}) };
    }
    case "list": {
      const entries = readArray(record.items, MAX_LIST_ITEMS);
      if (!entries) return null;
      const items = entries.flatMap((entry) => readText(entry, 400) ?? []);
      if (items.length !== entries.length) return null;
      return { type: "list", items, ...(record.ordered === true ? { ordered: true } : {}) };
    }
    case "divider":
      return { type: "divider" };
    case "tabs": {
      // One level only: nested tabs would be a navigation problem to render, not a visual.
      if (depth > 0) return null;
      const entries = readArray(record.tabs, MAX_TABS);
      if (!entries) return null;
      const tabs = entries.flatMap((entry) => {
        const tab = readRecord(entry);
        const label = readText(tab?.label, 80);
        const blocks = readBlocks(tab?.blocks, depth + 1);
        return label && blocks ? [{ label, blocks }] : [];
      });
      if (tabs.length !== entries.length) return null;
      return { type: "tabs", tabs };
    }
    default:
      return null;
  }
}

function readBlocks(value: unknown, depth: number): ReadonlyArray<DeckUiBlock> | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > DECK_UI_MAX_BLOCKS) return null;
  const blocks = value.flatMap((entry) => {
    const block = readBlock(entry, depth);
    return block ? [block] : [];
  });
  return blocks.length === value.length ? blocks : null;
}

/**
 * Parses a `deck-ui` fence. `null` means "not a usable spec": the caller should
 * render the fence as ordinary code, so a model mistake costs nothing.
 */
export function readDeckUiSpec(text: string): DeckUiSpec | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const record = readRecord(value);
  if (!record) return null;
  const blocks = readBlocks(record.blocks, 0);
  if (!blocks) return null;
  const title = readText(record.title, 160);
  return { ...(title ? { title } : {}), blocks };
}
