import type { ThreadStructureTurnItem } from "@von/client-runtime/state/models";
import type { ContextWindowSnapshot } from "@von/client-runtime/state/context-window";
import type { OrchestrationV2ProviderTurn } from "@von/contracts";

export type ContextBucketId =
  | "shell"
  | "checkpoint"
  | "thinking"
  | "files"
  | "messages"
  | "web_search"
  | "plans"
  | "tool_catalog"
  | "skills"
  | "system"
  | "memory"
  | "mcp_instructions"
  | "unattributed";

export type ContextBucketGroup = "session" | "setup";

export const SMALL_TREEMAP_KEY = "__small";

export interface ContextBucketItem {
  readonly id: string;
  readonly label: string;
  readonly tokens: number;
  readonly chars: number;
}

export interface ContextBucketMeta {
  readonly id: ContextBucketId;
  readonly group: ContextBucketGroup;
  /** CSS color expression derived solely from Von's semantic theme variables. */
  readonly dotColor: string;
  readonly fillColor: string;
  readonly iconColor: string;
}

// Restrained OpenCode v2 tinting using Von's semantic CSS tokens (no hardcoded palette hexes).
function makeBucketTone(
  id: ContextBucketId,
  group: ContextBucketGroup,
  seed: string,
  washPct: number,
  liftPct = 18,
): ContextBucketMeta {
  const dotColor = `color-mix(in oklab, ${seed} ${100 - liftPct}%, var(--foreground))`;
  const fillColor = `color-mix(in oklab, var(--muted) ${100 - washPct}%, ${dotColor})`;
  const iconColor = `color-mix(in oklab, ${dotColor} 78%, var(--foreground))`;
  return { id, group, dotColor, fillColor, iconColor };
}

export const CONTEXT_BUCKET_META: Record<ContextBucketId, ContextBucketMeta> = {
  shell: makeBucketTone("shell", "session", "var(--success)", 14, 12),
  checkpoint: makeBucketTone(
    "checkpoint",
    "session",
    "color-mix(in oklab, var(--muted-foreground) 72%, var(--info))",
    11,
    20,
  ),
  thinking: makeBucketTone("thinking", "session", "var(--warning)", 12, 22),
  files: makeBucketTone("files", "session", "var(--info)", 14, 14),
  messages: makeBucketTone("messages", "session", "var(--muted-foreground)", 9, 32),
  web_search: makeBucketTone("web_search", "session", "var(--primary)", 13, 18),
  plans: makeBucketTone(
    "plans",
    "session",
    "color-mix(in oklab, var(--primary) 62%, var(--info))",
    13,
    22,
  ),
  tool_catalog: makeBucketTone(
    "tool_catalog",
    "setup",
    "color-mix(in oklab, var(--primary) 78%, var(--muted-foreground))",
    14,
    24,
  ),
  skills: makeBucketTone(
    "skills",
    "setup",
    "color-mix(in oklab, var(--destructive) 65%, var(--primary))",
    14,
    28,
  ),
  system: makeBucketTone("system", "setup", "var(--muted-foreground)", 8, 10),
  memory: makeBucketTone(
    "memory",
    "setup",
    "color-mix(in oklab, var(--info) 55%, var(--destructive))",
    13,
    26,
  ),
  mcp_instructions: makeBucketTone(
    "mcp_instructions",
    "setup",
    "color-mix(in oklab, var(--info) 60%, var(--success))",
    13,
    24,
  ),
  unattributed: {
    id: "unattributed",
    group: "setup",
    dotColor: "var(--muted-foreground)",
    fillColor: "color-mix(in oklab, var(--background) 85%, var(--muted))",
    iconColor: "var(--muted-foreground)",
  },
};

export interface ContextBucketRow {
  readonly id: ContextBucketId;
  readonly group: ContextBucketGroup;
  readonly tokens: number;
  readonly estimatedTokens: number;
  readonly count: number;
  readonly percentOfUsed: number;
  readonly percentOfMax: number | null;
  readonly items: ReadonlyArray<ContextBucketItem>;
}

