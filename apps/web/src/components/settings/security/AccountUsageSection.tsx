import {
  enumerateDays,
  formatCount,
  formatDayShort,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@von/shared/usageFormat";
import { T, useGT, useLocale } from "gt-react";
import { CoinsIcon, FlameIcon, LayersIcon, MessageSquareIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import { useUsage } from "../../../state/usage";
import {
  ContributionGraph,
  ContributionGraphLegend,
  type ContributionActivity,
} from "../../ui/contribution-graph";
import { Skeleton } from "../../ui/skeleton";
import { sortModelsByTokens } from "../../usage/usageBreakdown";
import { SettingsSection } from "../layout/settingsLayout";

type TimeframeDays = 30 | 90 | 365;

const TIMEFRAME_OPTIONS: ReadonlyArray<{ readonly days: TimeframeDays; readonly label: string }> = [
  { days: 30, label: "30d" },
  { days: 90, label: "90d" },
  { days: 365, label: "1y" },
];

function computeStreaks(
  allDays: readonly string[],
  tokensByDay: ReadonlyMap<string, number>,
): { readonly current: number; readonly longest: number; readonly activeDays: number } {
  let longest = 0;
  let running = 0;
  let activeDays = 0;
  for (const day of allDays) {
    const tokens = tokensByDay.get(day) ?? 0;
    if (tokens > 0) {
      activeDays += 1;
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  }
  let current = 0;
  for (let index = allDays.length - 1; index >= 0; index -= 1) {
    const day = allDays[index]!;
    if ((tokensByDay.get(day) ?? 0) > 0) {
      current += 1;
    } else if (index === allDays.length - 1) {
      // Allow today to have no activity yet without breaking yesterday's streak.
      continue;
    } else {
      break;
    }
  }
  return { current, longest, activeDays };
}

function intensityLevel(tokens: number, maxTokens: number): 0 | 1 | 2 | 3 | 4 {
  if (tokens <= 0 || maxTokens <= 0) return 0;
  const ratio = tokens / maxTokens;
  if (ratio < 0.2) return 1;
  if (ratio < 0.45) return 2;
  if (ratio < 0.75) return 3;
  return 4;
}

export function AccountUsageSection() {
  const gt = useGT();
  const locale = useLocale();
  const [days, setDays] = useState<TimeframeDays>(90);
  const [now] = useState(() => new Date());

  const statsWindow = makeWindow(days, now, "day");
  const yearWindow = makeWindow(365, now, "day");
  const statsUsage = useUsage(statsWindow);
  const gridUsage = useUsage(yearWindow);

  const merged = statsUsage.merged;
  const gridMerged = gridUsage.merged;
  const isStatsLoading = statsUsage.isPending && merged.totalTokens === 0 && merged.records === 0;
  const isGridLoading =
    gridUsage.isPending && gridMerged.totalTokens === 0 && gridMerged.records === 0;

  const statsDays = enumerateDays(statsWindow.sinceDay, statsWindow.untilDay);
  const statsTokensByDay = new Map(
    merged.daily.map((entry) => [entry.day, entry.totalTokens] as const),
  );
  const streaks = computeStreaks(statsDays, statsTokensByDay);

  const gridDays = enumerateDays(yearWindow.sinceDay, yearWindow.untilDay);
  const gridDailyByKey = new Map(gridMerged.daily.map((entry) => [entry.day, entry] as const));
  const gridTokensByDay = new Map(
    gridMerged.daily.map((entry) => [entry.day, entry.totalTokens] as const),
  );
  const gridMaxTokens = gridMerged.daily.reduce(
    (peak, entry) => Math.max(peak, entry.totalTokens),
    0,
  );
  const gridStreaks = computeStreaks(gridDays, gridTokensByDay);

  const activities: readonly ContributionActivity[] = gridDays.map((day) => {
    const entry = gridDailyByKey.get(day);
    const totalTokens = entry?.totalTokens ?? 0;
    const costUsd = entry?.costUsd ?? 0;
    return {
      date: day,
      count: totalTokens,
      level: intensityLevel(totalTokens, gridMaxTokens),
      label: formatDayShort(day, locale),
      detail: gt("{tokens} tokens · {cost}", {
        tokens: formatTokens(totalTokens),
        cost: formatUsd(costUsd, locale),
      }),
    };
  });

  const monthFormatter = new Intl.DateTimeFormat(locale, { month: "short" });
  const monthLabels = Array.from({ length: 12 }, (_, month) =>
    monthFormatter.format(new Date(2024, month, 1)),
  );

  const topModels = sortModelsByTokens(merged.models).slice(0, 4);

  const timeframeControl = (
    <div
      role="group"
      aria-label={gt("Usage timeframe")}
      className="inline-flex items-center gap-0.5 rounded-lg border border-border/50 bg-muted/40 p-0.5"
    >
      {TIMEFRAME_OPTIONS.map((option) => {
        const active = option.days === days;
        return (
          <button
            key={option.days}
            type="button"
            aria-pressed={active}
            onClick={() => {
              setDays(option.days);
            }}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              active
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <SettingsSection
        id="account-overview"
        title={gt("Activity")}
        variant="plain"
        headerAction={timeframeControl}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            icon={<LayersIcon className="size-3.5 text-muted-foreground" />}
            label={gt("Total tokens")}
            value={isStatsLoading ? null : formatTokens(merged.totalTokens)}
            detail={
              isStatsLoading
                ? undefined
                : gt("{output} out", { output: formatTokens(merged.outputTokens) })
            }
          />
          <StatCard
            icon={<MessageSquareIcon className="size-3.5 text-muted-foreground" />}
            label={gt("Sessions")}
            value={isStatsLoading ? null : formatCount(merged.sessions)}
            detail={
              isStatsLoading
                ? undefined
                : gt("{count} active days", { count: formatCount(streaks.activeDays) })
            }
          />
          <StatCard
            icon={<FlameIcon className="size-3.5 text-muted-foreground" />}
            label={gt("Active streak")}
            value={isStatsLoading ? null : gt("{count}d", { count: formatCount(streaks.current) })}
            detail={
              isStatsLoading
                ? undefined
                : gt("Best {count}d", { count: formatCount(streaks.longest) })
            }
          />
          <StatCard
            icon={<CoinsIcon className="size-3.5 text-muted-foreground" />}
            label={gt("Est. cost")}
            value={isStatsLoading ? null : formatUsd(merged.costUsd, locale)}
            detail={
              !isStatsLoading && merged.costQuality.cacheSavingsUsd >= 0.01
                ? gt("Saved {amount}", {
                    amount: formatUsd(merged.costQuality.cacheSavingsUsd, locale),
                  })
                : undefined
            }
          />
        </div>
      </SettingsSection>

      <SettingsSection id="account-contributions" title={gt("Daily contributions")}>
        <div className="space-y-3 px-4 py-4">
          {isGridLoading ? (
            <Skeleton className="h-36 w-full" />
          ) : (
            <ContributionGraph
              data={activities}
              blockSize={15}
              blockMargin={4}
              blockRadius={3}
              monthLabels={monthLabels}
              weekdayLabels={[
                { row: 1, label: gt("Mon") },
                { row: 3, label: gt("Wed") },
                { row: 5, label: gt("Fri") },
              ]}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">
              {gt("{count} active days · {tokens} total", {
                count: formatCount(gridStreaks.activeDays),
                tokens: formatTokens(gridMerged.totalTokens),
              })}
            </span>
            <ContributionGraphLegend lessLabel={gt("Less")} moreLabel={gt("More")} />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection id="account-top-models" title={gt("Top models")}>
        {isStatsLoading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-4/5" />
          </div>
        ) : topModels.length === 0 ? (
          <div className="px-4 py-5 text-sm text-muted-foreground">
            <T>No usage recorded in this period yet.</T>
          </div>
        ) : (
          <div className="divide-y divide-border/40">
            {topModels.map((model) => {
              const sharePercent = Math.round(model.tokenShare * 100);
              return (
                <div
                  key={`${model.provider}:${model.model}`}
                  className="flex flex-col gap-2 px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <span className="min-w-0 truncate font-medium text-foreground">
                      {model.model}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                      {formatTokens(model.totalTokens)} · {sharePercent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/60">
                    <div
                      className="h-full rounded-full bg-contribution-3 transition-[width] duration-300 ease-out"
                      style={{ width: `${Math.max(sharePercent, 2)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>
    </>
  );
}

function StatCard({
  icon,
  label,
  value,
  detail,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly value: string | null;
  readonly detail?: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-border/50 bg-card/50 p-3.5">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      {value === null ? (
        <Skeleton className="h-6 w-16" />
      ) : (
        <span className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </span>
      )}
      {detail ? (
        <span className="truncate text-2xs text-muted-foreground tabular-nums">{detail}</span>
      ) : null}
    </div>
  );
}
