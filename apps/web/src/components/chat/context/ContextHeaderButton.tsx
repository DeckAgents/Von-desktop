import { useGT } from "gt-react";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Toggle } from "../../ui/toggle";

const RING_RADIUS = 6;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * OpenCode-style compact context usage button for the workspace top bar (ring + token count).
 */
export function ContextHeaderButton({
  usedTokens,
  maxTokens,
  open,
  onToggle,
}: {
  readonly usedTokens: number | null;
  readonly maxTokens: number | null;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const hasUsed = usedTokens !== null && Number.isFinite(usedTokens) && usedTokens > 0;
  const percent =
    hasUsed && maxTokens !== null && maxTokens > 0
      ? Math.min(100, Math.max(0, Math.round((usedTokens / maxTokens) * 100)))
      : null;

  const strokeDashoffset =
    percent !== null ? RING_CIRCUMFERENCE * (1 - percent / 100) : RING_CIRCUMFERENCE;
  const strokeToneClass =
    percent === null
      ? "stroke-muted-foreground"
      : percent >= 85
        ? "stroke-destructive"
        : percent >= 60
          ? "stroke-warning"
          : "stroke-foreground/75";

  const usedLabel = hasUsed ? formatContextWindowTokens(usedTokens) : null;
  const maxLabel =
    maxTokens !== null && maxTokens > 0 ? formatContextWindowTokens(maxTokens) : null;
  const tooltipLabel =
    usedLabel && maxLabel && percent !== null
      ? gt("Context usage: {used} / {max} ({percent}%)", {
          used: usedLabel,
          max: maxLabel,
          percent,
        })
      : usedLabel
        ? gt("Context usage: {used} tokens", { used: usedLabel })
        : gt("Toggle context panel");

  return (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" data-context-panel-toggle />}
      label={tooltipLabel}
      side="bottom"
    >
      <Toggle
        className="shrink-0 [-webkit-app-region:no-drag]"
        pressed={open}
        onPressedChange={onToggle}
        aria-label={tooltipLabel}
        variant="ghost"
        size="sm"
      >
        <span className="flex items-center gap-1.5">
          <svg className="size-3.5 shrink-0 -rotate-90" viewBox="0 0 16 16" aria-hidden="true">
            <circle
              cx="8"
              cy="8"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="1.6"
              className="stroke-border/90"
            />
            {percent !== null ? (
              <circle
                cx="8"
                cy="8"
                r={RING_RADIUS}
                fill="none"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                className={cn("transition-[stroke-dashoffset] duration-150", strokeToneClass)}
              />
            ) : null}
          </svg>
          {usedLabel ? (
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {usedLabel}
            </span>
          ) : null}
        </span>
      </Toggle>
    </SharedTooltipTrigger>
  );
}