export interface ContextHistoryPoint {
  readonly index: number;
  readonly totalTokens: number;
  readonly addedTokens: number;
  readonly cachedTokens: number;
  readonly dominantBucket: ContextBucketId;
  readonly buckets: ReadonlyArray<ContextBucketId>;
  readonly afterCompaction: boolean;
}

export interface ContextUsageBreakdown {
  readonly totalTokens: number;
  readonly estimatedTotalTokens: number;
  readonly isEstimated: boolean;
  readonly maxTokens: number | null;
  readonly usedPercent: number | null;
  readonly cacheHitPercent: number | null;
  readonly lastCachePercent: number | null;
  readonly cacheStepCount: number;
  readonly cacheMissCount: number;
  readonly autoCompactThreshold: number | null;
  readonly sessionTotalTokens: number;
  readonly setupTotalTokens: number;
  readonly unattributedTokens: number;
  readonly hasUnattributedRow: boolean;
  readonly hasUnattributedTile: boolean;
  readonly sessionRows: ReadonlyArray<ContextBucketRow>;
  readonly setupRows: ReadonlyArray<ContextBucketRow>;
  readonly railSegments: ReadonlyArray<{
    readonly cat: ContextBucketId;
    readonly value: number;
    readonly percentOfUsed: number;
  }>;
  readonly railRemainingFree: number;
  readonly smallSet: ReadonlySet<ContextBucketId>;
  readonly history: ReadonlyArray<ContextHistoryPoint>;
  readonly peakAddedTokens: number;
  readonly reportedSnapshot: ContextWindowSnapshot | null;
}

export interface TreemapItem {
  readonly id: string;
  readonly cat: ContextBucketId | typeof SMALL_TREEMAP_KEY;
  readonly value: number;
  readonly share: number;
  readonly kind: "cat" | "small" | "other";
}

export interface TreemapLeaf {
  readonly kind: "leaf";
  readonly weight: number;
  readonly item: TreemapItem;
  readonly rx: number;
  readonly ry: number;
  readonly rw: number;
  readonly rh: number;
}

export interface TreemapSplit {
  readonly kind: "split";
  readonly dir: "row" | "col";
  readonly weight: number;
  readonly children: ReadonlyArray<TreemapNode>;
}

export type TreemapNode = TreemapLeaf | TreemapSplit;

export interface ContextUsageBreakdownInput {
  readonly visibleTurnItems: ReadonlyArray<{ readonly item: ThreadStructureTurnItem }>;
  readonly providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "id" | "runId" | "ordinal" | "tokenUsage">
  >;
  readonly snapshot: ContextWindowSnapshot | null;
  readonly hasProject: boolean;
  readonly hasTools: boolean;
  readonly hasMcp?: boolean;
  readonly skillCount?: number;
  readonly memoryFactCount?: number;
}

// OpenCode `tab_charts.js` canonical aspect ratio so panel resizes never reshuffle tiles.
export const TREEMAP_CANON_W = 480;
export const TREEMAP_CANON_H = 96;

const SESSION_ORDER: readonly ContextBucketId[] = [
  "checkpoint",
  "shell",
  "files",
  "messages",
  "thinking",
  "web_search",
  "plans",
];

const SETUP_ORDER: readonly ContextBucketId[] = [
  "skills",
  "tool_catalog",
  "mcp_instructions",
  "memory",
  "system",
];

function approxTokens(chars: number, cpt = 4): number {
  if (chars <= 0) return 0;
  return Math.max(1, Math.round(chars / cpt));
}

function snipLabel(raw: string | null | undefined, fallback: string, max = 52): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

