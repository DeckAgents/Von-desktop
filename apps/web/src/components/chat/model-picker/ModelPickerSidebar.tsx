import { Toolbar } from "@base-ui/react/toolbar";
import { type ProviderInstanceId } from "@von/contracts";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { msg, T, useMessages } from "gt-react";
import { StarIcon } from "lucide-react";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { cn } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";
import type { MessageResolver } from "../../../i18n/messages";
import {
  isProviderInstancePickerReady,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../../models/providerInstances";

function describeUnavailableInstance(
  entry: ProviderInstanceEntry,
  resolve: MessageResolver,
): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return resolve(msg("{label}: Disabled in settings.", { label }));
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const message = entry.snapshot.message?.trim();
  if (message) {
    return resolve(
      entry.status === "error"
        ? msg("{label}: Unavailable. {message}", { label, message })
        : entry.status === "warning"
          ? msg("{label}: Limited. {message}", { label, message })
          : msg("{label}: Not ready. {message}", { label, message }),
    );
  }
  return resolve(
    entry.status === "error"
      ? msg("{label}: Unavailable.", { label })
      : entry.status === "warning"
        ? msg("{label}: Limited.", { label })
        : msg("{label}: Not ready.", { label }),
  );
}

const PICKER_TOOLTIP_SIDE = "top" as const;
const PICKER_TOOLTIP_SIDE_OFFSET = 6;

