import {
  createContext,
  use,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "../../../lib/utils";
import { OcFold } from "../opencode/OcFold";
import { OcNestedRail } from "../opencode/OcNestedRail";

const GroupedRows = createContext(false);

/** Groups may span virtualized timeline items. Matches OpenCode S=16/M=20 rhythm (28px triggers). */
export function WorkLogBlock({
  layout = "standalone",
  continues = false,
  children,
}: {
  layout?: "standalone" | "group-header" | "group-content";
  continues?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={
        continues || layout === "group-header"
          ? "pb-1"
          : layout === "group-content"
            ? "pb-2"
            : "pb-2"
      }
    >
      {children}
    </div>
  );
}

export function WorkLogList({ children }: { children: ReactNode }) {
  return (
    <GroupedRows value>
      <div className="flex min-w-0 flex-col">{children}</div>
    </GroupedRows>
  );
}

type RowContent = {
  icon?: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
  wrapLabel?: boolean;
};

const focusRingClassName =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

type LineProps = Omit<ComponentProps<"div">, "className" | "style" | "children">;

function WorkLogLine({ icon, label, trailing, wrapLabel, ...lineProps }: RowContent & LineProps) {
  return (
    <div
      {...lineProps}
      className={cn(
        "oc-trigger oc-ui-text flex min-h-7 min-w-0 gap-2 select-none [&_*]:select-none",
        wrapLabel ? "h-auto items-start py-1" : "items-center",
        !lineProps.role && "oc-trigger-static",
        lineProps.role === "button" && focusRingClassName,
      )}
    >
      <div className={cn("flex min-w-0 flex-1 gap-2", wrapLabel ? "items-start" : "items-center")}>
        {icon ? (
          <span className={cn("flex shrink-0 items-center justify-center", wrapLabel && "mt-0.5")}>
            {icon}
          </span>
        ) : null}
        <div
          className={cn(
            "oc-text-muted min-w-0 flex-1",
            !wrapLabel && "oc-truncate-fade [&_*]:whitespace-nowrap",
          )}
        >
          {label}
        </div>
      </div>
      {trailing}
    </div>
  );
}

function useRowClassName(interactive: boolean, focusable = interactive) {
  const grouped = use(GroupedRows);
  return cn(
    "oc-row-group group/timeline-row relative w-full min-w-0 rounded-sm px-0 text-left transition-colors",
    grouped ? "py-0.5" : "py-0",
    interactive && "cursor-pointer",
    focusable && focusRingClassName,
  );
}

export function WorkLogButton({
  icon,
  label,
  trailing,
  wrapLabel = false,
  ...buttonProps
}: RowContent & Omit<ComponentProps<"button">, "className" | "style" | "children">) {
  const className = useRowClassName(true);
  return (
    <button {...buttonProps} type="button" className={className}>
      <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
    </button>
  );
}

type RowProps = Omit<ComponentProps<"div">, "style"> & {
  toggle?: LineProps | undefined;
};

/**
 * Div disclosure permits selectable detail and nested actions. `toggle` goes on
 * the header line only: assistive tech hides a button's children.
 */
export function WorkLogRow({
  icon,
  label,
  trailing,
  wrapLabel = false,
  toggle,
  children,
  className,
  ...rowProps
}: RowContent & RowProps) {
  const baseClassName = useRowClassName(rowProps.onClick !== undefined, false);
  const detailsId = useId();
  return (
    <div {...rowProps} className={cn(baseClassName, className)}>
      <WorkLogLine
        aria-controls={toggle ? detailsId : undefined}
        {...toggle}
        icon={icon}
        label={label}
        trailing={trailing}
        wrapLabel={wrapLabel}
      />
      {toggle ? <div id={detailsId}>{children}</div> : children}
    </div>
  );
}

const LIVE_EDGE_PX = 24;
export const WORK_LOG_CLOSE_ANIMATION_MS = 200;

/**
 * OpenCode disclosure fold: critically damped 0.20s height spring + 24px moving feather edge
 * + 1000px pinned-end sweep cap. Stays mounted under clip while shutting.
 */
export function SmoothDisclosure({
  open,
  children,
  onSettled,
}: {
  open: boolean;
  children: ReactNode;
  onSettled?: (open: boolean) => void;
}) {
  return (
    <OcFold open={open} onSettled={onSettled}>
      {children}
    </OcFold>
  );
}

export function WorkLogDetails({
  children,
  kind = "text",
  followLive = false,
  closing = false,
  animate = true,
  onCollapse,
}: {
  children: ReactNode;
  kind?: "text" | "panel" | "media";
  followLive?: boolean;
  closing?: boolean;
  animate?: boolean;
  onCollapse?: () => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const atLiveEdgeRef = useRef(true);
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- pins the scroller's scrollTop to the bottom on resize while following live output
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!followLive || closing || !scroller) return;
    const pin = () => {
      if (atLiveEdgeRef.current) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    };
    pin();
    return observeResize([scroller, ...Array.from(scroller.children)], pin);
  }, [followLive, closing]);
  const body = (
    <div
      ref={scrollerRef}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX;
      }}
      className={cn(
        "cursor-auto select-text",
        kind === "text"
          ? "oc-thought-prose oc-thought-scroll oc-thought-body-enter flex flex-col gap-3 overflow-auto pb-1.5"
          : kind === "panel"
            ? "mt-0.5 mb-1.5 pb-1"
            : "mt-1",
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
  const withRail =
    kind === "text" ? (
      <OcNestedRail topGap={8} {...(onCollapse ? { onCollapse } : {})}>
        {body}
      </OcNestedRail>
    ) : (
      body
    );
  if (!animate) return withRail;
  return (
    <OcFold open={!closing} feather={!followLive}>
      {withRail}
    </OcFold>
  );
}