function classifyTurnItem(item: ThreadStructureTurnItem): {
  readonly bucket: ContextBucketId | null;
  readonly tokens: number;
  readonly chars: number;
  readonly label: string;
} {
  switch (item.type) {
    case "command_execution": {
      const chars = (item.input?.length ?? 0) + (item.output?.length ?? 0);
      return {
        bucket: "shell",
        chars,
        tokens: approxTokens(chars, 3.5),
        label: snipLabel(item.input, "shell"),
      };
    }
    case "reasoning": {
      const chars = item.text?.length ?? 0;
      return {
        bucket: "thinking",
        chars,
        tokens: approxTokens(chars, 4),
        label: snipLabel(item.text, "thinking"),
      };
    }
    case "file_change": {
      const detailChars = (item.changes ?? []).reduce(
        (sum, change) =>
          sum +
          (change.diffStr?.length ?? 0) +
          (change.oldStr?.length ?? 0) +
          (change.newStr?.length ?? 0),
        0,
      );
      const chars =
        (item.fileName?.length ?? 0) +
        (item.diffStr?.length ?? 0) +
        (item.oldStr?.length ?? 0) +
        (item.newStr?.length ?? 0) +
        detailChars;
      return {
        bucket: "files",
        chars,
        tokens: approxTokens(chars, 3.5),
        label: snipLabel(item.fileName, "file"),
      };
    }
    case "file_search": {
      const resultChars = (item.results ?? []).reduce(
        (sum, entry) => sum + JSON.stringify(entry).length,
        0,
      );
      const chars = (item.pattern?.length ?? 0) + resultChars;
      return {
        bucket: "files",
        chars,
        tokens: approxTokens(chars, 3.5),
        label: snipLabel(item.pattern, "file search"),
      };
    }
    case "web_search": {
      const queryChars = (item.patterns ?? []).reduce((sum, p) => sum + p.length, 0);
      const resultChars = (item.results ?? []).reduce(
        (sum, entry) => sum + JSON.stringify(entry).length,
        0,
      );
      const chars = queryChars + resultChars;
      return {
        bucket: "web_search",
        chars,
        tokens: approxTokens(chars, 4),
        label: snipLabel(item.patterns?.[0], "web search"),
      };
    }
    case "user_message": {
      const attachmentTokens = item.attachments.reduce(
        (sum, att) => sum + (att.type === "image" ? 1_000 : 250),
        0,
      );
      const chars = item.text?.length ?? 0;
      return {
        bucket: "messages",
        chars,
        tokens: approxTokens(chars, 4) + attachmentTokens,
        label: snipLabel(item.text, "user message"),
      };
    }
    case "assistant_message": {
      const chars = item.text?.length ?? 0;
      return {
        bucket: "messages",
        chars,
        tokens: approxTokens(chars, 4),
        label: snipLabel(item.text, "assistant reply"),
      };
    }
    case "proposed_plan": {
      const chars = item.markdown?.length ?? 0;
      return {
        bucket: "plans",
        chars,
        tokens: approxTokens(chars, 4),
        label: snipLabel(item.markdown, "plan"),
      };
    }
    case "todo_list": {
      const chars = (item.explanation?.length ?? 0) + JSON.stringify(item.steps).length;
      return {
        bucket: "plans",
        chars,
        tokens: approxTokens(chars, 4),
        label: snipLabel(item.explanation, `tasks (${item.steps.length})`),
      };
    }
    case "checkpoint": {
      const chars = item.files.reduce((sum, file) => sum + file.path.length + 24, 0);
      return {
        bucket: "checkpoint",
        chars,
        tokens: Math.max(0, approxTokens(chars, 4)),
        label: snipLabel(item.files[0]?.path, "checkpoint"),
      };
    }
    case "compaction": {
      const chars = item.summary?.length ?? 0;
      return {
        bucket: "checkpoint",
        chars,
        tokens: Math.max(item.afterTokenCount ?? 0, approxTokens(chars, 4)),
        label: snipLabel(item.summary, "compaction"),
      };
    }
    case "handoff": {
      const chars = item.summary?.length ?? 0;
      return {
        bucket: "checkpoint",
        chars,
        tokens: approxTokens(chars, 4),
        label: snipLabel(item.summary, "handoff"),
      };
    }
    default:
      return { bucket: null, chars: 0, tokens: 0, label: "" };
  }
}