export const ModelPickerSidebar = memo(function ModelPickerSidebar(props: {
  selectedInstanceId: ProviderInstanceId | "favorites";
  onSelectInstance: (instanceId: ProviderInstanceId | "favorites") => void;
  onFocusSearch: () => void;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  showFavorites?: boolean;
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>;
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>;
  getDisabledInstanceTooltip?: (entry: ProviderInstanceEntry) => string;
}) {
  const m = useMessages();
  const handleSelect = (instanceId: ProviderInstanceId | "favorites") => {
    props.onSelectInstance(instanceId);
  };
  const showFavorites = props.showFavorites ?? true;
  const [hoveredInstanceId, setHoveredInstanceId] = useState<ProviderInstanceId | null>(null);
  const tabRowRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{
    left: number;
    width: number;
    glide: boolean;
  } | null>(null);
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- reads the selected provider pill's DOM offset to position the sliding background pill
  useLayoutEffect(() => {
    const content = tabRowRef.current;
    if (!content) {
      return;
    }
    const measure = () => {
      const selectedItem = Array.from(
        content.querySelectorAll<HTMLElement>("[data-model-picker-provider]"),
      ).find((item) => item.dataset.modelPickerProvider === props.selectedInstanceId);
      if (!selectedItem) {
        setIndicator(null);
        return;
      }
      setIndicator((prev) => ({
        left: selectedItem.offsetLeft,
        width: selectedItem.offsetWidth,
        glide: prev !== null,
      }));
    };
    measure();
    return observeResize(content, measure);
  }, [
    // Adding, removing or reordering providers moves the selected pill, so the indicator re-measures.
    props.instanceEntries,
    props.selectedInstanceId,
    showFavorites,
  ]);

  return (
    <Toolbar.Root
      className="shrink-0 overflow-hidden border-b border-border/50"
      data-model-picker-sidebar="true"
      aria-label={m(msg("Providers"))}
      orientation="horizontal"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowDown") {
          event.preventDefault();
          props.onFocusSearch();
          return;
        }
      }}
    >
      <div className="overflow-x-auto overscroll-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div ref={tabRowRef} className="relative flex min-w-max items-center gap-0.5 px-2 py-1.5">
          {indicator !== null ? (
            <div
              data-model-picker-selected-indicator="true"
              className={cn(
                "pointer-events-none absolute top-1.5 bottom-1.5 left-0 z-0 rounded-md bg-foreground/10 motion-reduce:transition-none",
                indicator.glide && "transition-[transform,width] duration-200 ease-out",
              )}
              style={{
                width: indicator.width,
                transform: `translate3d(${indicator.left}px, 0, 0)`,
              }}
            />
          ) : null}
          {showFavorites ? (
            <div className="relative shrink-0" data-model-picker-provider="favorites">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Toolbar.Button
                      className={cn(
                        "relative z-1 flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset",
                        props.selectedInstanceId === "favorites"
                          ? "text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => handleSelect("favorites")}
                      type="button"
                      aria-label={m(msg("Favorites"))}
                      aria-pressed={props.selectedInstanceId === "favorites"}
                    >
                      <StarIcon
                        className={cn(
                          "size-3.5 shrink-0",
                          props.selectedInstanceId === "favorites" && "fill-current text-warning",
                        )}
                        aria-hidden
                      />
                      <span>
                        <T>Favorites</T>
                      </span>
                    </Toolbar.Button>
                  }
                />
                <TooltipPopup
                  side={PICKER_TOOLTIP_SIDE}
                  sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
                  align="center"
                >
                  <T>Favorites</T>
                </TooltipPopup>
              </Tooltip>
            </div>
          ) : null}

          {props.instanceEntries.map((entry) => {
            const isUnavailable = !isProviderInstancePickerReady(entry);
            const isContextDisabled = props.disabledInstanceIds?.has(entry.instanceId) ?? false;
            const unavailableSelectionIsReachable =
              props.selectableUnavailableInstanceIds?.has(entry.instanceId) ?? false;
            const isDisabled =
              (isUnavailable && !unavailableSelectionIsReachable) || isContextDisabled;
            const isSelected = props.selectedInstanceId === entry.instanceId;
            const isHovered = hoveredInstanceId === entry.instanceId;
            const showInstanceBadge = shouldShowInstanceBadge(entry, props.instanceEntries);

            const tooltip = isUnavailable
              ? describeUnavailableInstance(entry, m)
              : isContextDisabled
                ? (props.getDisabledInstanceTooltip?.(entry) ?? entry.displayName)
                : entry.displayName;

            const button = (
              <Toolbar.Button
                className={cn(
                  "relative z-1 flex h-7 max-w-40 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset",
                  isSelected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  isDisabled && "cursor-not-allowed opacity-45 hover:text-muted-foreground",
                )}
                data-provider-accent-color={entry.accentColor}
                onClick={() => !isDisabled && handleSelect(entry.instanceId)}
                onMouseEnter={() => setHoveredInstanceId(entry.instanceId)}
                onMouseLeave={() =>
                  setHoveredInstanceId((current) => (current === entry.instanceId ? null : current))
                }
                onFocus={() => setHoveredInstanceId(entry.instanceId)}
                onBlur={() =>
                  setHoveredInstanceId((current) => (current === entry.instanceId ? null : current))
                }
                disabled={isDisabled}
                focusableWhenDisabled={!isDisabled}
                aria-pressed={isSelected}
                type="button"
                aria-label={isUnavailable || isContextDisabled ? tooltip : entry.displayName}
              >
                <ProviderInstanceIcon
                  instanceId={entry.instanceId}
                  driverKind={entry.driverKind}
                  displayName={entry.displayName}
                  accentColor={entry.accentColor}
                  acpRegistryAgentId={entry.acpRegistryAgentId}
                  acpRegistryIconUrl={entry.acpRegistryIconUrl}
                  showBadge={showInstanceBadge}
                  className="size-3.5 shrink-0"
                  iconClassName="size-3.5"
                  indicatorBackground={
                    isSelected
                      ? "color-mix(in oklab, var(--foreground) 10%, var(--popover))"
                      : isHovered && !isDisabled
                        ? "color-mix(in oklab, var(--foreground) 6%, var(--popover))"
                        : "var(--popover)"
                  }
                  {...(entry.accentColor
                    ? { badgeClassName: "h-2.5 min-w-2.5 px-0.5 text-5xs" }
                    : {})}
                />
                <span className="truncate">{entry.displayName}</span>
              </Toolbar.Button>
            );

            const trigger = isDisabled ? (
              <span className="relative block shrink-0">{button}</span>
            ) : (
              button
            );

            return (
              <div
                key={entry.instanceId}
                className="relative shrink-0"
                data-model-picker-provider={entry.instanceId}
              >
                <Tooltip>
                  <TooltipTrigger render={trigger} />
                  <TooltipPopup
                    side={PICKER_TOOLTIP_SIDE}
                    sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
                    align="center"
                  >
                    {tooltip}
                  </TooltipPopup>
                </Tooltip>
              </div>
            );
          })}
        </div>
      </div>
    </Toolbar.Root>
  );
});
