import { useGT } from "gt-react";
import { CheckIcon, ChevronRightIcon, InfoIcon } from "lucide-react";
import { useRef } from "react";

import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

export type ModelEffortChoice = { id: string; label: string };

export type ModelEffortInfo = {
  label: string;
  steps: ReadonlyArray<ModelEffortChoice>;
  value: string | null;
};

/**
 * The reasoning levels a model offers, in a flyout beside its row. The row opens it on hover and
 * keeps it open while the pointer travels into the flyout. Choosing a level selects the model at
 * that level.
 */
export function ModelEffortMenu(props: {
  modelName: string;
  effort: ModelEffortInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The pointer entered the flyout: cancel any pending close. */
  onPointerEnterPopup: () => void;
  /** The pointer left the flyout: close it after a short delay. */
  onPointerLeavePopup: () => void;
  /** The row's model is the composer's selection, so the effort shortcut can target it. */
  selected?: boolean;
  onSelect: (value: string) => void;
}) {
  const gt = useGT();
  const focusOnOpenRef = useRef(false);
  const checkedRef = useRef<HTMLButtonElement>(null);

  return (
    <Popover
      open={props.open}
      onOpenChange={props.onOpenChange}
      onOpenChangeComplete={(nextOpen) => {
        if (nextOpen && focusOnOpenRef.current) {
          focusOnOpenRef.current = false;
          checkedRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={gt("Thinking effort for {model}", { model: props.modelName })}
            aria-haspopup="menu"
            data-composer-effort-trigger={props.selected ? "" : undefined}
            className={cn(
              "flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors",
              props.selected
                ? "text-foreground/90"
                : "text-muted-foreground/55 group-hover:text-foreground/80 group-data-highlighted:text-foreground/80",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            )}
            onClick={(event) => {
              event.stopPropagation();
              focusOnOpenRef.current = true;
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                focusOnOpenRef.current = true;
                props.onOpenChange(true);
              }
            }}
          />
        }
      >
        {props.selected ? (
          <CheckIcon aria-hidden="true" className="size-3.5" />
        ) : (
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        )}
      </PopoverTrigger>
      <PopoverPopup
        side="right"
        align="start"
        sideOffset={8}
        padding="none"
        initialFocus={false}
        role="menu"
        aria-label={props.effort.label}
        className="before:hidden rounded-xl border border-border/80 bg-popover shadow-2xl"
        style={{ width: "11.5rem" }}
        onPointerEnter={props.onPointerEnterPopup}
        onPointerLeave={props.onPointerLeavePopup}
      >
        <div className="flex flex-col p-1.5">
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1.5">
            <span className="font-medium text-muted-foreground text-xs">
              {gt("Thinking effort")}
            </span>
            <SharedTooltipTrigger
              render={
                <span
                  className="inline-flex items-center text-muted-foreground/65 transition-colors hover:text-muted-foreground"
                  aria-label={gt("Controls how deeply the model reasons before responding")}
                >
                  <InfoIcon aria-hidden="true" className="size-3.5" />
                </span>
              }
              label={gt("Controls how deeply the model reasons before responding")}
              side="top"
              align="center"
            />
          </div>
          {props.effort.steps.map((step) => {
            const checked = step.id === props.effort.value;
            return (
              <button
                key={step.id}
                ref={checked ? checkedRef : undefined}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] leading-snug outline-none transition-colors",
                  "hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  checked
                    ? "font-medium text-foreground"
                    : "font-normal text-foreground/75 hover:text-foreground",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onSelect(step.id);
                  props.onOpenChange(false);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{step.label}</span>
                {checked ? (
                  <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-foreground/90" />
                ) : null}
              </button>
            );
          })}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