export function formatContextPercent(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return "0%";
  if (percent < 0.1) return "<0.1%";
  if (percent < 10) return `${percent.toFixed(1).replace(/\.0$/, "")}%`;
  return `${Math.round(percent)}%`;
}

export function computeContextUsageBreakdown(
  input: ContextUsageBreakdownInput,
): ContextUsageBreakdown {
  const bucketRaw: Partial<Record<ContextBucketId, number>> = {};
  const bucketItems = new Map<ContextBucketId, ContextBucketItem[]>();
  const perRunBuckets = new Map<string, Partial<Record<ContextBucketId, number>>>();
  const compactionRuns = new Set<string>();
  const runOrder: string[] = [];

  for (let i = 0; i < input.visibleTurnItems.length; i += 1) {
    const item = input.visibleTurnItems[i]!.item;
    const runKey = item.runId ?? item.providerTurnId ?? "initial";
    if (item.type === "compaction") compactionRuns.add(runKey);
    const classified = classifyTurnItem(item);
    if (classified.bucket === null || classified.tokens <= 0) continue;

    bucketRaw[classified.bucket] = (bucketRaw[classified.bucket] ?? 0) + classified.tokens;
    const list = bucketItems.get(classified.bucket) ?? [];
    list.push({
      id: `${classified.bucket}-${i}`,
      label: classified.label,
      tokens: classified.tokens,
      chars: classified.chars,
    });
    bucketItems.set(classified.bucket, list);

    let runMap = perRunBuckets.get(runKey);
    if (!runMap) {
      runMap = {};
      perRunBuckets.set(runKey, runMap);
      runOrder.push(runKey);
    }
    runMap[classified.bucket] = (runMap[classified.bucket] ?? 0) + classified.tokens;
  }

  const setupRaw: Partial<Record<ContextBucketId, number>> = {
    tool_catalog: input.hasTools ? 1_200 : 0,
    skills: input.skillCount && input.skillCount > 0 ? input.skillCount * 180 : 0,
    system: input.hasProject ? 580 : 320,
    memory:
      input.memoryFactCount && input.memoryFactCount > 0
        ? Math.min(800, input.memoryFactCount * 35)
        : 0,
    mcp_instructions: input.hasMcp ? 60 : 0,
  };
  for (const [id, tokens] of Object.entries(setupRaw)) {
    if (tokens && tokens > 0) {
      bucketRaw[id as ContextBucketId] = tokens;
    }
  }

  const estimatedTotalTokens = Object.values(bucketRaw).reduce((sum, v) => sum + (v ?? 0), 0);
  const reportedUsed =
    input.snapshot && Number.isFinite(input.snapshot.usedTokens) && input.snapshot.usedTokens > 0
      ? Math.round(input.snapshot.usedTokens)
      : null;

  const isEstimated = reportedUsed === null && estimatedTotalTokens > 0;
  const totalTokens = reportedUsed !== null ? reportedUsed : estimatedTotalTokens;
  const maxTokens =
    input.snapshot?.maxTokens != null && input.snapshot.maxTokens > 0
      ? Math.round(input.snapshot.maxTokens)
      : null;
  const denom = Math.max(1, totalTokens);

  const scale =
    reportedUsed !== null && estimatedTotalTokens > reportedUsed && estimatedTotalTokens > 0
      ? reportedUsed / estimatedTotalTokens
      : 1;

  const scaledTokens = (id: ContextBucketId): number => {
    const raw = bucketRaw[id] ?? 0;
    return raw > 0 ? Math.max(1, Math.round(raw * scale)) : 0;
  };

  const toRow = (id: ContextBucketId): ContextBucketRow => {
    const tokens = scaledTokens(id);
    const items = [...(bucketItems.get(id) ?? [])]
      .sort((a, b) => b.tokens - a.tokens)
      .map((item) => ({
        ...item,
        tokens: scale < 1 ? Math.max(1, Math.round(item.tokens * scale)) : item.tokens,
      }));
    return {
      id,
      group: CONTEXT_BUCKET_META[id].group,
      tokens,
      estimatedTokens: bucketRaw[id] ?? 0,
      count: items.length,
      percentOfUsed: totalTokens > 0 ? (tokens / denom) * 100 : 0,
      percentOfMax: maxTokens !== null && maxTokens > 0 ? (tokens / maxTokens) * 100 : null,
      items,
    };
  };

  const sessionRows = SESSION_ORDER.map(toRow)
    .filter((row) => row.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);

  const setupRows = SETUP_ORDER.map(toRow).filter((row) => row.tokens > 0 || row.id === "system");

  const attributedSum =
    sessionRows.reduce((sum, row) => sum + row.tokens, 0) +
    setupRows.reduce((sum, row) => sum + row.tokens, 0);

  const unattributedTokens =
    reportedUsed !== null && reportedUsed > attributedSum ? reportedUsed - attributedSum : 0;

  const hasUnattributedRow = unattributedTokens >= Math.max(400, denom * 0.015);
  const hasUnattributedTile = unattributedTokens > 0 && unattributedTokens / denom >= 0.015;

  const allMeasuredRows = [...sessionRows, ...setupRows].filter((row) => row.tokens > 0);
  const smallSet = new Set<ContextBucketId>();
  for (const row of allMeasuredRows) {
    if (row.tokens / denom < 0.018) smallSet.add(row.id);
  }

  const railDenom = Math.max(
    1,
    maxTokens !== null ? Math.max(maxTokens, totalTokens) : totalTokens,
  );
  const railSegments: Array<{
    readonly cat: ContextBucketId;
    readonly value: number;
    readonly percentOfUsed: number;
  }> = [];
  let shownRail = 0;
  for (const row of [...allMeasuredRows].sort((a, b) => b.tokens - a.tokens)) {
    if (row.tokens / railDenom >= 0.0025) {
      railSegments.push({ cat: row.id, value: row.tokens, percentOfUsed: row.percentOfUsed });
      shownRail += row.tokens;
    }
  }
  if (unattributedTokens > 0 && unattributedTokens / railDenom >= 0.0025) {
    railSegments.push({
      cat: "unattributed",
      value: unattributedTokens,
      percentOfUsed: (unattributedTokens / denom) * 100,
    });
    shownRail += unattributedTokens;
  }
  const railRemainingFree = Math.max(0, railDenom - shownRail);

  const sessionTotalTokens = sessionRows.reduce((sum, row) => sum + row.tokens, 0);
  const setupTotalTokens = setupRows.reduce((sum, row) => sum + row.tokens, 0) + unattributedTokens;

  const usedPercent =
    maxTokens !== null && maxTokens > 0
      ? Math.min(100, Math.max(0, Math.round((totalTokens / maxTokens) * 100)))
      : null;

  const inputTokens = input.snapshot?.inputTokens ?? null;
  const cachedTokens = input.snapshot?.cachedInputTokens ?? null;
  const cacheHitPercent =
    inputTokens !== null && inputTokens > 0 && cachedTokens !== null && cachedTokens >= 0
      ? Math.min(100, Math.max(0, (cachedTokens / inputTokens) * 100))
      : null;

  const { history, cacheStepCount, cacheMissCount, lastCachePercent } = buildHistoryPoints(
    input.providerTurns,
    runOrder,
    perRunBuckets,
    compactionRuns,
    setupRows.reduce((sum, row) => sum + row.estimatedTokens, 0),
  );
  const peakAddedTokens = history.reduce(
    (peak, point, idx) => (idx === 0 ? peak : Math.max(peak, point.addedTokens)),
    0,
  );

  return {
    totalTokens,
    estimatedTotalTokens,
    isEstimated,
    maxTokens,
    usedPercent,
    cacheHitPercent,
    lastCachePercent: lastCachePercent ?? cacheHitPercent,
    cacheStepCount,
    cacheMissCount,
    autoCompactThreshold: input.snapshot?.autoCompactThreshold ?? null,
    sessionTotalTokens,
    setupTotalTokens,
    unattributedTokens,
    hasUnattributedRow,
    hasUnattributedTile,
    sessionRows,
    setupRows,
    railSegments,
    railRemainingFree,
    smallSet,
    history,
    peakAddedTokens,
    reportedSnapshot: input.snapshot,
  };
}

