import { type ProviderDriverKind, type ProviderInstanceId } from "@von/contracts";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { CheckIcon } from "lucide-react";
import { getDisplayModelName } from "./providerIconUtils";
import { ComboboxItem } from "../../ui/combobox";
import { Badge } from "../../ui/badge";
import { cn } from "~/lib/utils";
import { modelPickerModelKey } from "./modelPickerKeys";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

export const ModelListRow = memo(function ModelListRow(props: {
  index: number;
  slug: string;
  name: string;
  subProvider?: string | undefined;
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  providerDisplayName: string;
  providerAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  isSelected: boolean;
  /** Marks this instance apart from another of the same provider. */
  showInstanceBadge: boolean;
  /** Hides repeated provider icons when the active tab already names the provider. */
  showProviderIcon?: boolean;
  showNewBadge?: boolean;
  unavailable?: boolean;
  disabledReason?: string | null;
}) {
  const gt = useGT();
  const model = {
    slug: props.slug,
    name: props.name,
    subProvider: props.subProvider,
  };
  const showIcon = (props.showProviderIcon ?? true) || props.showInstanceBadge;

  const row = (
    <ComboboxItem
      hideIndicator
      selectedFill={false}
      appearance="picker"
      index={props.index}
      value={modelPickerModelKey(props.instanceId, props.slug)}
      disabled={Boolean(props.disabledReason)}
      className={cn(
        "group relative w-full !min-w-0 max-w-full cursor-default",
        props.disabledReason &&
          "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
      {showIcon ? (
        <ProviderInstanceIcon
          instanceId={props.instanceId}
          driverKind={props.driverKind}
          displayName={props.providerDisplayName}
          accentColor={props.providerAccentColor}
          acpRegistryAgentId={props.acpRegistryAgentId}
          acpRegistryIconUrl={props.acpRegistryIconUrl}
          showBadge={props.showInstanceBadge}
          className="size-4 shrink-0"
          iconClassName="size-4"
          indicatorBackground="var(--popover)"
          badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
        />
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <div
          className={cn(
            "min-w-0 truncate text-sm leading-snug",
            props.isSelected ? "font-medium text-foreground" : "font-normal",
          )}
          // Names the row in full on hover only when it is cut off.
          onPointerEnter={(event) => {
            const name = event.currentTarget;
            name.title = name.scrollWidth > name.clientWidth ? getDisplayModelName(model) : "";
          }}
        >
          {getDisplayModelName(model)}
          {/* The logo is decorative, so name the provider for screen readers. */}
          <span className="sr-only">, {props.providerDisplayName}</span>
        </div>
        {props.showNewBadge ? (
          <span
            className="shrink-0 rounded border border-update/35 bg-update/15 px-0.5 py-px text-3xs font-bold uppercase leading-none tracking-wide text-update-foreground"
            aria-label={gt("New model")}
          >
            {gt("New", { $context: "badge on a newly added model" })}
          </span>
        ) : null}
        {props.unavailable ? (
          <Badge variant="outline" size="sm">
            <T context="badge on a model that cannot be selected">Unavailable</T>
          </Badge>
        ) : null}
      </div>

      {props.isSelected ? (
        <CheckIcon className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
      ) : null}
    </ComboboxItem>
  );

  if (!props.disabledReason) {
    return row;
  }

  return (
    <SharedTooltipTrigger render={row} label={props.disabledReason} side="left" align="center" />
  );
});
