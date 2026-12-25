import { useEffect, useRef, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

export interface ContributionActivity {
  readonly date: string;
  readonly count: number;
  readonly level: 0 | 1 | 2 | 3 | 4;
  readonly label?: string | undefined;
  readonly detail?: string | undefined;
}

export interface ContributionGraphProps {
  readonly data: readonly ContributionActivity[];
  readonly blockSize?: number;
  readonly blockMargin?: number;
  readonly blockRadius?: number;
  readonly fontSize?: number;
  readonly monthLabels?: readonly string[];
  readonly weekdayLabels?: readonly { readonly row: number; readonly label: string }[];
  readonly onHoverActivity?: (activity: ContributionActivity | null) => void;
  readonly className?: string;
}

const DEFAULT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LEVEL_FILL_CLASSES = [
  "fill-foreground/[0.05]",
  "fill-contribution-1",
  "fill-contribution-2",
  "fill-contribution-3",
  "fill-contribution-4",
] as const;

const LEGEND_BG_CLASSES = [
  "bg-foreground/[0.05]",
  "bg-contribution-1",
  "bg-contribution-2",
  "bg-contribution-3",
  "bg-contribution-4",
] as const;

function groupIntoWeeks(
  data: readonly ContributionActivity[],
): ReadonlyArray<ReadonlyArray<ContributionActivity | null>> {
  if (data.length === 0) return [];
  const first = new Date(`${data[0]!.date}T00:00:00`);
  const leading = Number.isNaN(first.getTime()) ? 0 : first.getDay();
  const padded: Array<ContributionActivity | null> = [
    ...Array.from({ length: leading }, () => null),
    ...data,
  ];
  const weeks: Array<Array<ContributionActivity | null>> = [];
  for (let i = 0; i < padded.length; i += 7) {
    weeks.push(padded.slice(i, i + 7));
  }
  return weeks;
}

function resolveMonthLabels(
  weeks: ReadonlyArray<ReadonlyArray<ContributionActivity | null>>,
  months: readonly string[],
): ReadonlyArray<{ readonly weekIndex: number; readonly label: string }> {
  const result: Array<{ readonly weekIndex: number; readonly label: string }> = [];
  let lastMonth = -1;
  for (let weekIndex = 0; weekIndex < weeks.length; weekIndex += 1) {
    const first = weeks[weekIndex]!.find((item): item is ContributionActivity => item !== null);
    if (!first) continue;
    const parsed = new Date(`${first.date}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) continue;
    const month = parsed.getMonth();
    if (month !== lastMonth) {
      if (result.length > 0 && weekIndex - result[result.length - 1]!.weekIndex < 3) {
        // Replace a crowded leading partial month label when the next full month starts right after.
        if (result.length === 1 && result[0]!.weekIndex === 0) {
          result[0] = { weekIndex, label: months[month] ?? "" };
        }
      } else {
        result.push({ weekIndex, label: months[month] ?? "" });
      }
      lastMonth = month;
    }
  }
  return result;
}

/**
 * Responsive SVG contribution calendar modeled on Kibo UI / react-activity-calendar.
 * Keeps block size crisp and automatically shows more or fewer trailing weeks to fit the container width.
 */
export function ContributionGraph({
  data,
  blockSize = 15,
  blockMargin = 4,
  blockRadius = 3,
  fontSize = 11,
  monthLabels = DEFAULT_MONTHS,
  weekdayLabels,
  onHoverActivity,
  className,
}: ContributionGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [tooltip, setTooltip] = useState<{
    readonly activity: ContributionActivity;
    readonly left: number;
    readonly top: number;
    readonly visible: boolean;
    readonly glide: boolean;
  } | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- measures container width so the graph shows as many crisp weeks as fit
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const update = () => setContainerWidth(node.getBoundingClientRect().width);
    update();
    return observeResize(node, update);
  }, []);

  const allWeeks = groupIntoWeeks(data);
  const step = blockSize + blockMargin;
  const labelMarginTop = Math.round(fontSize * 1.65);
  const labelMarginLeft = weekdayLabels && weekdayLabels.length > 0 ? 32 : 0;
  const maxFittingWeeks =
    containerWidth > 0
      ? Math.max(4, Math.floor((containerWidth - labelMarginLeft + blockMargin) / step))
      : allWeeks.length;
  const weeks =
    allWeeks.length > maxFittingWeeks
      ? allWeeks.slice(allWeeks.length - maxFittingWeeks)
      : allWeeks;
  const width = labelMarginLeft + Math.max(weeks.length * step - blockMargin, 0);
  const height = labelMarginTop + 7 * step - blockMargin;
  const months = resolveMonthLabels(weeks, monthLabels);

  const showTooltip = (activity: ContributionActivity, rectEl: SVGRectElement) => {
    const container = containerRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const rectBounds = rectEl.getBoundingClientRect();
    const rawCenterX = rectBounds.left - containerRect.left + rectBounds.width / 2;
    const top = rectBounds.top - containerRect.top - 8;
    // Clamp near the left/right edges so the floating tooltip never clips outside the card.
    const clampedLeft = Math.max(76, Math.min(Math.max(containerRect.width - 76, 76), rawCenterX));
    setTooltip((prev) => ({
      activity,
      left: clampedLeft,
      top,
      visible: true,
      glide: prev?.visible === true,
    }));
    onHoverActivity?.(activity);
  };

  const clearTooltip = () => {
    setTooltip((prev) => (prev ? { ...prev, visible: false, glide: false } : null));
    onHoverActivity?.(null);
  };

  return (
    <div ref={containerRef} className={cn("relative w-full overflow-visible", className)}>
      {tooltip ? (
        <div
          role="tooltip"
          className={cn(
            "pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-md border border-border/70 bg-popover px-2.5 py-1.5 text-center shadow-lg motion-reduce:transition-none",
            tooltip.glide
              ? "transition-[left,top,opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
              : "transition-[opacity,transform] duration-120 ease-out",
            tooltip.visible ? "scale-100 opacity-100" : "translate-y-1 scale-95 opacity-0",
          )}
          style={{ left: tooltip.left, top: tooltip.top }}
        >
          <div className="whitespace-nowrap text-xs font-medium text-popover-foreground">
            {tooltip.activity.label ?? tooltip.activity.date}
          </div>
          {tooltip.activity.detail ? (
            <div className="whitespace-nowrap text-2xs text-muted-foreground tabular-nums">
              {tooltip.activity.detail}
            </div>
          ) : null}
        </div>
      ) : null}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="mx-auto block max-w-full"
        onMouseLeave={clearTooltip}
      >
        <g className="fill-muted-foreground text-xs" style={{ fontSize }}>
          {months.map((entry) => (
            <text
              key={`${entry.weekIndex}-${entry.label}`}
              x={labelMarginLeft + entry.weekIndex * step}
              y={fontSize}
            >
              {entry.label}
            </text>
          ))}
        </g>

        {weekdayLabels && weekdayLabels.length > 0 ? (
          <g className="fill-muted-foreground" style={{ fontSize }}>
            {weekdayLabels.map((entry) => (
              <text key={entry.row} x={0} y={labelMarginTop + entry.row * step + blockSize * 0.78}>
                {entry.label}
              </text>
            ))}
          </g>
        ) : null}

        {weeks.map((week, weekIndex) => {
          const firstDay = week.find((item): item is ContributionActivity => item !== null);
          const weekKey = firstDay ? firstDay.date : `week-${weekIndex}`;
          return (
            <g key={weekKey} transform={`translate(${labelMarginLeft + weekIndex * step}, 0)`}>
              {week.map((activity, dayIndex) => {
                if (!activity) return null;
                return (
                  <rect
                    key={activity.date}
                    x={0}
                    y={labelMarginTop + dayIndex * step}
                    width={blockSize}
                    height={blockSize}
                    rx={blockRadius}
                    ry={blockRadius}
                    strokeWidth={1}
                    aria-label={activity.label}
                    className={cn(
                      "stroke-transparent transition-[stroke,stroke-width] duration-120 ease-out hover:stroke-foreground/35 hover:stroke-[1.5] focus-visible:stroke-foreground/35 focus-visible:stroke-[1.5] focus-visible:outline-none",
                      LEVEL_FILL_CLASSES[activity.level],
                    )}
                    onMouseEnter={(event) => showTooltip(activity, event.currentTarget)}
                    onFocus={(event) => showTooltip(activity, event.currentTarget)}
                    onBlur={clearTooltip}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ContributionGraphLegend({
  lessLabel,
  moreLabel,
  className,
}: {
  readonly lessLabel: string;
  readonly moreLabel: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <span>{lessLabel}</span>
      {LEGEND_BG_CLASSES.map((levelClass, index) => (
        <span
          key={levelClass}
          aria-hidden="true"
          data-level={index}
          className={cn("size-2.5 rounded-xs", levelClass)}
        />
      ))}
      <span>{moreLabel}</span>
    </div>
  );
}