function dominantBucketOf(
  bucketMap: Partial<Record<ContextBucketId, number>> | undefined,
): ContextBucketId {
  if (!bucketMap) return "messages";
  let bestId: ContextBucketId = "messages";
  let bestTokens = -1;
  for (const [id, tokens] of Object.entries(bucketMap)) {
    if ((tokens ?? 0) > bestTokens) {
      bestTokens = tokens ?? 0;
      bestId = id as ContextBucketId;
    }
  }
  return bestId;
}

function buildHistoryPoints(
  providerTurns: ContextUsageBreakdownInput["providerTurns"],
  runOrder: ReadonlyArray<string>,
  perRunBuckets: ReadonlyMap<string, Partial<Record<ContextBucketId, number>>>,
  compactionRuns: ReadonlySet<string>,
  setupEstimateSum: number,
) {
  const reportedTurns = [...providerTurns]
    .filter((turn) => turn.tokenUsage !== undefined)
    .sort((a, b) => a.ordinal - b.ordinal);

  if (reportedTurns.length > 0) {
    let previousTotal = 0;
    let cacheMissCount = 0;
    let lastCachePercent: number | null = null;
    const history: ContextHistoryPoint[] = reportedTurns.map((turn, idx) => {
      const usage = turn.tokenUsage!;
      const total = Math.max(0, Math.round(usage.usedTokens));
      const added = idx === 0 ? total : Math.max(0, total - previousTotal);
      previousTotal = total;
      const runMap = turn.runId
        ? perRunBuckets.get(turn.runId)
        : perRunBuckets.get(runOrder[idx] ?? "");
      const cached = Math.max(0, Math.round(usage.cachedInputTokens ?? 0));
      const inputTok = Math.max(0, Math.round(usage.inputTokens ?? total));
      const ratio = inputTok > 0 ? Math.min(1, cached / inputTok) : 0;
      if (idx > 0 && inputTok > 0 && ratio < 0.5) cacheMissCount += 1;
      lastCachePercent = inputTok > 0 ? ratio * 100 : lastCachePercent;
      return {
        index: idx + 1,
        totalTokens: total,
        addedTokens: added,
        cachedTokens: cached,
        dominantBucket: idx === 0 ? "system" : dominantBucketOf(runMap),
        buckets: Object.keys(runMap ?? {}) as ContextBucketId[],
        afterCompaction: turn.runId ? compactionRuns.has(turn.runId) : false,
      };
    });
    return {
      history,
      cacheStepCount: reportedTurns.length,
      cacheMissCount,
      lastCachePercent,
    };
  }

  let runningTotal = setupEstimateSum;
  const history: ContextHistoryPoint[] = runOrder.map((runKey, idx) => {
    const runMap = perRunBuckets.get(runKey);
    const added = Object.values(runMap ?? {}).reduce((sum, v) => sum + (v ?? 0), 0);
    runningTotal += added;
    return {
      index: idx + 1,
      totalTokens: runningTotal,
      addedTokens: idx === 0 ? runningTotal : added,
      cachedTokens: 0,
      dominantBucket: idx === 0 ? "system" : dominantBucketOf(runMap),
      buckets: Object.keys(runMap ?? {}) as ContextBucketId[],
      afterCompaction: compactionRuns.has(runKey),
    };
  });
  return {
    history,
    cacheStepCount: 0,
    cacheMissCount: 0,
    lastCachePercent: null,
  };
}

