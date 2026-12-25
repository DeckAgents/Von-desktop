import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import { WorkLogList, WorkLogRow } from "./WorkLog";
import type { WorktreeSetupSnapshot } from "@von/contracts";
import { type ToolActivityIcon } from "@von/contracts";
import {
  liveThoughtLine,
  resolveViewedImageAsset,
  workEntriesViewedImagePaths,
} from "@von/client-runtime/work-log/presentation";
import { resolveWorkGroupScrollAnchor } from "@von/client-runtime/work-log/scroll-anchor";
import { useAssetUrls } from "~/assets/assetUrls";
import { toServerClock } from "@von/client-runtime/clock";
import { observeResize } from "~/lib/observeResize";
import { observeVisibleAnimation } from "../../../lib/visibleAnimation";
import { T, useGT, useMessages } from "gt-react";
import { memo, use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { workEntryDisplayIndicatesToolFailure } from "../../../utils/session-logic";
import ChatMarkdown from "../../composer/ChatMarkdown";
import { assetMediaActionsSource } from "../markdown/ChatMarkdownMedia";
import { Minimize2Icon, XIcon } from "lucide-react";
import { Button } from "../../ui/button";
import { getVirtualizedScrollFadeClassName } from "../../ui/scroll-area";
import {
  liveWorkEntryLabel,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
  workEntryIsVisibleInGroup,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { Spinner } from "../../ui/spinner";
import { WorktreeSetupCard } from "../cards/WorktreeSetupCard";
import { cn } from "~/lib/utils";
import { type TimestampFormat } from "@von/contracts/settings";
import {
  TimelineRowCtx,
  TimelineRowActivityCtx,
  WorkGroupViewCtx,
  type WorkGroupViewedImage,
  type TimelineWorkEntry,
  type TimelineRow,
} from "./timelineRowContext";
import { ProviderStartingIcon } from "../model-picker/ProviderStartingIcon";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import {
  OcActivityLabel,
  OcDrum,
  OcFold,
  OcIconTile,
  OcNestedRail,
  OcOdometer,
  OcShimmer,
  OcTriangle,
  OC_TIMING,
  useStatusSteady,
} from "../opencode";
import {
  failedToolIconClassName,
  toolIconAcceptsTint,
  type WorkEntryIconName,
  ToolActivityIconView,
} from "./TimelineToolActivityIcon";
import {
  useThreadReadTarget,
  threadReadLabel,
  ThreadReadLabel,
  ReasoningTraceContent,
  SimpleWorkEntryRow,
} from "./TimelineWorkEntryRow";
import {
  sliceThoughtPreviewSource,
  thoughtPreviewMarkdown,
  toolGroupSummaryIconName,
  workEntryIconName,
} from "./TimelineWorkEntryRow.logic";
import { formatWorkingTimerNow } from "./TimelineWorkGroupRows.logic";

export const WorkGroupSection = memo(function WorkGroupSection({
  anchorKey,
  disclosureAnchorKey = anchorKey,
  groupedEntries,
  isExpandedToolGroup,
  live = false,
  displayLabel,
}: {
  anchorKey: string;
  disclosureAnchorKey?: string;
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"];
  isExpandedToolGroup: boolean;
  live?: boolean;
  displayLabel?: string | undefined;
}) {
  const {
    workspaceRoot,
    routeThreadKey,
    onToggleWorkEntry,
    onWorkEntryContentReady,
    pendingApprovals,
  } = use(TimelineRowCtx);
  const gt = useGT();
  const nonEmptyEntries = groupedEntries.filter((entry) => {
    const item = entry.projectedItem?.item;
    return (
      (item?.type === "approval_request" && pendingApprovals.has(item.requestId)) ||
      workEntryIsVisibleInGroup(entry, isExpandedToolGroup)
    );
  });

  if (nonEmptyEntries.length === 0) return null;
  if (isExpandedToolGroup && nonEmptyEntries.every((entry) => entry.itemType === "reasoning")) {
    return <ReasoningTraceContent entries={nonEmptyEntries} />;
  }
  if (isExpandedToolGroup) {
    return (
      <ExpandedWorkGroupEntries
        key={`${routeThreadKey}:${anchorKey}`}
        anchorKey={anchorKey}
        disclosureAnchorKey={disclosureAnchorKey}
        entries={nonEmptyEntries}
        groupedEntries={groupedEntries}
        live={live}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  return (
    <section aria-label={gt("Activity")}>
      {nonEmptyEntries.map((workEntry) => (
        <SimpleWorkEntryRow
          key={workEntry.id}
          workEntry={workEntry}
          workspaceRoot={workspaceRoot}
          displayLabel={displayLabel}
          onToggleEntry={(collapsed) =>
            onToggleWorkEntry(disclosureAnchorKey, collapsed, workEntry.id)
          }
          onContentReady={() => onWorkEntryContentReady?.(disclosureAnchorKey, workEntry.id)}
        />
      ))}
    </section>
  );
});

function WorkingTimer({ createdAt }: { createdAt: string }) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const [label, setLabel] = useState(() =>
    formatWorkingTimerNow(createdAt, activeThreadEnvironmentId),
  );

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- advances the rolling elapsed timer on exact 1s boundaries so OcOdometer animates each tick
  useEffect(() => {
    const startedAtMs = Date.parse(createdAt);
    const update = () => {
      setLabel(formatWorkingTimerNow(createdAt, activeThreadEnvironmentId));
    };
    update();
    if (!Number.isFinite(startedAtMs)) return;

    let timer: number | null = null;
    const schedule = () => {
      const elapsedMs = Math.max(
        0,
        toServerClock(activeThreadEnvironmentId, Date.now()) - startedAtMs,
      );
      const delayMs = Math.max(100, 1000 - (elapsedMs % 1000));
      timer = window.setTimeout(() => {
        update();
        schedule();
      }, delayMs);
    };
    schedule();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [createdAt, activeThreadEnvironmentId]);

  return (
    <OcOdometer
      slotKey={`working-timer:${createdAt}`}
      value={label}
      animate
      className="oc-time-text"
    />
  );
}

const compactWorkEntryHeight = 24;

// The thumbnail strip below the group is its own virtualized row, so the gallery an expanded
// entry opens is built from the same entries rather than from the strip's mounted images.
function useWorkGroupViewedImages(
  groupedEntries: ReadonlyArray<TimelineWorkEntry>,
): ReadonlyArray<WorkGroupViewedImage> {
  const { threadRef, workspaceRoot, activeThreadEnvironmentId } = use(TimelineRowCtx);
  const gt = useGT();
  const fallbackName = gt("image", { $context: "fallback name of an image without alt text" });
  const viewed = threadRef
    ? workEntriesViewedImagePaths(groupedEntries).flatMap((path) => {
        const asset = resolveViewedImageAsset(path, {
          threadId: threadRef.threadId,
          workspaceRoot,
        });
        return asset ? [{ path, asset }] : [];
      })
    : [];
  const environmentId = threadRef?.environmentId ?? activeThreadEnvironmentId;
  const urls = useAssetUrls(
    environmentId,
    viewed.map(({ asset }) => asset.resource),
  );
  return viewed.map(({ path, asset }, index) => {
    const url = urls[index];
    if (!url) return { path, item: null };
    const src = url + asset.srcFragment;
    const name = asset.alt.trim() || fallbackName;
    return {
      path,
      item: {
        src,
        name,
        actionsSource: assetMediaActionsSource({
          environmentId,
          resource: asset.resource,
          kind: "image",
          name: asset.alt || fallbackName,
          src,
          workspaceRoot,
        }),
      },
    };
  });
}

const LIVE_WORK_GROUP_EDGE_PX = 32;

function ExpandedWorkGroupEntries({
  anchorKey,
  disclosureAnchorKey,
  entries,
  groupedEntries,
  live,
  workspaceRoot,
}: {
  anchorKey: string;
  disclosureAnchorKey: string;
  entries: TimelineWorkEntry[];
  groupedEntries: ReadonlyArray<TimelineWorkEntry>;
  live: boolean;
  workspaceRoot: string | undefined;
}) {
  const {
    workGroupViewState: viewState,
    closingWorkGroupIds,
    onToggleWorkEntry,
    onWorkEntryContentReady,
  } = use(TimelineRowCtx);
  const groupId = anchorKey.endsWith(":details")
    ? anchorKey.slice(0, -":details".length)
    : anchorKey;
  const isClosing = closingWorkGroupIds?.has(groupId) === true;
  const gt = useGT();
  const [initialScrollIndex] = useState(() =>
    live && entries.length > 0
      ? { index: entries.length - 1, viewPosition: 1 }
      : resolveWorkGroupScrollIndex(entries, viewState.scrollPositions.get(anchorKey)),
  );
  const [restoringPosition, setRestoringPosition] = useState(
    !live && initialScrollIndex !== undefined,
  );
  const listRef = useRef<LegendListRef>(null);
  const atLiveEdgeRef = useRef(true);
  const prevLiveLenRef = useRef(entries.length);
  const scrollRafRef = useRef<number | null>(null);
  const [expandedContentHeight, setExpandedContentHeight] = useState(0);
  const [fades, setFades] = useState({ top: false, bottom: false, viewportHeight: 0 });
  const [appendState, setAppendState] = useState({ entries, follow: live });
  // Capture the pre-change edge once per incoming array, before new layout
  // metrics arrive. Edge/viewport changes never turn a status update into a follow.
  if (appendState.entries !== entries) {
    setAppendState({
      entries,
      follow:
        live ||
        (fades.viewportHeight > 0 &&
          shouldFollowWorkGroupAppend(appendState.entries, entries, fades.bottom ? Infinity : 0)),
    });
  }

  const viewedImages = useWorkGroupViewedImages(groupedEntries);
  const groupView = {
    state: viewState,
    viewedImages,
    live,
    onToggleEntry: (collapsed: boolean, entryId: string) =>
      onToggleWorkEntry(disclosureAnchorKey, collapsed, entryId),
    onContentReady: (entryId: string) => onWorkEntryContentReady?.(disclosureAnchorKey, entryId),
  };
  const updateScrollFades = () => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    const distanceFromEnd = element.scrollHeight - element.clientHeight - element.scrollTop;
    const viewportHeight = element.clientHeight;
    const top = element.scrollTop > 1;
    const bottom = distanceFromEnd > 1;
    setFades((previous) =>
      previous.top === top &&
      previous.bottom === bottom &&
      previous.viewportHeight === viewportHeight
        ? previous
        : { top, bottom, viewportHeight },
    );
  };

  const handleScroll = () => {
    const element = listRef.current?.getScrollableNode();
    if (element && live) {
      atLiveEdgeRef.current =
        element.scrollHeight - element.clientHeight - element.scrollTop <= LIVE_WORK_GROUP_EDGE_PX;
    }
    const state = listRef.current?.getState();
    const position = state && resolveWorkGroupScrollAnchor(state);
    if (position) {
      viewState.scrollPositions.set(anchorKey, {
        entryId: position.rowId,
        offset: position.offsetWithinRow,
      });
    }
    updateScrollFades();
  };

  const handleLoad = () => {
    const list = listRef.current;
    const element = list?.getScrollableNode();
    if (live && element) {
      element.scrollTop = element.scrollHeight;
      atLiveEdgeRef.current = true;
    } else if (initialScrollIndex && list && element) {
      // Bootstrap can report the restored target before the DOM has applied it.
      // Reconcile once at load, before releasing the measured anchor row.
      const offset = Math.max(
        0,
        Math.min(list.getState().scroll, element.scrollHeight - element.clientHeight),
      );
      if (Math.abs(element.scrollTop - offset) > 1) {
        void list.scrollToOffset({ offset, animated: false });
      }
    }
    setRestoringPosition(false);
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- re-arms live bottom pinning when new tool calls append to an active group
  useLayoutEffect(() => {
    const grew = entries.length > prevLiveLenRef.current;
    prevLiveLenRef.current = entries.length;
    if (live && grew) atLiveEdgeRef.current = true;
  }, [live, entries.length]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- observes the list scroller and its content with ResizeObserver to update scroll fades and smoothly glide live output to the bottom without fighting LegendList
  useLayoutEffect(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    const cancelGlide = () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
    const startGlide = () => {
      if (!live || !atLiveEdgeRef.current) return;
      const target = Math.max(0, element.scrollHeight - element.clientHeight);
      if (Math.abs(target - element.scrollTop) <= 0.75 || scrollRafRef.current !== null) return;
      let last = performance.now();
      let lastWritten = Math.round(element.scrollTop);
      const glide = (now: number) => {
        if (!atLiveEdgeRef.current) {
          scrollRafRef.current = null;
          return;
        }
        const dt = Math.min(0.05, Math.max(0.004, (now - last) / 1000));
        last = now;
        const goal = Math.max(0, element.scrollHeight - element.clientHeight);
        const gap = goal - element.scrollTop;
        if (Math.abs(gap) <= 0.75) {
          element.scrollTop = goal;
          scrollRafRef.current = null;
          return;
        }
        const next = Math.round(element.scrollTop + gap * (1 - Math.exp(-dt / 0.085)));
        if (next !== lastWritten) {
          element.scrollTop = next;
          lastWritten = next;
        } else {
          // Sub-pixel tail: step at least 1px toward goal so the glide settles deterministically.
          const step = element.scrollTop + Math.sign(gap);
          element.scrollTop = step;
          lastWritten = Math.round(step);
        }
        scrollRafRef.current = requestAnimationFrame(glide);
      };
      scrollRafRef.current = requestAnimationFrame(glide);
    };
    const sync = () => {
      startGlide();
      updateScrollFades();
    };
    const onUserInterrupt = () => {
      cancelGlide();
    };
    sync();
    const content = element.firstElementChild;
    const stopResize = observeResize(content ? [element, content] : element, sync);
    if (!live) {
      return () => {
        cancelGlide();
        stopResize();
      };
    }
    element.addEventListener("wheel", onUserInterrupt, { passive: true });
    element.addEventListener("touchstart", onUserInterrupt, { passive: true });
    return () => {
      cancelGlide();
      element.removeEventListener("wheel", onUserInterrupt);
      element.removeEventListener("touchstart", onUserInterrupt);
      stopResize();
    };
  }, [live, updateScrollFades]);

  const renderEntry = ({ item }: { item: TimelineWorkEntry }) => (
    <SimpleWorkEntryRow key={item.id} workEntry={item} workspaceRoot={workspaceRoot} />
  );

  const updateExpandedContentHeight = () => {
    const state = listRef.current?.getState();
    let height = 0;
    for (const entryId of viewState.expandedEntries) {
      if (state?.indexByKey(entryId) === undefined) continue;
      height += Math.max(
        0,
        (state.sizes.get(entryId) ?? compactWorkEntryHeight) - compactWorkEntryHeight,
      );
    }
    setExpandedContentHeight((prev) => (prev === height ? prev : height));
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- reads expanded row sizes from LegendList's measured state after paint without synchronous cascading renders
  useLayoutEffect(() => {
    const raf = requestAnimationFrame(updateExpandedContentHeight);
    return () => cancelAnimationFrame(raf);
  }, [updateExpandedContentHeight]);

  return (
    <WorkGroupViewCtx value={groupView}>
      <OcFold open={!isClosing}>
        <OcNestedRail
          topGap={6}
          onCollapse={() => onToggleWorkEntry(disclosureAnchorKey, true, groupId)}
        >
          <WorkLogList>
            <LegendList
              ref={listRef}
              data={entries}
              extraData={workspaceRoot}
              keyExtractor={workEntryKey}
              renderItem={renderEntry}
              estimatedItemSize={compactWorkEntryHeight}
              drawDistance={240}
              recycleItems
              {...(initialScrollIndex ? { initialScrollIndex } : {})}
              maintainScrollAtEnd={
                live
                  ? false
                  : appendState.follow
                    ? { animated: false, on: { dataChange: true } }
                    : false
              }
              maintainScrollAtEndThreshold={1 / Math.max(1, fades.viewportHeight)}
              // Measure the restored row even when an intra-row offset puts its
              // estimated bounds outside the list's small bootstrap render window.
              {...(restoringPosition && initialScrollIndex
                ? { alwaysRender: { indices: [initialScrollIndex.index] } }
                : {})}
              maintainVisibleContentPosition
              onLoad={handleLoad}
              onScroll={handleScroll}
              onLayout={updateScrollFades}
              onItemSizeChanged={updateExpandedContentHeight}
              tabIndex={0}
              role="region"
              aria-label={gt("Tool calls")}
              data-tool-group-scroll
              style={{ maxHeight: `calc(min(18rem, 50dvh) + ${expandedContentHeight}px)` }}
              className={cn(
                "oc-work-scroll scroll-py-6 overflow-x-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
                (fades.top || fades.bottom) && "scrollbar-gutter-stable",
                getVirtualizedScrollFadeClassName(fades),
              )}
            />
          </WorkLogList>
        </OcNestedRail>
      </OcFold>
    </WorkGroupViewCtx>
  );
}

const workEntryKey = (entry: TimelineWorkEntry) => entry.id;

export function WorkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const gt = useGT();
  const { isCompacting, isPreparingWorktree, backgroundWorktreeSetup } =
    use(TimelineRowActivityCtx);
  const compacting = row.compacting === true || isCompacting;
  const rawMode = isPreparingWorktree ? "worktree" : compacting ? "compacting" : "working";
  const mode = useStatusSteady(rawMode, { enabled: !compacting && !isPreparingWorktree });
  const workingWord = gt("Working");
  const shimmerText =
    mode === "worktree"
      ? gt("Setting up worktree…")
      : mode === "compacting"
        ? gt("Compacting…")
        : workingWord;
  const label = isPreparingWorktree ? (
    <OcShimmer text={shimmerText} speedPxS={OC_TIMING.SHIMMER_SPEED_PX_S} />
  ) : compacting ? (
    <CompactingLabel createdAt={row.createdAt} />
  ) : row.createdAt ? (
    <span className="inline-flex items-center gap-1.5">
      <OcShimmer text={workingWord} speedPxS={OC_TIMING.SHIMMER_SPEED_PX_S} />
      <span className="oc-time-text oc-text-faint inline-flex items-center">
        <WorkingTimer createdAt={row.createdAt} />
      </span>
    </span>
  ) : (
    <OcShimmer text={workingWord} speedPxS={OC_TIMING.SHIMMER_SPEED_PX_S} />
  );
  return (
    <div
      className="oc-working-lane oc-handoff-working oc-text-muted flex min-w-0 items-center gap-2 px-0 tabular-nums"
      data-visible="true"
    >
      <span className="inline-flex min-w-0 shrink-0 items-center whitespace-nowrap">{label}</span>
      {backgroundWorktreeSetup ? (
        <BackgroundWorktreeSetupChip snapshot={backgroundWorktreeSetup} />
      ) : null}
    </div>
  );
}

function BackgroundWorktreeSetupChip({ snapshot }: { snapshot: WorktreeSetupSnapshot }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const terminalId = snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  const scriptName = snapshot.setupScript?.name ?? gt("Setup script");
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="micro"
            className="ml-auto min-w-0 shrink-0"
            aria-label={gt(
              "Background setup is still running: {scriptName}. Show setup progress.",
              { scriptName },
            )}
          />
        }
      >
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          <T>Background setup</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <WorktreeSetupCard
          snapshot={snapshot}
          embedded
          onCancel={null}
          onWorkLocally={null}
          onOpenTerminal={onOpenTerminal}
        />
      </PopoverPopup>
    </Popover>
  );
}

function CompactingLabel({ createdAt }: { createdAt: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Minimize2Icon aria-hidden="true" className="size-3" />
      {createdAt ? (
        <span>
          <T>
            Compacting for <WorkingTimer createdAt={createdAt} />
          </T>
        </span>
      ) : (
        <T>Compacting…</T>
      )}
    </span>
  );
}

export function ThinkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "thinking" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const {
    isCompacting,
    isPreparingWorktree,
    liveAnswerPreview,
    providerStartingLabel,
    providerStarting,
  } = use(TimelineRowActivityCtx);
  if (isPreparingWorktree || isCompacting) return <WorkLogRow label="" />;
  // A failed group keeps this disclosure while an approval waits, but nothing is thinking then.
  const live = ctx.pendingApprovals.size === 0;
  const headingText =
    (providerStartingLabel === null ? null : m(providerStartingLabel)) ??
    row.label ??
    liveAnswerPreview ??
    "";
  const primaryWord = live ? gt("Thinking") : gt("Thought");
  const showSecondary = Boolean(headingText && headingText.trim() !== primaryWord && !row.expanded);
  const content = (
    <span className="inline-flex min-w-0 items-center gap-2">
      <OcIconTile state={live ? "running" : "idle"} active={live}>
        {providerStarting !== null ? (
          <ProviderStartingIcon
            environmentId={ctx.activeThreadEnvironmentId ?? null}
            instanceId={providerStarting.instanceId}
            driver={providerStarting.driver}
          />
        ) : (
          <ToolActivityIconView
            icon={undefined}
            fallbackName="brain"
            className="size-3.5 shrink-0"
            muted={!live}
          />
        )}
      </OcIconTile>
      <span className="inline-flex min-w-0 items-center">
        <OcDrum
          slotKey={`thought-word:${row.id}`}
          text={primaryWord}
          lineHeight={16}
          padY={OC_TIMING.TRIGGER_PAD_Y}
          edgeX={OC_TIMING.CHEVRON_EDGE_X}
          renderFace={(word, active) =>
            live && active ? (
              <OcShimmer text={word} speedPxS={OC_TIMING.SHIMMER_SPEED_PX_S} />
            ) : (
              <span className="oc-text-muted">{word}</span>
            )
          }
        />
        {showSecondary ? (
          <OcDrum
            slotKey={`thought-heading:${row.id}`}
            text={headingText}
            lineHeight={16}
            padY={OC_TIMING.TRIGGER_PAD_Y}
            edgeX={OC_TIMING.CHEVRON_EDGE_X}
            lead={6}
            delayMs={OC_TIMING.HEADING_STAGGER_MS}
            shrink
            className="oc-text-muted"
          />
        ) : null}
      </span>
    </span>
  );
  const { groupId } = row;
  if (groupId === undefined) {
    return <div className="oc-trigger oc-trigger-static">{content}</div>;
  }
  return (
    <button
      type="button"
      className="oc-trigger oc-row-group group/live-work gap-1.5"
      aria-expanded={row.expanded === true}
      onClick={() => ctx.onToggleWorkGroup(groupId, row.id, row.expanded === true)}
    >
      {content}
      <OcTriangle open={row.expanded === true} className="ms-0.5" />
    </button>
  );
}

function LiveActivityRow({
  label,
  iconName,
  iconNode,
  toolIcon,
  failed = false,
  active = false,
  shimmer = false,
  slotKey,
}: {
  label: ReactNode;
  iconName?: WorkEntryIconName;
  /** Replaces the named icon. */
  iconNode?: ReactNode;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  active?: boolean;
  shimmer?: boolean;
  slotKey?: string;
}) {
  const animated = active && !failed;
  const tileState = failed ? "failed" : animated ? "running" : "idle";
  const showShimmer = animated && shimmer && typeof label === "string";
  return (
    <div
      ref={animated ? observeVisibleAnimation : undefined}
      className="oc-ui-text relative flex min-h-7 w-fit max-w-full min-w-0 items-center gap-2"
    >
      {iconName ? (
        <OcIconTile state={tileState} active={animated}>
          {iconNode ? (
            iconNode
          ) : (
            <ToolActivityIconView
              icon={toolIcon}
              fallbackName={iconName}
              className="size-3.5 shrink-0"
              muted={!animated && !failed}
            />
          )}
        </OcIconTile>
      ) : null}
      <span className="oc-truncate-fade oc-text-muted min-w-0">
        {showShimmer ? (
          <OcShimmer text={label} speedPxS={OC_TIMING.SHIMMER_SPEED_PX_S} />
        ) : typeof label === "string" && slotKey ? (
          <OcActivityLabel slotKey={slotKey} label={label} animate={animated} />
        ) : (
          label
        )}
      </span>
      {failed && iconName !== undefined && !toolIconAcceptsTint(toolIcon) ? (
        <XIcon aria-hidden className={cn("size-3 shrink-0", failedToolIconClassName)} />
      ) : null}
    </div>
  );
}

export function LiveWorkEntryTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-live" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const threadTarget = useThreadReadTarget(row.entry, ctx.activeThreadEnvironmentId);
  const label = liveWorkEntryLabel(row.entry, ctx.workspaceRoot, row.active, m);
  const threadLabel = threadReadLabel(label, row.entry, threadTarget, m);

  const item = row.entry.projectedItem?.item;
  const pendingApproval =
    item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined;
  if (pendingApproval) return <TimelinePendingApprovalRow approval={pendingApproval} />;

  const failed = workEntryDisplayIndicatesToolFailure(row.entry);
  const thoughtLine =
    row.thought && !row.expanded
      ? liveThoughtLine(sliceThoughtPreviewSource(row.thought.detail ?? ""))
      : "";
  const thoughtIsStatus = thoughtLine !== "" && row.entry === row.thought;

  const isExpanded = row.expanded && ctx.closingWorkGroupIds?.has(row.groupId) !== true;
  return (
    <button
      type="button"
      className={cn(
        "oc-trigger oc-row-group group/live-work gap-1.5",
        thoughtLine ? "h-auto flex-col items-start py-0.5" : "min-h-7 items-center",
      )}
      aria-label={
        failed
          ? gt("{label}, tool call failed", {
              label: `${thoughtLine ? `${thoughtLine} ` : ""}${threadLabel?.text ?? label}`,
            })
          : undefined
      }
      aria-expanded={isExpanded}
      onClick={() => ctx.onToggleWorkGroup(row.groupId, row.id, isExpanded)}
    >
      {thoughtLine ? (
        <WorkLogRow
          icon={
            <OcIconTile state="idle">
              <ToolActivityIconView
                icon={undefined}
                fallbackName="brain"
                className="block size-3.5 shrink-0"
                muted
              />
            </OcIconTile>
          }
          label={
            <span className="oc-truncate-fade oc-ui-text oc-text-muted block">
              <ChatMarkdown
                inline
                text={thoughtLine}
                cwd={ctx.markdownCwd}
                parseRawHtml={false}
                extensions={thoughtPreviewMarkdown(gt("Thought"))}
              />
            </span>
          }
        />
      ) : null}
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <LiveActivityRow
          slotKey={`live:${row.id}`}
          label={
            thoughtIsStatus || (row.entry.itemType === "reasoning" && isExpanded) ? (
              row.active ? (
                gt("Thinking")
              ) : (
                gt("Thought")
              )
            ) : row.entry.itemType === "reasoning" ? (
              <ChatMarkdown
                inline
                text={sliceThoughtPreviewSource(row.entry.detail ?? label)}
                cwd={ctx.markdownCwd}
                parseRawHtml={false}
                extensions={
                  row.active
                    ? thoughtPreviewMarkdown(gt("Thinking"))
                    : thoughtPreviewMarkdown(gt("Thought"))
                }
              />
            ) : threadLabel ? (
              <ThreadReadLabel
                label={threadLabel}
                environmentId={ctx.activeThreadEnvironmentId}
                linked={false}
              />
            ) : (
              label
            )
          }
          iconName={workEntryIconName(row.entry)}
          toolIcon={row.entry.toolIcon ?? row.entry.toolSource?.icon}
          failed={failed}
          active={row.active}
          shimmer={row.active && (thoughtIsStatus || row.entry.itemType === "reasoning")}
        />
        <OcTriangle open={isExpanded} className="ms-0.5" />
      </span>
    </button>
  );
}

