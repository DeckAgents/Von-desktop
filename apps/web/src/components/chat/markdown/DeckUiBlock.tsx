import { useGT } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import type { DeckUiBlock, DeckUiSpec, DeckUiTone } from "./deckUiSpec";

function withStableKeys<T>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
): Array<{ key: string; item: T }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item };
  });
}

function blockKey(block: DeckUiBlock): string {
  switch (block.type) {
    case "stat":
      return `stat:${block.label}:${block.value}`;
    case "bars":
      return `bars:${block.items.map((item) => item.label).join(",")}`;
    case "table":
      return `table:${block.columns.join(",")}`;
    case "callout":
      return `callout:${block.title ?? ""}:${block.text.slice(0, 24)}`;
    case "list":
      return `list:${block.items[0] ?? ""}`;
    case "divider":
      return "divider";
    case "tabs":
      return `tabs:${block.tabs.map((tab) => tab.label).join(",")}`;
  }
}

const TONE_TEXT: Record<DeckUiTone, string> = {
  info: "text-info",
  success: "text-success-foreground",
  warning: "text-warning-foreground",
  error: "text-error",
};

const TONE_BORDER: Record<DeckUiTone, string> = {
  info: "border-info/60",
  success: "border-success/60",
  warning: "border-warning/60",
  error: "border-error/60",
};

const TONE_SURFACE: Record<DeckUiTone, string> = {
  info: "bg-info/10",
  success: "bg-success/10",
  warning: "bg-warning/10",
  error: "bg-error/10",
};

const CHART_COLORS = 6;

function StatBlock({ block }: { readonly block: Extract<DeckUiBlock, { type: "stat" }> }) {
  return (
    <div className="min-w-0 rounded-lg border border-border/60 bg-background/40 px-3 py-2">
      <div className="truncate text-xs text-muted-foreground">{block.label}</div>
      <div
        className={cn(
          "truncate text-xl font-semibold tabular-nums",
          block.tone && TONE_TEXT[block.tone],
        )}
      >
        {block.value}
      </div>
      {block.hint ? (
        <div className="truncate text-xs text-muted-foreground">{block.hint}</div>
      ) : null}
    </div>
  );
}

function BarsBlock({ block }: { readonly block: Extract<DeckUiBlock, { type: "bars" }> }) {
  const max = Math.max(...block.items.map((item) => item.value), 0);
  const keyedItems = withStableKeys(block.items, (item) => item.label);
  return (
    <div className="flex flex-col gap-1.5">
      {keyedItems.map(({ key, item }, index) => (
        <div key={key} className="flex items-center gap-2 text-xs">
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="w-24 shrink-0 truncate text-muted-foreground">{item.label}</span>
              }
            />
            <TooltipPopup>{item.label}</TooltipPopup>
          </Tooltip>
          <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted/60">
            <span
              className="block h-full rounded-full"
              style={{
                width: `${max > 0 ? Math.max(2, (item.value / max) * 100) : 0}%`,
                backgroundColor: `var(--chart-${(index % CHART_COLORS) + 1})`,
              }}
            />
          </span>
          <span className="w-16 shrink-0 text-end tabular-nums">
            {item.value}
            {block.unit ?? ""}
          </span>
        </div>
      ))}
    </div>
  );
}