export function focusMatchesBucket(
  focus: ContextBucketId | typeof SMALL_TREEMAP_KEY | null,
  bucketId: ContextBucketId,
  smallSet: ReadonlySet<ContextBucketId>,
): boolean {
  if (!focus) return false;
  return focus === SMALL_TREEMAP_KEY ? smallSet.has(bucketId) : focus === bucketId;
}

/**
 * Exact Bruls-Huizing-van Wijk squarified treemap ported from OpenCode `tab_charts.js`.
 * Returns a canonical flex split tree with normalized coordinates in [0, 1].
 */
export function buildContextTreemapTree(
  breakdown: ContextUsageBreakdown,
  w0 = TREEMAP_CANON_W,
  h0 = TREEMAP_CANON_H,
): TreemapNode | null {
  const denom = Math.max(1, breakdown.totalTokens);
  const allRows = [...breakdown.sessionRows, ...breakdown.setupRows].filter((r) => r.tokens > 0);
  const knownItems: TreemapItem[] = [];
  let knownSum = 0;
  let smallSum = 0;

  for (const row of allRows) {
    if (row.tokens / denom < 0.018) {
      smallSum += row.tokens;
      continue;
    }
    knownSum += row.tokens;
    knownItems.push({
      id: `c-${row.id}`,
      cat: row.id,
      value: row.tokens,
      share: row.percentOfUsed,
      kind: "cat",
    });
  }
  if (smallSum > 0 && smallSum / denom >= 0.008) {
    knownSum += smallSum;
    knownItems.push({
      id: "c-small",
      cat: SMALL_TREEMAP_KEY,
      value: smallSum,
      share: (smallSum / denom) * 100,
      kind: "small",
    });
  }

  const unattrTok = breakdown.hasUnattributedTile ? breakdown.unattributedTokens : 0;
  const grandSum = Math.max(1, knownSum + unattrTok);
  const unattrFrac = unattrTok > 0 ? unattrTok / grandSum : 0;
  const includeUnattr = w0 * unattrFrac > 2;
  const knownW = includeUnattr ? Math.max(0, w0 * (1 - unattrFrac)) : w0;
  const knownFrac = knownW / w0;

  let root = layoutSquarifiedTreemap(knownItems, knownW, h0);
  if (includeUnattr) {
    if (root) scaleTreeX(root, knownFrac);
    const unattrLeaf: TreemapLeaf = {
      kind: "leaf",
      weight: root ? unattrFrac : 1,
      item: {
        id: "c-other",
        cat: "unattributed",
        value: unattrTok,
        share: (unattrTok / denom) * 100,
        kind: "other",
      },
      rx: root ? knownFrac : 0,
      ry: 0,
      rw: root ? unattrFrac : 1,
      rh: 1,
    };
    if (!root) {
      root = unattrLeaf;
    } else if (root.kind === "split" && root.dir === "row") {
      root = {
        kind: "split",
        dir: "row",
        weight: 1,
        children: [
          ...root.children.map((ch) => ({ ...ch, weight: ch.weight * knownFrac })),
          unattrLeaf,
        ],
      };
    } else {
      root = {
        kind: "split",
        dir: "row",
        weight: 1,
        children: [{ ...root, weight: knownFrac }, unattrLeaf],
      };
    }
  }

  return root;
}

