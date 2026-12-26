import {
  ArchiveIcon,
  BrainIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  GlobeIcon,
  LayoutListIcon,
  ListChecksIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PlugIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
  TerminalIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@von/contracts";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@von/client-runtime/state/context-window";
import { useQuietThreadProjection, useQuietThreadVisibleTurnItems } from "~/state/entities";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import {
  buildContextTreemapTree,
  computeContextUsageBreakdown,
  CONTEXT_BUCKET_META,
  focusMatchesBucket,
  formatContextPercent,
  SMALL_TREEMAP_KEY,
  type ContextBucketId,
  type ContextBucketRow,
  type ContextUsageBreakdown,
  type TreemapNode,
} from "./contextUsagePanel.logic";

type HistoryMode = "added" | "total" | "cache";
type FocusKey = ContextBucketId | typeof SMALL_TREEMAP_KEY | null;

const RING_RADIUS = 6.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const HOVER_LEAVE_MS = 115;
const FLEX_GROW_SCALE = 100;

const BUCKET_ICON: Record<ContextBucketId, ComponentType<{ className?: string }>> = {
  shell: TerminalIcon,
  checkpoint: ArchiveIcon,
  thinking: BrainIcon,
  files: FileTextIcon,
  messages: MessageSquareIcon,
  web_search: GlobeIcon,
  plans: ListChecksIcon,
  tool_catalog: LayoutListIcon,
  skills: ScrollTextIcon,
  system: SlidersHorizontalIcon,
  mcp_instructions: PlugIcon,
  unattributed: MoreHorizontalIcon,
};

const HATCH_BG =
  "repeating-linear-gradient(-45deg, transparent 0 3px, color-mix(in oklab, var(--muted-foreground) 22%, transparent) 3px 4px)";
const SHEEN_BG =
  "linear-gradient(to bottom, color-mix(in oklab, var(--foreground) 6%, transparent) 0%, transparent 55%)";
const DOT_MATRIX_BG =
  "radial-gradient(color-mix(in oklab, var(--muted-foreground) 26%, transparent) 0.85px, transparent 0.85px)";

function useBucketLabel(): (id: ContextBucketId | typeof SMALL_TREEMAP_KEY) => string {
  const gt = useGT();
  return (id) => {
    switch (id) {
      case "shell":
        return gt("Shell");
      case "checkpoint":
        return gt("Checkpoint");
      case "thinking":
        return gt("Thinking");
      case "files":
        return gt("Files");
      case "messages":
        return gt("Messages");
      case "web_search":
        return gt("Web search");
      case "plans":
        return gt("Plans");
      case "tool_catalog":
        return gt("Tool catalog");
      case "skills":
        return gt("Skills");
      case "system":
        return gt("System");
      case "mcp_instructions":
        return gt("MCP instructions");
      case "unattributed":
        return gt("Unattributed");
      case SMALL_TREEMAP_KEY:
        return gt("Setup");
    }
  };
}

export default function ContextUsagePanel({
  threadRef,
  hasProject,
  hasTools = true,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly hasProject: boolean;
  readonly hasTools?: boolean;
}) {
  const gt = useGT();
  const bucketLabel = useBucketLabel();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const [panelWidth, setPanelWidth] = useState(440);
  const [selectedCat, setSelectedCat] = useState<FocusKey>(null);
  const [hoveredCat, setHoveredCat] = useState<FocusKey>(null);
  const [historyMode, setHistoryMode] = useState<HistoryMode>("added");
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const [expandedAll, setExpandedAll] = useState<ReadonlySet<ContextBucketId>>(() => new Set());

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- tracks panel container width via ResizeObserver for responsive treemap and ledger thresholds
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    setPanelWidth(el.clientWidth || 440);
    return observeResize(el, () => {
      setPanelWidth(el.clientWidth || 440);
    });
  }, []);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- clears the 115ms hover-leave debounce timer on unmount
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const enterHover = (cat: Exclude<FocusKey, null>) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredCat(cat);
  };

  const leaveHover = (cat: Exclude<FocusKey, null>) => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoveredCat((prev) => (prev === cat ? null : prev));
    }, HOVER_LEAVE_MS);
  };

  const toggleSelect = (cat: Exclude<FocusKey, null>) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setSelectedCat((prev) => (prev === cat ? null : cat));
  };

  const threadProjection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const visibleTurnItems = useQuietThreadVisibleTurnItems(threadRef) ?? [];

  const activeProviderThread = threadProjection?.providerThreads.find(
    (thread) => thread.id === threadProjection.thread.activeProviderThreadId,
  );
  const liveUsage = latestProviderTurnTokenUsage(
    threadProjection?.providerTurns ?? [],
    threadProjection,
    activeProviderThread,
  );
  const snapshot = deriveLatestContextWindowSnapshot(
    visibleTurnItems,
    liveUsage,
    activeProviderThread,
  );
  const hasMcp = visibleTurnItems.some(
    ({ item }) => item.type === "system_notice" && item.mcpSignIn !== undefined,
  );
  const breakdown = computeContextUsageBreakdown({
    visibleTurnItems,
    providerTurns: threadProjection?.providerTurns ?? [],
    snapshot,
    hasProject,
    hasTools,
    hasMcp,
  });

  const padX = panelWidth < 380 ? 14 : 20;
  const innerW = Math.max(210, Math.floor(panelWidth - padX * 2));
  const mapH = innerW >= 500 ? 96 : 88;
  const mapW = Math.max(196, innerW - 7);
  const wide = innerW >= 420;
  const barW = Math.max(44, Math.min(116, Math.round(innerW * (wide ? 0.22 : 0.16))));
  const focus = hoveredCat ?? selectedCat;
  const prefix = breakdown.isEstimated ? "~" : "";

  const treemapRoot = buildContextTreemapTree(breakdown);

  const railDenom =
    breakdown.maxTokens !== null
      ? Math.max(breakdown.maxTokens, breakdown.totalTokens)
      : Math.max(1, breakdown.totalTokens);
  const notchPercent =
    breakdown.autoCompactThreshold !== null &&
    breakdown.autoCompactThreshold > 0 &&
    breakdown.autoCompactThreshold < railDenom
      ? (breakdown.autoCompactThreshold / railDenom) * 100
      : null;

  const ringStrokeDashoffset =
    breakdown.usedPercent !== null
      ? RING_CIRCUMFERENCE * (1 - Math.min(100, Math.max(0, breakdown.usedPercent)) / 100)
      : RING_CIRCUMFERENCE;
  const ringToneClass =
    breakdown.usedPercent === null
      ? "stroke-muted-foreground"
      : breakdown.usedPercent >= 85
        ? "stroke-destructive"
        : breakdown.usedPercent >= 60
          ? "stroke-warning"
          : "stroke-muted-foreground";

  const showCache =
    breakdown.cacheHitPercent !== null &&
    (breakdown.cacheStepCount > 1 || (snapshot?.cachedInputTokens ?? 0) > 0);
  const cacheLow = breakdown.cacheStepCount >= 3 && (breakdown.cacheHitPercent ?? 100) < 50;
  const inlineCache = showCache && innerW >= 380;
  const stackCache = showCache && !inlineCache;
  const narrowTok = innerW < 270;

  const rawJson = JSON.stringify(
    {
      totalTokens: breakdown.totalTokens,
      estimatedTotalTokens: breakdown.estimatedTotalTokens,
      maxTokens: breakdown.maxTokens,
      usedPercent: breakdown.usedPercent,
      cacheHitPercent:
        breakdown.cacheHitPercent !== null ? Number(breakdown.cacheHitPercent.toFixed(2)) : null,
      autoCompactThreshold: breakdown.autoCompactThreshold,
      session: breakdown.sessionRows.map((row) => ({
        id: row.id,
        tokens: row.tokens,
        count: row.count,
        percentOfUsed: Number(row.percentOfUsed.toFixed(2)),
      })),
      setup: breakdown.setupRows.map((row) => ({
        id: row.id,
        tokens: row.tokens,
        percentOfUsed: Number(row.percentOfUsed.toFixed(2)),
      })),
      unattributedTokens: breakdown.unattributedTokens,
      history: breakdown.history.map((point) => ({
        turn: point.index,
        addedTokens: point.addedTokens,
        totalTokens: point.totalTokens,
        cachedTokens: point.cachedTokens,
        dominant: point.dominantBucket,
      })),
      reportedSnapshot: breakdown.reportedSnapshot,
    },
    null,
    2,
  );

  const handleDownload = () => {
    const blob = new Blob([rawJson], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `context-usage-${threadRef.threadId.slice(0, 8)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  const handleCopyRaw = () => {
    void navigator.clipboard.writeText(rawJson).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    });
  };

  const toggleShowAll = (id: ContextBucketId) => {
    setExpandedAll((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const cacheButton = showCache ? (
    <button
      type="button"
      onClick={() => setHistoryMode((prev) => (prev === "cache" ? "added" : "cache"))}
      className={cn(
        "rounded-sm px-1 py-0.5 text-xs tabular-nums transition-colors hover:bg-accent/60",
        cacheLow
          ? "text-warning"
          : historyMode === "cache"
            ? "text-foreground"
            : "text-muted-foreground/80",
      )}
    >
      {gt("Cache hit {percent}%", { percent: (breakdown.cacheHitPercent ?? 0).toFixed(2) })}
    </button>
  ) : null;

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
        <div className="flex flex-col gap-2.5 pt-2.5 pb-4" style={{ paddingInline: `${padX}px` }}>
          {/* 1. OpenCode Header + ShareBar with needle tick */}
          <div className="flex flex-col gap-2">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                <svg className="size-4 shrink-0 -rotate-90" viewBox="0 0 18 18" aria-hidden="true">
                  <circle
                    cx="9"
                    cy="9"
                    r={RING_RADIUS}
                    fill="none"
                    strokeWidth="2"
                    className="stroke-border/80"
                  />
                  {breakdown.usedPercent !== null ? (
                    <circle
                      cx="9"
                      cy="9"
                      r={RING_RADIUS}
                      fill="none"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      strokeDashoffset={ringStrokeDashoffset}
                      className={cn("transition-[stroke-dashoffset] duration-150", ringToneClass)}
                    />
                  ) : null}
                </svg>
                <span className="shrink-0 text-sm font-medium tracking-tight text-foreground tabular-nums">
                  {breakdown.usedPercent !== null
                    ? `${prefix}${breakdown.usedPercent}%`
                    : `${prefix}${formatContextWindowTokens(breakdown.totalTokens)}`}
                </span>
                {breakdown.maxTokens !== null ? (
                  <>
                    <span className="size-0.5 shrink-0 rounded-full bg-muted-foreground/60" />
                    <span className="truncate text-xs text-muted-foreground tabular-nums">
                      {narrowTok
                        ? `${prefix}${formatContextWindowTokens(breakdown.totalTokens)}`
                        : `${prefix}${formatContextWindowTokens(breakdown.totalTokens)} / ${formatContextWindowTokens(breakdown.maxTokens)}`}
                    </span>
                  </>
                ) : null}
                {inlineCache ? (
                  <>
                    <span className="size-0.5 shrink-0 rounded-full bg-muted-foreground/60" />
                    {cacheButton}
                  </>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setShowRaw((prev) => !prev)}
                  aria-pressed={showRaw}
                  className={cn(
                    "flex h-6 items-center rounded-sm px-1.5 text-2xs font-medium transition-colors hover:bg-accent/60",
                    showRaw ? "bg-muted text-foreground" : "text-muted-foreground",
                  )}
                >
                  {gt("Raw")}
                </button>
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={handleDownload}
                      aria-label={gt("Download context JSON")}
                      className="flex size-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                    />
                  }
                  label={gt("Download JSON")}
                >
                  <DownloadIcon className="size-3.5" />
                </SharedTooltipTrigger>
              </div>
            </div>

            {/* Needle Rail */}
            <div className="relative h-2 w-full">
              <div className="absolute inset-x-0 top-0.5 h-1 rounded-xs bg-muted" />
              <div className="absolute inset-x-0 top-0.5 flex h-1 gap-px overflow-hidden rounded-xs">
                {breakdown.railSegments.map((seg) => {
                  const isHi = focusMatchesBucket(focus, seg.cat, breakdown.smallSet);
                  const isDim = focus !== null && !isHi;
                  return (
                    <div
                      key={seg.cat}
                      className="h-full rounded-xs transition-[opacity,background-color] duration-150"
                      style={{
                        flexGrow: seg.value,
                        flexBasis: 0,
                        backgroundColor:
                          seg.cat === "unattributed"
                            ? "var(--muted-foreground)"
                            : isHi
                              ? "var(--foreground)"
                              : CONTEXT_BUCKET_META[seg.cat].dotColor,
                        opacity: isDim ? (hoveredCat ? 0.36 : 0.28) : isHi ? 1 : 0.92,
                      }}
                    />
                  );
                })}
                {breakdown.railRemainingFree > 0 ? (
                  <div style={{ flexGrow: breakdown.railRemainingFree, flexBasis: 0 }} />
                ) : null}
              </div>
              {notchPercent !== null ? (
                <SharedTooltipTrigger
                  render={
                    <span
                      aria-hidden="true"
                      className="absolute top-0 h-2 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground/85"
                      style={{ left: `${notchPercent}%` }}
                    />
                  }
                  label={gt("Auto-compact at {tokens}", {
                    tokens: formatContextWindowTokens(breakdown.autoCompactThreshold),
                  })}
                />
              ) : null}
            </div>

            {stackCache ? <div className="flex items-center">{cacheButton}</div> : null}
          </div>

          {showRaw ? (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  {gt("Raw context snapshot")}
                </span>
                <button
                  type="button"
                  onClick={handleCopyRaw}
                  className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                >
                  {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                  {copied ? gt("Copied") : gt("Copy")}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-md border border-border/70 bg-muted/25 p-3 font-mono text-2xs leading-relaxed text-foreground/90">
                {rawJson}
              </pre>
            </div>
          ) : (
            <>
              {/* 2. OpenCode Squarified Treemap inside recessed 3px-padded tray */}
              {breakdown.totalTokens > 0 && treemapRoot ? (
                <section className="flex flex-col gap-1">
                  <h3 className="flex h-5 items-center text-xs text-muted-foreground">
                    {gt("Context used")}
                  </h3>
                  <div className="w-full rounded-md border border-border/60 bg-muted/35 p-0.75">
                    <div className="w-full" style={{ height: `${mapH}px` }}>
                      <TreemapNodeView
                        node={treemapRoot}
                        parentDir={null}
                        mapW={mapW}
                        mapH={mapH}
                        prefix={prefix}
                        selectedCat={selectedCat}
                        hoveredCat={hoveredCat}
                        smallSet={breakdown.smallSet}
                        labelFor={bucketLabel}
                        onEnter={enterHover}
                        onLeave={leaveHover}
                        onToggle={toggleSelect}
                      />
                    </div>
                  </div>
                </section>
              ) : null}

              {/* 3. OpenCode Temporal Strip (Added | Total | Cache) */}
              {breakdown.history.length > 0 ? (
                <TemporalSection
                  breakdown={breakdown}
                  innerW={innerW}
                  mode={historyMode}
                  focus={focus}
                  onModeChange={setHistoryMode}
                  labelFor={bucketLabel}
                />
              ) : null}

              {/* 4. Session Ledger */}
              {breakdown.sessionRows.length > 0 ? (
                <LedgerSection
                  title={gt("Session")}
                  total={breakdown.sessionTotalTokens}
                  prefix={prefix}
                  rows={breakdown.sessionRows}
                  includeUnattributed={false}
                  breakdown={breakdown}
                  barW={barW}
                  focus={focus}
                  selectedCat={selectedCat}
                  hoveredCat={hoveredCat}
                  expandedAll={expandedAll}
                  labelFor={bucketLabel}
                  onEnter={enterHover}
                  onLeave={leaveHover}
                  onToggle={toggleSelect}
                  onShowAll={toggleShowAll}
                  onOpenRaw={() => setShowRaw(true)}
                />
              ) : null}

              {/* 5. Setup & rules Ledger */}
              {breakdown.setupRows.length > 0 || breakdown.hasUnattributedRow ? (
                <LedgerSection
                  title={gt("Setup & rules")}
                  total={breakdown.setupTotalTokens}
                  prefix={prefix}
                  rows={breakdown.setupRows}
                  includeUnattributed={breakdown.hasUnattributedRow}
                  breakdown={breakdown}
                  barW={barW}
                  focus={focus}
                  selectedCat={selectedCat}
                  hoveredCat={hoveredCat}
                  expandedAll={expandedAll}
                  labelFor={bucketLabel}
                  onEnter={enterHover}
                  onLeave={leaveHover}
                  onToggle={toggleSelect}
                  onShowAll={toggleShowAll}
                  onOpenRaw={() => setShowRaw(true)}
                />
              ) : null}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

function TreemapNodeView({
  node,
  parentDir,
  mapW,
  mapH,
  prefix,
  selectedCat,
  hoveredCat,
  smallSet,
  labelFor,
  onEnter,
  onLeave,
  onToggle,
}: {
  readonly node: TreemapNode;
  readonly parentDir: "row" | "col" | null;
  readonly mapW: number;
  readonly mapH: number;
  readonly prefix: string;
  readonly selectedCat: FocusKey;
  readonly hoveredCat: FocusKey;
  readonly smallSet: ReadonlySet<ContextBucketId>;
  readonly labelFor: (id: ContextBucketId | typeof SMALL_TREEMAP_KEY) => string;
  readonly onEnter: (cat: Exclude<FocusKey, null>) => void;
  readonly onLeave: (cat: Exclude<FocusKey, null>) => void;
  readonly onToggle: (cat: Exclude<FocusKey, null>) => void;
}) {
  if (node.kind === "split") {
    return (
      <div
        className={cn("flex min-h-0 min-w-0", node.dir === "row" ? "flex-row" : "flex-col")}
        style={{
          flexGrow: parentDir ? Math.max(1e-4, node.weight * FLEX_GROW_SCALE) : undefined,
          flexBasis: parentDir ? 0 : undefined,
          width: parentDir === "row" ? undefined : "100%",
          height: parentDir === "col" ? undefined : "100%",
        }}
      >
        {node.children.map((child, idx) => (
          <TreemapNodeView
            key={child.kind === "leaf" ? child.item.id : `${node.dir}-${idx}`}
            node={child}
            parentDir={node.dir}
            mapW={mapW}
            mapH={mapH}
            prefix={prefix}
            selectedCat={selectedCat}
            hoveredCat={hoveredCat}
            smallSet={smallSet}
            labelFor={labelFor}
            onEnter={onEnter}
            onLeave={onLeave}
            onToggle={onToggle}
          />
        ))}
      </div>
    );
  }

  const item = node.item;
  const isSmall = item.kind === "small";
  const isOther = item.kind === "other";
  const metaKey: ContextBucketId = isSmall ? "system" : (item.cat as ContextBucketId);
  const meta = CONTEXT_BUCKET_META[metaKey];
  const Icon = BUCKET_ICON[metaKey];
  const label = labelFor(item.cat);
  const pctText = `${prefix}${formatContextPercent(item.share)}`;
  const tokText = `${prefix}${formatContextWindowTokens(item.value)}`;

  const rw = Math.max(2, node.rw * mapW - 2);
  const rh = Math.max(2, node.rh * mapH - 2);
  const tileRadius = Math.max(2, Math.min(4, Math.floor(Math.min(rw, rh) * 0.45)));
  const needW = Math.ceil(label.length * 7.2) + 34;
  const showName = rw >= needW && rh >= 24;
  const showVal = rw >= 48 && rh >= 42;
  const tall = rw >= 90 && rh >= 56;
  const showCompactIcon = !showName && rw >= 22 && rh >= 22;
  const showCompactPct = showCompactIcon && rw >= 46 && rh >= 58;

  const focus = hoveredCat ?? selectedCat;
  const isPinned =
    selectedCat !== null &&
    (isSmall
      ? selectedCat === SMALL_TREEMAP_KEY || smallSet.has(selectedCat as ContextBucketId)
      : selectedCat === item.cat);
  const isFocused =
    focus !== null &&
    (isSmall
      ? focus === SMALL_TREEMAP_KEY || smallSet.has(focus as ContextBucketId)
      : focus === item.cat);
  const isDim = focus !== null && !isFocused;
  const dimAlpha = isDim ? (hoveredCat ? 0.56 : 0.4) : 1;

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          onMouseEnter={() => onEnter(item.cat)}
          onMouseLeave={() => onLeave(item.cat)}
          onClick={() => onToggle(item.cat)}
          className="min-h-0 min-w-0 overflow-hidden p-px text-left outline-none"
          style={{
            flexGrow: parentDir ? Math.max(1e-4, node.weight * FLEX_GROW_SCALE) : undefined,
            flexBasis: parentDir ? 0 : undefined,
            width: parentDir === "row" ? undefined : "100%",
            height: parentDir === "col" ? undefined : "100%",
          }}
        >
          <div
            className="relative size-full overflow-hidden border transition-[opacity,border-color,filter] duration-150 hover:brightness-110"
            style={{
              borderRadius: `${tileRadius}px`,
              backgroundColor: meta.fillColor,
              backgroundImage: isOther ? HATCH_BG : SHEEN_BG,
              borderColor: isFocused ? "var(--foreground)" : "var(--border)",
              borderWidth: isPinned ? "1px" : isFocused ? "0.75px" : "0.5px",
              opacity: dimAlpha,
            }}
          >
            {showCompactIcon ? (
              showCompactPct ? (
                <div className="flex size-full flex-col justify-between overflow-hidden px-1.5 py-1.5">
                  <span className="inline-flex shrink-0" style={{ color: meta.iconColor }}>
                    <Icon className="size-3.5 shrink-0" />
                  </span>
                  <span className="truncate text-xs font-medium tracking-tight text-foreground tabular-nums">
                    {pctText}
                  </span>
                </div>
              ) : (
                <div className="flex size-full items-center justify-center">
                  <span className="inline-flex" style={{ color: meta.iconColor }}>
                    <Icon className="size-3.5" />
                  </span>
                </div>
              )
            ) : null}

            {showName ? (
              <div
                className={cn(
                  "flex size-full flex-col overflow-hidden",
                  tall ? "justify-between px-2 py-1.5" : "justify-start gap-0.5 px-1.5 py-1",
                )}
              >
                <div className="flex min-w-0 items-center gap-1">
                  <span className="inline-flex shrink-0" style={{ color: meta.iconColor }}>
                    <Icon className="size-3 shrink-0" />
                  </span>
                  <span className="truncate text-2xs font-medium text-foreground">{label}</span>
                </div>
                {showVal ? (
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span
                      className={cn(
                        "truncate tabular-nums",
                        tall
                          ? "text-sm font-medium text-foreground"
                          : "text-2xs text-muted-foreground",
                      )}
                    >
                      {pctText}
                    </span>
                    {tall ? (
                      <span className="truncate text-2xs text-muted-foreground tabular-nums">
                        {tokText}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </button>
      }
      label={`${label} · ${tokText} (${pctText})`}
    />
  );
}

function TemporalSection({
  breakdown,
  innerW,
  mode,
  focus,
  onModeChange,
  labelFor,
}: {
  readonly breakdown: ContextUsageBreakdown;
  readonly innerW: number;
  readonly mode: HistoryMode;
  readonly focus: FocusKey;
  readonly onModeChange: (mode: HistoryMode) => void;
  readonly labelFor: (id: ContextBucketId | typeof SMALL_TREEMAP_KEY) => string;
}) {
  const gt = useGT();
  const steps = breakdown.history;
  const n = steps.length;
  const maxCols = innerW >= 520 ? 48 : innerW >= 380 ? 36 : 26;
  const cols = Math.max(1, Math.min(maxCols, n));
  const chartH = 44;
  const innerH = chartH - 4;

  const first = steps[0]!;
  const last = steps[n - 1]!;

  const bins = Array.from({ length: cols }, (_, b) => {
    const s0 = Math.floor((b / cols) * n);
    const s1 = Math.min(n, Math.max(s0 + 1, Math.floor(((b + 1) / cols) * n)));
    let added = 0;
    let cachedSum = 0;
    let promptSum = 0;
    let dominant: ContextBucketId = "system";
    let best = -1;
    const catSet = new Set<ContextBucketId>();
    for (let i = s0; i < s1; i += 1) {
      const st = steps[i]!;
      const inc = i === 0 ? st.totalTokens : st.addedTokens;
      added += inc;
      cachedSum += st.cachedTokens;
      promptSum += st.totalTokens;
      catSet.add(st.dominantBucket);
      for (const id of st.buckets) catSet.add(id);
      if (inc > best) {
        best = inc;
        dominant = st.dominantBucket;
      }
    }
    return { index: b, added, cachedSum, promptSum, dominant, catSet };
  });

  const restPeak = bins.slice(cols >= 4 ? 1 : 0).reduce((max, bin) => Math.max(max, bin.added), 0);
  const peak = restPeak > 0 ? restPeak : Math.max(1, bins[0]?.added ?? 1);
  const peakBinIdx = bins.findIndex((bin, i) => i >= (cols >= 4 ? 1 : 0) && bin.added === peak);

  const title =
    mode === "added"
      ? gt("Added over time")
      : mode === "total"
        ? gt("Total over time")
        : gt("Cache hit rate");

  const svgW = 480;
  const svgH = chartH;
  const padL = 2;
  const padR = 5;
  const padT = 6;
  const padB = 3;
  const pw = svgW - padL - padR;
  const ph = svgH - padT - padB;
  const peakPrompt = Math.max(1, ...steps.map((s) => s.totalTokens));
  const yMax =
    breakdown.maxTokens && peakPrompt >= breakdown.maxTokens * 0.35
      ? Math.max(breakdown.maxTokens, peakPrompt * 1.04)
      : peakPrompt * 1.16;
  const xPos = (i: number) => (n <= 1 ? padL + pw * 0.5 : padL + (i / (n - 1)) * pw);
  const yPos = (tok: number) => padT + ph - (Math.max(0, Math.min(yMax, tok)) / yMax) * ph;
  const linePts = steps
    .map((s, i) => `${xPos(i).toFixed(1)},${yPos(s.totalTokens).toFixed(1)}`)
    .join(" ");
  const areaPts = `${xPos(0).toFixed(1)},${padT + ph} ${linePts} ${xPos(n - 1).toFixed(1)},${padT + ph}`;

  return (
    <section className="flex flex-col gap-1">
      <div className="flex h-5 items-center justify-between gap-2">
        <h3 className="text-xs text-muted-foreground">{title}</h3>
        <div className="flex items-center gap-0.5">
          {(
            [
              { id: "added", label: gt("Added") },
              { id: "total", label: gt("Total") },
              { id: "cache", label: gt("Cache") },
            ] as const
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => onModeChange(option.id)}
              className={cn(
                "flex h-4.5 items-center rounded-xs px-1 text-2xs transition-colors hover:bg-accent/60",
                mode === option.id
                  ? "font-medium text-foreground"
                  : "text-muted-foreground/55 hover:text-muted-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1 rounded-md border border-border/60 bg-muted/35 px-2.5 pt-2 pb-1.5">
        <div
          className="relative w-full"
          style={{
            height: `${chartH}px`,
            backgroundImage: DOT_MATRIX_BG,
            backgroundSize: "6px 6px",
          }}
        >
          {mode === "total" ? (
            <svg
              className="size-full"
              viewBox={`0 0 ${svgW} ${svgH}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {breakdown.autoCompactThreshold !== null && breakdown.autoCompactThreshold <= yMax ? (
                <line
                  x1={padL}
                  y1={yPos(breakdown.autoCompactThreshold)}
                  x2={svgW - padR}
                  y2={yPos(breakdown.autoCompactThreshold)}
                  stroke="var(--muted-foreground)"
                  strokeWidth="0.75"
                  strokeDasharray="3,4"
                  opacity="0.65"
                />
              ) : null}
              {n === 1 ? (
                <circle
                  cx={xPos(0)}
                  cy={yPos(first.totalTokens)}
                  r="2.8"
                  fill="var(--foreground)"
                />
              ) : (
                <>
                  <polygon points={areaPts} fill="var(--foreground)" opacity="0.08" />
                  <polyline
                    points={linePts}
                    fill="none"
                    stroke="var(--foreground)"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <circle
                    cx={xPos(n - 1)}
                    cy={yPos(last.totalTokens)}
                    r="2.8"
                    fill="var(--foreground)"
                  />
                </>
              )}
            </svg>
          ) : mode === "cache" ? (
            <div className="flex size-full items-end gap-0.5 pt-0.75 pb-px">
              {bins.map((bin) => {
                const ratio =
                  bin.promptSum > 0 ? Math.max(0, Math.min(1, bin.cachedSum / bin.promptSum)) : 0;
                const isMiss = bin.index > 0 && ratio < 0.65;
                const h = ratio <= 0.01 ? 2 : Math.max(3, Math.round(ratio * innerH));
                return (
                  <SharedTooltipTrigger
                    key={bin.index}
                    render={
                      <div
                        className="min-w-px flex-1 rounded-xs"
                        style={{
                          maxWidth: "28px",
                          height: `${h}px`,
                          backgroundColor:
                            ratio <= 0.01
                              ? "var(--muted)"
                              : isMiss
                                ? "var(--warning)"
                                : "var(--muted-foreground)",
                          opacity: isMiss ? 0.85 : ratio >= 0.9 ? 0.85 : 0.62,
                        }}
                      />
                    }
                    label={gt("{pct}% cached", { pct: Math.round(ratio * 100) })}
                  />
                );
              })}
            </div>
          ) : (
            <div className="flex size-full items-end gap-0.5 pt-0.75 pb-px">
              {bins.map((bin) => {
                const isHit =
                  focus !== null &&
                  Array.from(bin.catSet).some((cat) =>
                    focusMatchesBucket(focus, cat, breakdown.smallSet),
                  );
                const isDim = focus !== null && !isHit;
                const isPeak = focus === null && bin.index === peakBinIdx;
                const h =
                  bin.added > 0
                    ? Math.max(3, Math.min(innerH, Math.round((bin.added / peak) * innerH)))
                    : 1;
                return (
                  <SharedTooltipTrigger
                    key={bin.index}
                    render={
                      <div
                        className="min-w-px flex-1 rounded-xs transition-[height,opacity] duration-150"
                        style={{
                          maxWidth: "28px",
                          height: `${h}px`,
                          backgroundColor:
                            bin.added <= 0
                              ? "var(--muted)"
                              : isHit
                                ? "var(--foreground)"
                                : CONTEXT_BUCKET_META[bin.dominant].dotColor,
                          opacity: isDim ? 0.3 : isHit || isPeak ? 0.96 : 0.82,
                        }}
                      />
                    }
                    label={`+${formatContextWindowTokens(bin.added)} · ${labelFor(bin.dominant)}`}
                  />
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-2xs tabular-nums">
          {mode === "cache" ? (
            <>
              <span className="text-muted-foreground/75">0–100%</span>
              <span className="text-muted-foreground/75">
                {breakdown.cacheMissCount > 0
                  ? `${(breakdown.cacheHitPercent ?? 0).toFixed(2)}% · ${gt("{count} miss", { count: breakdown.cacheMissCount })}`
                  : `${(breakdown.cacheHitPercent ?? 0).toFixed(2)}%`}
              </span>
              <span className="text-muted-foreground">
                {gt("Last {pct}%", { pct: Math.round(breakdown.lastCachePercent ?? 0) })}
              </span>
            </>
          ) : mode === "total" ? (
            <>
              <span className="text-muted-foreground/75">
                #{first.index} · {formatContextWindowTokens(first.totalTokens)}
              </span>
              <span className="text-muted-foreground/75">
                {breakdown.autoCompactThreshold !== null
                  ? gt("compact at {tokens}", {
                      tokens: formatContextWindowTokens(breakdown.autoCompactThreshold),
                    })
                  : ""}
              </span>
              <span className="text-muted-foreground">
                #{last.index} · {formatContextWindowTokens(last.totalTokens)}
              </span>
            </>
          ) : (
            <>
              <span className="text-muted-foreground/75">
                #{first.index} · {formatContextWindowTokens(first.totalTokens)}
              </span>
              <span className="text-muted-foreground/75">
                {n > 1
                  ? gt("peak +{tokens}", {
                      tokens: formatContextWindowTokens(breakdown.peakAddedTokens),
                    })
                  : ""}
              </span>
              <span className="text-muted-foreground">
                #{last.index} · {formatContextWindowTokens(last.totalTokens)}
              </span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function LedgerSection({
  title,
  total,
  prefix,
  rows,
  includeUnattributed,
  breakdown,
  barW,
  focus,
  selectedCat,
  hoveredCat,
  expandedAll,
  labelFor,
  onEnter,
  onLeave,
  onToggle,
  onShowAll,
  onOpenRaw,
}: {
  readonly title: string;
  readonly total: number;
  readonly prefix: string;
  readonly rows: ReadonlyArray<ContextBucketRow>;
  readonly includeUnattributed: boolean;
  readonly breakdown: ContextUsageBreakdown;
  readonly barW: number;
  readonly focus: FocusKey;
  readonly selectedCat: FocusKey;
  readonly hoveredCat: FocusKey;
  readonly expandedAll: ReadonlySet<ContextBucketId>;
  readonly labelFor: (id: ContextBucketId | typeof SMALL_TREEMAP_KEY) => string;
  readonly onEnter: (cat: Exclude<FocusKey, null>) => void;
  readonly onLeave: (cat: Exclude<FocusKey, null>) => void;
  readonly onToggle: (cat: Exclude<FocusKey, null>) => void;
  readonly onShowAll: (id: ContextBucketId) => void;
  readonly onOpenRaw: () => void;
}) {
  const gt = useGT();
  const denom = Math.max(1, breakdown.totalTokens);

  return (
    <section className="flex flex-col gap-1">
      <div className="flex h-5 items-center justify-between gap-2">
        <h3 className="text-xs text-muted-foreground">{title}</h3>
        <span className="text-2xs text-muted-foreground/75 tabular-nums">
          {prefix}
          {formatContextWindowTokens(total)}
        </span>
      </div>

      <div className="divide-y divide-border/50 overflow-hidden rounded-md border border-border/70 bg-background">
        {rows.map((row) => {
          const Icon = BUCKET_ICON[row.id];
          const meta = CONTEXT_BUCKET_META[row.id];
          const isSel = selectedCat === row.id;
          const isSelGroup = selectedCat === SMALL_TREEMAP_KEY && breakdown.smallSet.has(row.id);
          const isFocus = focusMatchesBucket(focus, row.id, breakdown.smallSet);
          const isDim = focus !== null && !isFocus;
          const dimAlpha = isDim ? (hoveredCat ? 0.68 : 0.52) : 1;
          const canOpen = row.items.length > 0;
          const fillPx = Math.round(Math.max(0, Math.min(1, row.tokens / denom)) * barW);
          const showAll = expandedAll.has(row.id);
          const visibleItems = showAll ? row.items : row.items.slice(0, 8);
          const extraCount = Math.max(0, row.items.length - visibleItems.length);

          return (
            <div key={row.id}>
              <div
                role={canOpen ? "button" : undefined}
                tabIndex={canOpen ? 0 : undefined}
                onMouseEnter={() => onEnter(row.id)}
                onMouseLeave={() => onLeave(row.id)}
                onClick={canOpen ? () => onToggle(row.id) : undefined}
                onKeyDown={
                  canOpen
                    ? (event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onToggle(row.id);
                        }
                      }
                    : undefined
                }
                className={cn(
                  "flex h-7 w-full items-center gap-2 px-3 text-xs transition-colors",
                  canOpen && "cursor-pointer hover:bg-accent/50",
                  (isSel || isSelGroup) && "bg-muted/50",
                  isFocus && !(isSel || isSelGroup) && "bg-accent/40",
                )}
              >
                <span
                  className="inline-flex shrink-0 transition-opacity duration-150"
                  style={{
                    color: isFocus ? "var(--foreground)" : meta.iconColor,
                    opacity: dimAlpha,
                  }}
                >
                  <Icon className="size-3.5 shrink-0" />
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-foreground transition-opacity duration-150",
                    (isSel || isSelGroup) && "font-medium",
                  )}
                  style={{ opacity: dimAlpha }}
                >
                  {labelFor(row.id)}
                </span>
                <div
                  className="h-0.75 shrink-0 overflow-hidden rounded-full bg-muted"
                  style={{ width: `${barW}px` }}
                >
                  {fillPx > 0 ? (
                    <div
                      className="h-full rounded-full transition-[width,opacity] duration-150"
                      style={{
                        width: `${Math.min(barW, Math.max(2, fillPx))}px`,
                        backgroundColor: isFocus ? "var(--foreground)" : meta.dotColor,
                        opacity: dimAlpha,
                      }}
                    />
                  ) : null}
                </div>
                <span
                  className="w-10.5 shrink-0 text-right font-medium text-foreground tabular-nums transition-opacity duration-150"
                  style={{ opacity: dimAlpha }}
                >
                  {formatContextWindowTokens(row.tokens)}
                </span>
                <span
                  className="w-9 shrink-0 text-right text-2xs text-muted-foreground tabular-nums transition-opacity duration-150"
                  style={{ opacity: dimAlpha }}
                >
                  {formatContextPercent(row.percentOfUsed)}
                </span>
              </div>

              {isSel && canOpen ? (
                <div className="bg-muted/35 py-1">
                  {visibleItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={onOpenRaw}
                      className="group flex h-6.25 w-full items-center gap-2 pr-3 pl-8 text-left text-xs transition-colors hover:bg-accent/50"
                    >
                      <span className="min-w-0 flex-1 truncate text-foreground/90">
                        {item.label}
                      </span>
                      <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                      <span className="w-10.5 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
                        {formatContextWindowTokens(item.tokens)}
                      </span>
                    </button>
                  ))}
                  {extraCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => onShowAll(row.id)}
                      className="flex h-6 w-full items-center pr-3 pl-8 text-2xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                    >
                      {gt("Show {count} more", { count: extraCount })}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}

        {includeUnattributed ? (
          <div>
            <button
              type="button"
              onMouseEnter={() => onEnter("unattributed")}
              onMouseLeave={() => onLeave("unattributed")}
              onClick={() => onToggle("unattributed")}
              className={cn(
                "flex h-7.5 w-full items-center gap-2 px-3 text-left text-xs transition-colors hover:bg-accent/50",
                selectedCat === "unattributed" && "bg-muted/50",
              )}
            >
              <MoreHorizontalIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {labelFor("unattributed")}
              </span>
              <div
                className="h-0.75 shrink-0 overflow-hidden rounded-full bg-muted"
                style={{ width: `${barW}px` }}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.min(barW, Math.max(2, Math.round((breakdown.unattributedTokens / denom) * barW)))}px`,
                    backgroundImage: HATCH_BG,
                  }}
                />
              </div>
              <span className="w-10.5 shrink-0 text-right text-muted-foreground tabular-nums">
                {formatContextWindowTokens(breakdown.unattributedTokens)}
              </span>
              <span className="w-9 shrink-0 text-right text-2xs text-muted-foreground/80 tabular-nums">
                {formatContextPercent((breakdown.unattributedTokens / denom) * 100)}
              </span>
            </button>
            {selectedCat === "unattributed" ? (
              <div className="bg-muted/35 py-2 pr-3 pl-8 text-2xs text-muted-foreground">
                {gt(
                  "Provider-reported tokens not attributed to visible chat items (for example tool schemas, hidden system prompts, or tokenizer overhead).",
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