function TableBlock({ block }: { readonly block: Extract<DeckUiBlock, { type: "table" }> }) {
  const keyedColumns = withStableKeys(block.columns, (column) => column);
  const keyedRows = withStableKeys(block.rows, (row) => row.join("\u0000"));
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr>
            {keyedColumns.map(({ key, item: column }) => (
              <th
                key={key}
                scope="col"
                className="border-b border-border/60 px-2 py-1 text-start font-medium text-muted-foreground"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keyedRows.map(({ key: rowKey, item: row }) => (
            <tr key={rowKey} className="border-b border-border/40 last:border-b-0">
              {withStableKeys(row, (cell) => cell).map(({ key: cellKey, item: cell }) => (
                <td key={cellKey} className="px-2 py-1 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CalloutBlock({ block }: { readonly block: Extract<DeckUiBlock, { type: "callout" }> }) {
  const tone = block.tone ?? "info";
  return (
    <div
      role="note"
      className={cn(
        "rounded-lg border-s-2 px-3 py-2 text-sm",
        TONE_BORDER[tone],
        TONE_SURFACE[tone],
      )}
    >
      {block.title ? (
        <div className={cn("mb-0.5 font-medium", TONE_TEXT[tone])}>{block.title}</div>
      ) : null}
      <div className="whitespace-pre-wrap">{block.text}</div>
    </div>
  );
}

function ListBlock({ block }: { readonly block: Extract<DeckUiBlock, { type: "list" }> }) {
  const List = block.ordered ? "ol" : "ul";
  const keyedItems = withStableKeys(block.items, (item) => item);
  return (
    <List
      className={cn(
        "ms-4 flex flex-col gap-0.5 text-sm",
        block.ordered ? "list-decimal" : "list-disc",
      )}
    >
      {keyedItems.map(({ key, item }) => (
        <li key={key}>{item}</li>
      ))}
    </List>
  );
}

function TabsBlock({ block }: { readonly block: Extract<DeckUiBlock, { type: "tabs" }> }) {
  const [selected, setSelected] = useState(0);
  // A spec that changed under a live block can leave the index past the last tab.
  const index = Math.min(selected, block.tabs.length - 1);
  const active = block.tabs[index];
  const keyedTabs = withStableKeys(block.tabs, (tab) => tab.label);
  const keyedActiveBlocks = active ? withStableKeys(active.blocks, blockKey) : [];
  return (
    <div className="flex flex-col gap-2">
      <div role="tablist" className="flex flex-wrap gap-1">
        {keyedTabs.map(({ key, item: tab }, tabIndex) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tabIndex === index}
            onClick={() => setSelected(tabIndex)}
            className={cn(
              "rounded-md px-2 py-1 text-xs transition-colors",
              tabIndex === index
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:bg-secondary/60",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {active ? (
        <div role="tabpanel" className="flex flex-col gap-2">
          {keyedActiveBlocks.map(({ key, item: child }) => (
            <DeckUiBlockView key={key} block={child} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DeckUiBlockView({ block }: { readonly block: DeckUiBlock }) {
  switch (block.type) {
    case "stat":
      return <StatBlock block={block} />;
    case "bars":
      return <BarsBlock block={block} />;
    case "table":
      return <TableBlock block={block} />;
    case "callout":
      return <CalloutBlock block={block} />;
    case "list":
      return <ListBlock block={block} />;
    case "divider":
      return <hr className="my-0.5 border-border/60" />;
    case "tabs":
      return <TabsBlock block={block} />;
  }
}

/** Renders a parsed `deck-ui` fence as cards and charts in the thread's own styling. */
export function DeckUiBlock({ spec }: { readonly spec: DeckUiSpec }) {
  const gt = useGT();
  const stats = spec.blocks.filter((block) => block.type === "stat");
  const keyedStats = withStableKeys(stats, blockKey);
  const keyedBodyBlocks = withStableKeys(
    spec.blocks.filter((block) => block.type !== "stat" || stats.length === 1),
    blockKey,
  );
  return (
    <div
      role="group"
      aria-label={spec.title ?? gt("Visual")}
      data-deck-ui=""
      className="my-2 flex w-full min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/40 p-3"
    >
      {spec.title ? <div className="text-sm font-medium text-foreground">{spec.title}</div> : null}
      {stats.length > 1 ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
          {keyedStats.map(({ key, item: block }) => (
            <DeckUiBlockView key={key} block={block} />
          ))}
        </div>
      ) : null}
      {keyedBodyBlocks.map(({ key, item: block }) => (
        <DeckUiBlockView key={key} block={block} />
      ))}
    </div>
  );
}
