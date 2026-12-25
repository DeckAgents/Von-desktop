import { Link } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@von/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { selectActiveRightPanel, useRightPanelStore } from "../../../stores/rightPanelStore";
import { Button } from "../../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import type { ContextCategoryBreakdown, ContextEstimate } from "./composerContextEstimate.logic";

const RING_RADIUS = 7;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function ComposerContextCircle({
  estimate,
  threadRef = null,
  onClearAttachedFiles,
  onClearMentionedFiles,
}: {
  readonly estimate: ContextEstimate;
  readonly threadRef?: ScopedThreadRef | null;
  readonly onClearAttachedFiles?: () => void;
  readonly onClearMentionedFiles?: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const contextPanelOpen = useRightPanelStore((state) =>
    threadRef ? selectActiveRightPanel(state.byThreadKey, threadRef) === "context" : false,
  );

  const usedFormatted = formatContextWindowTokens(estimate.totalTokens);
  const maxFormatted =
    estimate.maxTokens !== null ? formatContextWindowTokens(estimate.maxTokens) : null;

  const tooltipText =
    estimate.percent !== null && maxFormatted !== null
      ? gt("Estimated {used} of {max} used ({percent}%)", {
          used: usedFormatted,
          max: maxFormatted,
          percent: estimate.percent,
        })
      : gt("Limit unknown");

  const ariaLabel =
    estimate.percent !== null
      ? gt("Context usage: {percent}% estimated. Open breakdown", { percent: estimate.percent })
      : gt("Context usage: Limit unknown. Open breakdown");

  const strokeDashoffset =
    estimate.percent !== null
      ? RING_CIRCUMFERENCE * (1 - Math.min(100, Math.max(0, estimate.percent)) / 100)
      : RING_CIRCUMFERENCE;

  const strokeColorClass =
    estimate.tone === "high"
      ? "stroke-destructive"
      : estimate.tone === "warning"
        ? "stroke-warning"
        : "stroke-muted-foreground";

  const ringSvg = (
    <svg className="size-4 -rotate-90" viewBox="0 0 18 18" aria-hidden="true">
      <circle
        cx="9"
        cy="9"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2"
        className="stroke-border/80"
      />
      {estimate.percent !== null ? (
        <circle
          cx="9"
          cy="9"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={strokeDashoffset}
          className={cn("transition-[stroke-dashoffset] duration-150", strokeColorClass)}
        />
      ) : null}
    </svg>
  );

  if (threadRef !== null) {
    return (
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-label={ariaLabel}
            aria-pressed={contextPanelOpen}
            data-composer-context-circle="true"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => useRightPanelStore.getState().toggle(threadRef, "context")}
            className={cn(
              "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              contextPanelOpen && "bg-accent text-foreground",
            )}
          />
        }
        label={tooltipText}
      >
        {ringSvg}
      </SharedTooltipTrigger>
    );
  }

  const categoryLabel = (id: ContextCategoryBreakdown["id"]): string => {
    switch (id) {
      case "conversation":
        return gt("Conversation");
      case "attached_files":
        return gt("Attached files");
      case "mentioned_files":
        return gt("Mentioned files");
      case "project_summary":
        return gt("Project summary");
      case "project_memory":
        return gt("Project memory (read-only)");
      case "tools":
        return gt("Tools");
    }
  };

  const handleRemoveCategory = (id: ContextCategoryBreakdown["id"]) => {
    if (id === "attached_files") {
      onClearAttachedFiles?.();
    } else if (id === "mentioned_files") {
      onClearMentionedFiles?.();
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={ariaLabel}
                data-composer-context-circle="true"
                onPointerDown={(event) => event.preventDefault()}
                className={cn(
                  "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
              />
            }
          />
        }
        label={tooltipText}
      >
        {ringSvg}
      </SharedTooltipTrigger>

      <PopoverPopup side="top" align="start" sideOffset={8} className="w-72">
        <div className="space-y-2.5 p-3">
          <div className="flex items-baseline justify-between gap-2 border-b border-border/60 pb-2">
            <span className="text-xs font-medium text-foreground">
              <T>Context usage</T>
            </span>
            <span className="text-2xs text-muted-foreground tabular-nums">{tooltipText}</span>
          </div>

          <div className="space-y-1.5">
            {estimate.categories.map((category) => (
              <div key={category.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-muted-foreground">
                  {categoryLabel(category.id)}
                  {category.count !== undefined && category.count > 0 ? ` (${category.count})` : ""}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-foreground/90 tabular-nums">
                    {formatContextWindowTokens(category.tokens)}
                  </span>
                  {category.removable ? (
                    <Button
                      type="button"
                      size="micro"
                      variant="ghost-muted"
                      onClick={() => handleRemoveCategory(category.id)}
                    >
                      <T>Remove</T>
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-border/60 pt-2">
            <Link
              to="/settings/memory"
              onClick={() => setOpen(false)}
              className="text-xs font-medium text-primary hover:underline"
            >
              <T>Manage in Settings</T>
            </Link>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