function scaleTreeX(node: TreemapNode, scale: number): void {
  if (node.kind === "leaf") {
    (node as { rx: number; rw: number }).rx *= scale;
    (node as { rx: number; rw: number }).rw *= scale;
    return;
  }
  for (const child of node.children) scaleTreeX(child, scale);
}

function layoutSquarifiedTreemap(
  items: ReadonlyArray<TreemapItem>,
  w0: number,
  h0: number,
): TreemapNode | null {
  const list = items.filter((it) => it.value > 0).sort((a, b) => b.value - a.value);
  const total = list.reduce((acc, it) => acc + it.value, 0);
  if (list.length === 0 || total <= 0 || w0 <= 0 || h0 <= 0) return null;

  const worstAspect = (
    row: ReadonlyArray<TreemapItem>,
    rowSum: number,
    side: number,
    remSum: number,
    remArea: number,
  ) => {
    if (rowSum <= 0 || side <= 0 || remSum <= 0 || remArea <= 0) return Infinity;
    const thickness = ((rowSum / remSum) * remArea) / side;
    if (thickness <= 0) return Infinity;
    let worst = 0;
    for (const it of row) {
      const len = ((it.value / remSum) * remArea) / thickness;
      const r = len > thickness ? len / thickness : thickness / Math.max(0.0001, len);
      if (r > worst) worst = r;
    }
    return worst;
  };

  const strips: Array<{ dir: "row" | "col"; rowSum: number; node: TreemapNode }> = [];
  let x = 0;
  let y = 0;
  let w = w0;
  let h = h0;
  let remSum = total;
  let idx = 0;

  while (idx < list.length) {
    const horiz = w >= h;
    const side = horiz ? h : w;
    const remArea = w * h;
    const row: TreemapItem[] = [list[idx]!];
    let rowSum = list[idx]!.value;
    idx += 1;
    while (idx < list.length) {
      const cand = list[idx]!;
      const curW = worstAspect(row, rowSum, side, remSum, remArea);
      row.push(cand);
      if (worstAspect(row, rowSum + cand.value, side, remSum, remArea) <= curW) {
        rowSum += cand.value;
        idx += 1;
      } else {
        row.pop();
        break;
      }
    }
    if (remSum < rowSum) remSum = rowSum;
    const frac = remSum > 0 ? Math.max(0, Math.min(1, rowSum / remSum)) : 0;
    const leaves: TreemapLeaf[] = [];
    if (horiz) {
      const stripW = w * frac;
      let cy = y;
      for (const it of row) {
        const lw = it.value / rowSum;
        const ih = h * lw;
        leaves.push({
          kind: "leaf",
          weight: lw,
          item: it,
          rx: x / w0,
          ry: cy / h0,
          rw: stripW / w0,
          rh: ih / h0,
        });
        cy += ih;
      }
      x += stripW;
      w = Math.max(0, w - stripW);
    } else {
      const stripH = h * frac;
      let cx = x;
      for (const it of row) {
        const lw = it.value / rowSum;
        const iw = w * lw;
        leaves.push({
          kind: "leaf",
          weight: lw,
          item: it,
          rx: cx / w0,
          ry: y / h0,
          rw: iw / w0,
          rh: stripH / h0,
        });
        cx += iw;
      }
      y += stripH;
      h = Math.max(0, h - stripH);
    }
    const stripNode: TreemapNode =
      leaves.length === 1
        ? leaves[0]!
        : { kind: "split", dir: horiz ? "col" : "row", weight: 1, children: leaves };
    strips.push({ dir: horiz ? "row" : "col", rowSum, node: stripNode });
    remSum -= rowSum;
  }

  const suffix = new Array<number>(strips.length);
  let acc = 0;
  for (let i = strips.length - 1; i >= 0; i -= 1) {
    acc += strips[i]!.rowSum;
    suffix[i] = acc;
  }

  const buildSplit = (start: number, parentWeight: number): TreemapNode => {
    const dir = strips[start]!.dir;
    let end = start + 1;
    while (end < strips.length && strips[end]!.dir === dir) end += 1;
    const groupTotal = suffix[start]!;
    const children: TreemapNode[] = [];
    for (let i = start; i < end; i += 1) {
      const strip = strips[i]!;
      children.push({ ...strip.node, weight: strip.rowSum / groupTotal });
    }
    if (end < strips.length) {
      children.push(buildSplit(end, suffix[end]! / groupTotal));
    }
    if (children.length === 1) {
      return { ...children[0]!, weight: parentWeight };
    }
    return { kind: "split", dir, weight: parentWeight, children };
  };

  return buildSplit(0, 1);
}

export function flattenTreemapLeaves(node: TreemapNode | null): ReadonlyArray<TreemapLeaf> {
  if (!node) return [];
  if (node.kind === "leaf") return [node];
  const out: TreemapLeaf[] = [];
  for (const child of node.children) {
    out.push(...flattenTreemapLeaves(child));
  }
  return out;
}