export function WorkGroupToggleTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-toggle" }>;
}) {
  const ctx = use(TimelineRowCtx);
  return (
    <WorkGroupHeader
      label={row.summary}
      iconName={row.toolSurface ?? toolGroupSummaryIconName(row.summaryKind)}
      toolIcon={row.toolIcon}
      failed={row.hasFailure}
      expanded={row.expanded && ctx.closingWorkGroupIds?.has(row.groupId) !== true}
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id, row.expanded)}
    />
  );
}

function WorkGroupHeader(props: {
  label: string;
  iconName: WorkEntryIconName;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean | undefined;
  expanded: boolean;
  createdAt: string;
  timestampFormat: TimestampFormat;
  onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      className="oc-trigger oc-row-group group/timeline-row gap-2"
      aria-label={
        props.failed ? gt("{label}, tool call failed", { label: props.label }) : props.label
      }
      aria-expanded={props.expanded}
      onClick={props.onToggle}
    >
      <OcIconTile state={props.failed ? "failed" : "idle"}>
        <ToolActivityIconView
          icon={props.toolIcon}
          fallbackName={props.iconName}
          className="size-3.5 shrink-0"
          muted={!props.failed}
        />
      </OcIconTile>
      <span className="inline-flex min-w-0 shrink items-center gap-1">
        <OcActivityLabel
          slotKey={`group:${props.createdAt}:${props.iconName}`}
          label={props.label}
        />
        <OcTriangle open={props.expanded} className="ms-0.5" />
      </span>
      <span className="ms-auto flex shrink-0 items-center">
        <TimelineRowTimestamp createdAt={props.createdAt} timestampFormat={props.timestampFormat} />
      </span>
    </button>
  );
}
