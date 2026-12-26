import { T, useGT, useLocale, useMessages } from "gt-react";
import { useLegendListRef } from "~/hooks/useLegendListRef";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProviderDriverKind,
  type ResolvedKeybindingsConfig,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
} from "@von/contracts";
import { resolveSelectableModel } from "@von/shared/model";
import { useAtomValue } from "@effect/atom-react";
import {
  formatProviderUpdateRequiredNotice,
  providerUpdateChannelLags,
} from "@von/client-runtime/providerUpdateRequiredModels";
import { groupModelsBySubProvider } from "@von/client-runtime/providerSubProviders";
import { useNavigate } from "@tanstack/react-router";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import {
  memo,
  useState,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronRightIcon, StarIcon } from "lucide-react";
import { ModelListRow } from "./ModelListRow";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { orderProviderEntries, useProviderPickerOrder } from "./providerOrderStore";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";
import { getProviderStatusMessage } from "./ProviderStatusBanner";
import {
  modelPickerLegacySectionKey,
  modelPickerModelKey,
  modelPickerSubProviderSectionKey,
  parseModelPickerLegacySectionKey,
  parseModelPickerModelKey,
} from "./modelPickerKeys";
import { rankModelPickerSearch } from "@von/client-runtime/model-search";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxSearchInput,
  ComboboxItem,
  ComboboxListVirtualized,
} from "../../ui/combobox";
import { ModelEsque } from "./providerIconUtils";
import { isCommandPaletteOpen } from "../../../stores/commandPaletteBus";
import { registerModelPickerContent } from "../../../models/modelPickerVisibility";
import { primaryServerKeybindingsAtom } from "../../../state/server";
import {
  modelPickerJumpIndexFromCommand,
  resolveShortcutCommand,
} from "../../../utils/keybindings";
import { useEnvironmentModelPreferences } from "~/hooks/useSettings";
import { announce } from "~/lib/announce";
import { cn } from "~/lib/utils";
import { getVirtualizedScrollFadeClassName } from "../../ui/scroll-area";
import { InlineButton } from "../../ui/button";
import { Badge } from "../../ui/badge";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../../models/providerInstances";
import { providerModelKey, sortProviderModelItems } from "../../../models/modelOrdering";
import { hasRuntimeModelCatalog } from "../../../models/providerModels";

type ModelPickerItem = {
  slug: string;
  name: string;
  shortName?: string;
  subProvider?: string;
  badge?: "new";
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  instanceDisplayName: string;
  instanceAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  continuationGroupKey?: string | undefined;
  isLegacy?: boolean | undefined;
  isUnavailable?: boolean | undefined;
};

export function resolveModelPickerSelectedModel(input: {
  driverKind: ProviderDriverKind | undefined;
  model: string;
  options: ReadonlyArray<ModelEsque>;
}) {
  if (input.driverKind === "antigravity" && input.model === ANTIGRAVITY_DEFAULT_MODEL) {
    const availableModels = input.options.filter(
      (option) => option.slug !== ANTIGRAVITY_DEFAULT_MODEL && !option.isUnavailable,
    );
    return (
      availableModels.find((option) => option.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL)) ??
      availableModels.find((option) => option.isDefault)
    );
  }
  return input.options.find((option) => option.slug === input.model);
}

function shouldIncludeModelPickerOption(input: {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
}): boolean {
  if (input.entry.driverKind === "antigravity" && input.option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
    return false;
  }
  if (isProviderInstancePickerReady(input.entry)) return true;
  return (
    input.entry.enabled &&
    hasRuntimeModelCatalog(input.entry.driverKind) &&
    input.entry.instanceId === input.activeInstanceId &&
    input.option.slug === input.activeModel &&
    input.option.isUnavailable === true
  );
}

function shouldOfferModelPickerSetup(
  _entry: ProviderInstanceEntry,
  _options: ReadonlyArray<ModelEsque>,
): boolean {
  // Only show connected/ready providers in the model picker; disconnected providers stay hidden.
  return false;
}

const MODEL_LIST_ESTIMATED_ITEM_SIZE = 36;
const MODEL_LIST_MAX_HEIGHT_PX = 320;
const MODEL_LIST_SEPARATOR_HEIGHT_PX = 2;
const MODEL_LIST_DIVIDER_HEIGHT_PX = 26;
const MODEL_LIST_VERTICAL_PADDING_PX = 12;
const MODEL_SUBPROVIDER_ROW_HEIGHT_PX = 52;

function ModelListSeparator() {
  return <div className="h-0.5" />;
}

type SectionDividerHeader = {
  label: string;
  entry?: ProviderInstanceEntry;
  showBadge?: boolean;
};

function ModelGroupDivider({ header }: { header: SectionDividerHeader }) {
  return (
    <div role="separator" aria-hidden="true" className="flex items-center gap-2.5 px-2.5 py-1.5">
      <div className="model-group-divider-left h-px flex-1" />
      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium leading-none tracking-wide text-muted-foreground/80">
        {header.entry ? (
          <ProviderInstanceIcon
            instanceId={header.entry.instanceId}
            driverKind={header.entry.driverKind}
            displayName={header.entry.displayName}
            accentColor={header.entry.accentColor}
            acpRegistryAgentId={header.entry.acpRegistryAgentId}
            acpRegistryIconUrl={header.entry.acpRegistryIconUrl}
            showBadge={header.showBadge ?? false}
            className="size-3.5 shrink-0"
            iconClassName="size-3.5"
            indicatorBackground="var(--popover)"
            badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-2.5 min-w-2.5 px-0.5 text-5xs"
          />
        ) : (
          <StarIcon className="size-3 shrink-0 fill-current text-warning" aria-hidden="true" />
        )}
        <span>{header.label}</span>
      </span>
      <div className="model-group-divider-right h-px flex-1" />
    </div>
  );
}

function ModelPickerProviderNotices({
  setupEntries,
  updateRequiredNotices,
  emptyLabel,
  onRequestClose,
  onOpenProviderSetup,
}: {
  setupEntries: ReadonlyArray<ProviderInstanceEntry>;
  emptyLabel: string;
  updateRequiredNotices: ReadonlyArray<{
    instanceId: ProviderInstanceId;
    notice: string;
    canUpdateInSettings: boolean;
  }>;
  onRequestClose: (() => void) | undefined;
  onOpenProviderSetup: ((instanceId: ProviderInstanceId) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  return (
    <>
      {setupEntries.length > 0 ? (
        <div className="max-h-44 shrink-0 overflow-y-auto border-t border-border/70 p-2">
          {setupEntries.map((entry) => (
            <div key={entry.instanceId} className="px-1 py-1.5 text-xs leading-snug">
              <p className="line-clamp-3 text-muted-foreground">
                {getProviderStatusMessage(entry.snapshot, messages)}
              </p>
              <InlineButton
                className="mt-1"
                onClick={() => {
                  onRequestClose?.();
                  onOpenProviderSetup?.(entry.instanceId);
                }}
              >
                {setupEntries.length > 1
                  ? gt("Set up {provider}", { provider: entry.displayName })
                  : gt("Open provider setup")}
              </InlineButton>
            </div>
          ))}
        </div>
      ) : (
        <ComboboxEmpty className="empty:h-0">{emptyLabel}</ComboboxEmpty>
      )}
      {updateRequiredNotices.map(({ instanceId, notice, canUpdateInSettings }) => (
        <p
          key={instanceId}
          className="shrink-0 border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground"
        >
          {notice}
          {canUpdateInSettings ? (
            <>
              {" "}
              <InlineButton
                onClick={() => {
                  onRequestClose?.();
                  void navigate({ to: "/settings/providers" });
                }}
              >
                <T>Provider settings</T>
              </InlineButton>
            </>
          ) : null}
        </p>
      ))}
    </>
  );
}

type HoverPillRect = {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
  readonly glide: boolean;
};

const HIDDEN_HOVER_PILL: HoverPillRect = {
  top: 0,
  left: 0,
  width: 0,
  height: 0,
  visible: false,
  glide: false,
};

function ModelPickerList({
  listRef,
  itemKeys,
  extraData,
  listHeight,
  renderItem,
}: {
  listRef: RefObject<LegendListRef | null>;
  itemKeys: ReadonlyArray<string>;
  extraData: unknown;
  listHeight: number;
  renderItem: (props: { item: string; index: number }) => ReactNode;
}) {
  const [showTopScrollFade, setShowTopScrollFade] = useState(false);
  const [showBottomScrollFade, setShowBottomScrollFade] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeElementRef = useRef<HTMLElement | null>(null);
  const [pill, setPill] = useState<HoverPillRect>(HIDDEN_HOVER_PILL);

  const measurePill = (element: HTMLElement | null, allowGlide: boolean) => {
    const container = containerRef.current;
    if (!container || !element || !element.isConnected || !container.contains(element)) {
      setPill((prev) => (prev.visible ? { ...prev, visible: false, glide: false } : prev));
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const itemRect = element.getBoundingClientRect();
    const top = itemRect.top - containerRect.top;
    const left = itemRect.left - containerRect.left;
    const width = itemRect.width;
    const height = itemRect.height;
    setPill((prev) => {
      if (
        prev.visible &&
        Math.abs(prev.top - top) < 0.5 &&
        Math.abs(prev.left - left) < 0.5 &&
        Math.abs(prev.width - width) < 0.5 &&
        Math.abs(prev.height - height) < 0.5
      ) {
        return prev;
      }
      return { top, left, width, height, visible: true, glide: allowGlide && prev.visible };
    });
  };

  const syncHighlightedPill = (allowGlide: boolean) => {
    const container = containerRef.current;
    if (!container) return;
    const target =
      activeElementRef.current ??
      container.querySelector<HTMLElement>('[data-slot="combobox-item"][data-highlighted]');
    measurePill(target, allowGlide);
  };

  const syncFromMutation = useEffectEvent(() => {
    const container = containerRef.current;
    if (!container) return;
    const highlighted = container.querySelector<HTMLElement>(
      '[data-slot="combobox-item"][data-highlighted]',
    );
    if (highlighted) {
      activeElementRef.current = highlighted;
      measurePill(highlighted, true);
    } else if (!activeElementRef.current?.isConnected) {
      activeElementRef.current = null;
      measurePill(null, false);
    }
  });

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- tracks Base UI's data-highlighted attribute so the hover pill glides on arrow navigation
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new MutationObserver(() => syncFromMutation());
    observer.observe(container, {
      attributes: true,
      attributeFilter: ["data-highlighted"],
      subtree: true,
    });
    const raf = window.requestAnimationFrame(() => syncFromMutation());
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  const updateScrollFades = () => {
    const metrics = listRef.current?.getState();
    if (!metrics) return;
    setShowTopScrollFade(!metrics.isAtStart);
    setShowBottomScrollFade(!metrics.isAtEnd);
  };
  const scrollRef = useLegendListRef(listRef, updateScrollFades);

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative isolate min-h-0 overflow-hidden transition-[height] duration-180 ease-out motion-reduce:transition-none",
        itemKeys.length > 0 ? "flex-initial" : "h-0",
      )}
      style={itemKeys.length > 0 ? { height: listHeight } : undefined}
      onPointerMove={(event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const item = target.closest<HTMLElement>('[data-slot="combobox-item"]');
        if (!item) return;
        if (!item.hasAttribute("data-disabled") && item.getAttribute("aria-disabled") !== "true") {
          activeElementRef.current = item;
          measurePill(item, true);
        } else {
          activeElementRef.current = null;
          measurePill(null, false);
        }
      }}
      onPointerLeave={() => {
        activeElementRef.current = null;
        measurePill(null, false);
      }}
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-0 left-0 z-0 rounded-md bg-foreground/[0.09] motion-reduce:transition-none",
          pill.glide
            ? "transition-[transform,width,height,opacity] duration-150 ease-out"
            : "transition-opacity duration-100 ease-out",
        )}
        style={{
          width: pill.width,
          height: pill.height,
          opacity: pill.visible ? 1 : 0,
          transform: `translate3d(${pill.left}px, ${pill.top}px, 0)`,
        }}
      />
      <ComboboxListVirtualized padded={false} className="relative z-1 size-full min-w-0">
        <LegendList<string>
          ref={scrollRef}
          data={itemKeys}
          extraData={extraData}
          keyExtractor={(modelKey) => modelKey}
          renderItem={renderItem}
          estimatedItemSize={MODEL_LIST_ESTIMATED_ITEM_SIZE}
          drawDistance={480}
          recycleItems
          contentContainerClassName="px-1.5"
          ItemSeparatorComponent={ModelListSeparator}
          onLayout={() => {
            updateScrollFades();
            syncHighlightedPill(false);
          }}
          onScroll={() => {
            updateScrollFades();
            syncHighlightedPill(false);
          }}
          onReady={() => {
            updateScrollFades();
            syncHighlightedPill(false);
          }}
          className={cn(
            "h-full overflow-x-hidden overscroll-y-contain py-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            getVirtualizedScrollFadeClassName({
              top: showTopScrollFade,
              bottom: showBottomScrollFade,
            }),
          )}
        />
      </ComboboxListVirtualized>
    </div>
  );
}

// Capture gives picker shortcuts priority over the composer.
function WindowKeyDownListener({ onKeyDown }: { onKeyDown: (event: KeyboardEvent) => void }) {
  const handleKeyDown = useEffectEvent(onKeyDown);
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- subscribes a capture-phase window keydown listener for the picker's lifetime
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => {
      window.removeEventListener("keydown", listener, true);
    };
  }, []);
  return null;
}

export const ModelPickerContent = memo(function ModelPickerContent(props: {
  environmentId: EnvironmentId | null;
  /** Keeps the open provider tab's catalog fresh for this directory. */
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  terminalOpen: boolean;
  onRequestClose?: () => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  /** The owning popup moves focus here when it opens (its `initialFocus`). */
  searchInputRef: RefObject<HTMLInputElement | null>;
  /** Sits above a docked footer: fills the shared row on narrow and wide screens. */
  docked?: boolean;
  /** Closes the list column, inside the popup's fixed height. */
  listFooter?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const {
    searchInputRef,
    keybindings: providedKeybindings,
    modelOptionsByInstance,
    instanceEntries,
    getModelDisabledReason,
    onInstanceModelChange,
    onToggleModel,
    onRequestClose,
    onOpenProviderSetup,
  } = props;
  const [searchQuery, setSearchQuery] = useState("");
  const modelListRef = useRef<LegendListRef | null>(null);
  const pickerContentRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- publishes this picker's mount to global keydown handlers
  useLayoutEffect(() => registerModelPickerContent(), []);
  const highlightedModelKeyRef = useRef<string | null>(null);
  const { favorites } = useEnvironmentModelPreferences(props.environmentId);
  const activeEntry = props.instanceEntries.find(
    (entry) => entry.instanceId === props.activeInstanceId,
  );
  const activeModel = resolveModelPickerSelectedModel({
    driverKind: activeEntry?.driverKind,
    model: props.model,
    options: modelOptionsByInstance.get(props.activeInstanceId) ?? [],
  });
  const activeModelSlug =
    activeModel?.slug ?? (props.model === ANTIGRAVITY_DEFAULT_MODEL ? "" : props.model);
  const activeModelKey = activeModelSlug
    ? modelPickerModelKey(props.activeInstanceId, activeModelSlug)
    : null;
  const selectedModelKeys = props.selectedModels?.map((selection) => {
    const entry = instanceEntries.find((entry) => entry.instanceId === selection.instanceId);
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return modelPickerModelKey(selection.instanceId, model?.slug ?? selection.model);
  });
  const selectedModelKeySet = new Set(
    selectedModelKeys ?? (activeModelKey ? [activeModelKey] : []),
  );
  const { scanning: workspaceModelsScanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId: props.environmentId,
    gitCwd: props.workspaceCwd ?? null,
    instanceId: undefined,
  });
  const favoritesSet = new Set(favorites.map((fav) => providerModelKey(fav.provider, fav.model)));
  const [expandedLegacyInstances, setExpandedLegacyInstances] = useState(
    () =>
      new Set<ProviderInstanceId>(
        activeModel?.isLegacy &&
          !favoritesSet.has(providerModelKey(props.activeInstanceId, activeModelSlug))
          ? [props.activeInstanceId]
          : [],
      ),
  );
  // The thread's backend opens expanded, so its models show without a click.
  const [expandedSubProviderKeys, setExpandedSubProviderKeys] = useState(
    () =>
      new Set<string>(
        activeModel?.subProvider
          ? [modelPickerSubProviderSectionKey(props.activeInstanceId, activeModel.subProvider)]
          : [],
      ),
  );
  const serverKeybindings = useAtomValue(primaryServerKeybindingsAtom);
  const keybindings = providedKeybindings ?? serverKeybindings;
  const [searchHeight, setSearchHeight] = useState(0);

  const toggleLegacySection = (instanceId: ProviderInstanceId) => {
    setExpandedLegacyInstances((expanded) => {
      const next = new Set(expanded);
      if (next.has(instanceId)) {
        next.delete(instanceId);
      } else {
        next.add(instanceId);
      }
      return next;
    });
  };

  const toggleSubProviderSection = (key: string) => {
    setExpandedSubProviderKeys((expanded) => {
      const next = new Set(expanded);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  const handleModelSelect = (
    modelSlug: string,
    instanceId: ProviderInstanceId,
    additive = false,
  ): string | null => {
    if (getModelDisabledReason?.(instanceId, modelSlug)) {
      return null;
    }
    const options = modelOptionsByInstance.get(instanceId);
    if (!options) {
      return null;
    }
    const entry = instanceEntries.find((candidate) => candidate.instanceId === instanceId);
    if (!entry) {
      return null;
    }
    const resolvedModel = resolveSelectableModel(entry.driverKind, modelSlug, options);
    if (!resolvedModel) return null;
    if (additive && onToggleModel) {
      onToggleModel(instanceId, resolvedModel);
    } else {
      onInstanceModelChange(instanceId, resolvedModel);
    }
    return resolvedModel;
  };

  const modelJumpShortcutContext = {
    terminalFocus: false,
    terminalOpen: props.terminalOpen,
    modelPickerOpen: true,
  } as const;
  const lockedProvider = props.lockedProvider;
  const lockedContinuationGroupKey = props.lockedContinuationGroupKey;
  const canOpenProviderSetup = onOpenProviderSetup !== undefined;

  const entryByInstanceId = new Map(instanceEntries.map((entry) => [entry.instanceId, entry]));
  const matchesLockedProvider = (
    entry: Pick<ProviderInstanceEntry, "driverKind" | "continuationGroupKey">,
  ): boolean => {
    if (lockedProvider === null) return true;
    if (entry.driverKind !== lockedProvider) return false;
    if (!lockedContinuationGroupKey) return true;
    return entry.continuationGroupKey === lockedContinuationGroupKey;
  };

  const flatModels = (() => {
    const out: ModelPickerItem[] = [];
    const seenKeys = new Set<string>();
    for (const [instanceId, models] of modelOptionsByInstance) {
      const entry = entryByInstanceId.get(instanceId);
      if (!entry) {
        continue;
      }
      for (const model of models) {
        const key = modelPickerModelKey(instanceId, model.slug);
        if (
          seenKeys.has(key) ||
          !shouldIncludeModelPickerOption({
            entry,
            option: model,
            activeInstanceId: props.activeInstanceId,
            activeModel: activeModelSlug,
          })
        ) {
          continue;
        }
        seenKeys.add(key);
        out.push({
          slug: model.slug,
          name: model.name,
          ...(model.shortName ? { shortName: model.shortName } : {}),
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          ...(model.badge ? { badge: model.badge } : {}),
          ...(model.isLegacy ? { isLegacy: true } : {}),
          ...(model.isUnavailable ? { isUnavailable: true } : {}),
          instanceId,
          driverKind: entry.driverKind,
          instanceDisplayName: entry.displayName,
          ...(entry.accentColor ? { instanceAccentColor: entry.accentColor } : {}),
          ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
          ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
          ...(entry.continuationGroupKey
            ? { continuationGroupKey: entry.continuationGroupKey }
            : {}),
        });
      }
    }
    return out;
  })();

  const subProvidersByInstance = new Map(
    instanceEntries.flatMap((entry) =>
      entry.snapshot.subProviders?.length
        ? [[entry.instanceId, entry.snapshot.subProviders] as const]
        : [],
    ),
  );
  const isSearching = searchQuery.trim().length > 0;
  const savedProviderOrder = useProviderPickerOrder(props.environmentId);
  const pickerEntries = orderProviderEntries(
    instanceEntries.filter(
      (entry) =>
        isProviderInstancePickerVisible(entry) &&
        (isProviderInstancePickerReady(entry) || entry.instanceId === props.activeInstanceId) &&
        matchesLockedProvider(entry),
    ),
    savedProviderOrder,
  );
  const instanceOrder = pickerEntries.map((entry) => entry.instanceId);
  const pickerInstanceIds = new Set(pickerEntries.map((entry) => entry.instanceId));
  const keyOfModel = (model: ModelPickerItem) => modelPickerModelKey(model.instanceId, model.slug);

  const searchResults = (() => {
    if (!isSearching) return null;
    const candidates =
      lockedProvider !== null ? flatModels.filter((m) => matchesLockedProvider(m)) : flatModels;
    return rankModelPickerSearch(candidates, searchQuery, (model) => ({
      name: model.name,
      slug: model.slug,
      ...(model.shortName ? { shortName: model.shortName } : {}),
      ...(model.subProvider ? { subProvider: model.subProvider } : {}),
      driverKind: model.driverKind,
      providerDisplayName: model.instanceDisplayName,
      isFavorite: favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
    }));
  })();

  type LegacySectionInfo = {
    key: string;
    isExpanded: boolean;
  };
  type SubProviderSectionInfo = {
    key: string;
    name: string;
    unavailableReason: string | undefined;
    models: ReadonlyArray<ModelPickerItem>;
    isExpanded: boolean;
  };

  const legacySectionByKey = new Map<string, LegacySectionInfo>();
  const subProviderSectionByKey = new Map<string, SubProviderSectionInfo>();
  const sectionLabelBeforeKeys = new Map<string, SectionDividerHeader>();
  const badgedInstanceIds = new Set(
    instanceEntries
      .filter((entry) => shouldShowInstanceBadge(entry, instanceEntries))
      .map((entry) => entry.instanceId),
  );

  const unifiedList = (() => {
    if (searchResults !== null) {
      return {
        itemKeys: searchResults.map(keyOfModel),
        visibleModels: searchResults,
        hasFavoritesGroup: false,
      };
    }

    const groups: Array<{
      header: SectionDividerHeader;
      itemKeys: string[];
      visibleModels: ModelPickerItem[];
    }> = [];
    const favoriteModels = sortProviderModelItems(
      flatModels.filter(
        (model) =>
          pickerInstanceIds.has(model.instanceId) &&
          favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
      ),
      {
        favoriteModelKeys: favoritesSet,
        groupFavorites: false,
        instanceOrder,
      },
    );
    const favoritedModelKeys = new Set(favoriteModels.map(keyOfModel));
    if (favoriteModels.length > 0) {
      groups.push({
        header: { label: gt("Favorites") },
        itemKeys: favoriteModels.map(keyOfModel),
        visibleModels: favoriteModels,
      });
    }

    for (const entry of pickerEntries) {
      const entryModels = sortProviderModelItems(
        flatModels.filter(
          (model) =>
            model.instanceId === entry.instanceId && !favoritedModelKeys.has(keyOfModel(model)),
        ),
        {
          favoriteModelKeys: favoritesSet,
          groupFavorites: false,
          instanceOrder: [],
        },
      );
      if (entryModels.length === 0) continue;

      const header: SectionDividerHeader = {
        label: entry.displayName,
        entry,
        showBadge: badgedInstanceIds.has(entry.instanceId),
      };

      const subProviders = subProvidersByInstance.get(entry.instanceId);
      if (subProviders) {
        const { ungrouped, groups: subGroups } = groupModelsBySubProvider(
          entryModels,
          subProviders,
          (model) => model.subProvider,
        );
        const itemKeys: string[] = ungrouped.map(keyOfModel);
        const visible: ModelPickerItem[] = [...ungrouped];
        for (const { subProvider, models } of subGroups) {
          const key = modelPickerSubProviderSectionKey(entry.instanceId, subProvider.name);
          const isExpanded = expandedSubProviderKeys.has(key);
          subProviderSectionByKey.set(key, {
            key,
            name: subProvider.name,
            unavailableReason: subProvider.unavailableReason,
            models,
            isExpanded,
          });
          itemKeys.push(key);
          if (isExpanded) {
            itemKeys.push(...models.map(keyOfModel));
            visible.push(...models);
          }
        }
        if (itemKeys.length > 0) {
          groups.push({ header, itemKeys, visibleModels: visible });
        }
        continue;
      }

      const currentModels: ModelPickerItem[] = [];
      const legacyModels: ModelPickerItem[] = [];
      for (const model of entryModels) {
        (model.isLegacy ? legacyModels : currentModels).push(model);
      }
      if (legacyModels.length > 0) {
        const key = modelPickerLegacySectionKey(entry.instanceId);
        const isExpanded = expandedLegacyInstances.has(entry.instanceId);
        legacySectionByKey.set(key, { key, isExpanded });
        const shownModels = isExpanded ? [...currentModels, ...legacyModels] : currentModels;
        groups.push({
          header,
          itemKeys: [...shownModels.map(keyOfModel), key],
          visibleModels: shownModels,
        });
      } else {
        groups.push({
          header,
          itemKeys: currentModels.map(keyOfModel),
          visibleModels: currentModels,
        });
      }
    }

    const itemKeys: string[] = [];
    const visibleModels: ModelPickerItem[] = [];
    for (const group of groups) {
      const firstKey = group.itemKeys[0];
      if (groups.length > 1 && firstKey) {
        sectionLabelBeforeKeys.set(firstKey, group.header);
      }
      itemKeys.push(...group.itemKeys);
      visibleModels.push(...group.visibleModels);
    }

    return {
      itemKeys,
      visibleModels,
      hasFavoritesGroup: favoriteModels.length > 0,
    };
  })();

  const visibleModels = unifiedList.visibleModels;
  const filteredItemKeys = unifiedList.itemKeys;
  // Always show the bare provider logo on each row since the popup has no provider tab bar.
  const showRowProviderIcons = true;

  const providerSetupEntries =
    !isSearching && canOpenProviderSetup
      ? instanceEntries.filter(
          (entry) =>
            matchesLockedProvider(entry) &&
            shouldOfferModelPickerSetup(entry, modelOptionsByInstance.get(entry.instanceId) ?? []),
        )
      : [];

  const updateRequiredNotices = instanceEntries.flatMap((entry) => {
    const shown = isSearching
      ? matchesLockedProvider(entry)
      : pickerInstanceIds.has(entry.instanceId);
    const notice = shown
      ? formatProviderUpdateRequiredNotice(entry.snapshot, searchQuery, messages, locale)
      : null;
    return notice
      ? [
          {
            instanceId: entry.instanceId,
            notice,
            canUpdateInSettings: !providerUpdateChannelLags(entry.snapshot, searchQuery),
          },
        ]
      : [];
  });

  const modelJumpModelKeys = visibleModels
    .filter((model) => !getModelDisabledReason?.(model.instanceId, model.slug))
    .slice(0, MODEL_PICKER_JUMP_KEYBINDING_COMMANDS.length)
    .map(keyOfModel);
  const allItemKeys = ((): string[] => [
    ...flatModels.map(keyOfModel),
    ...new Set(
      flatModels
        .filter((model) => model.isLegacy)
        .map((model) => modelPickerLegacySectionKey(model.instanceId)),
    ),
    ...[...subProvidersByInstance].flatMap(([instanceId, subProviders]) =>
      subProviders.map((subProvider) =>
        modelPickerSubProviderSectionKey(instanceId, subProvider.name),
      ),
    ),
  ])();
  const filteredModelByKey = ((): ReadonlyMap<string, ModelPickerItem> =>
    new Map(visibleModels.map((model) => [keyOfModel(model), model] as const)))();
  const estimatedListHeight = (() => {
    if (filteredItemKeys.length === 0) return 0;
    let total = MODEL_LIST_VERTICAL_PADDING_PX;
    for (const [index, key] of filteredItemKeys.entries()) {
      if (index > 0) total += MODEL_LIST_SEPARATOR_HEIGHT_PX;
      if (sectionLabelBeforeKeys.has(key)) total += MODEL_LIST_DIVIDER_HEIGHT_PX;
      total += subProviderSectionByKey.has(key)
        ? MODEL_SUBPROVIDER_ROW_HEIGHT_PX
        : MODEL_LIST_ESTIMATED_ITEM_SIZE;
    }
    return Math.min(total, MODEL_LIST_MAX_HEIGHT_PX);
  })();

  const modelListExtraData = {
    badgedInstanceIds,
    favoritesSet,
    activeModelKey,
    selectedModelKeySet,
    sectionLabelBeforeKeys,
    showRowProviderIcons,
  };

  const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      isCommandPaletteOpen()
    ) {
      return;
    }

    const command = resolveShortcutCommand(event, keybindings, {
      platform: navigator.platform,
      context: modelJumpShortcutContext,
    });
    const jumpIndex = modelPickerJumpIndexFromCommand(command ?? "");
    if (jumpIndex === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const targetModelKey = modelJumpModelKeys[jumpIndex];
    if (!targetModelKey) {
      return;
    }
    const model = parseModelPickerModelKey(targetModelKey);
    if (!model) {
      return;
    }
    const selectedSlug = handleModelSelect(model.slug, model.instanceId);
    if (selectedSlug === null) return;
    const name = flatModels.find(
      (item) => item.slug === selectedSlug && item.instanceId === model.instanceId,
    )?.name;
    announce(gt("Model: {name}", { name: name ?? selectedSlug }), "model-picker");
  };

  return (
    <>
      <WindowKeyDownListener onKeyDown={onWindowKeyDown} />
      <div
        ref={pickerContentRef}
        className={cn(
          "relative flex w-screen flex-col overflow-hidden",
          props.docked ? "max-w-100 max-sm:w-full max-sm:max-w-none" : "max-h-86.5 max-w-88",
        )}
        style={isSearching && searchHeight > 0 ? { minHeight: searchHeight } : undefined}
        data-model-picker-content="true"
      >
        <Combobox<string, boolean>
          inline
          items={allItemKeys}
          filteredItems={filteredItemKeys}
          filter={null}
          autoHighlight
          open
          virtualized
          multiple={onToggleModel !== undefined}
          value={onToggleModel ? [...selectedModelKeySet] : activeModelKey}
          onItemHighlighted={(modelKey, eventDetails) => {
            highlightedModelKeyRef.current = typeof modelKey === "string" ? modelKey : null;
            if (eventDetails.reason === "keyboard" && eventDetails.index >= 0) {
              void modelListRef.current?.scrollIndexIntoView?.({
                index: eventDetails.index,
                animated: false,
              });
            }
          }}
          onValueChange={(value, details) => {
            const modelKey = Array.isArray(value)
              ? (value.find((key) => !selectedModelKeySet.has(key)) ??
                [...selectedModelKeySet].find((key) => !value.includes(key)))
              : value;
            if (typeof modelKey !== "string") {
              return;
            }
            const legacyInstanceId = parseModelPickerLegacySectionKey(modelKey);
            if (legacyInstanceId) {
              toggleLegacySection(legacyInstanceId);
              return;
            }
            if (subProviderSectionByKey.has(modelKey)) {
              toggleSubProviderSection(modelKey);
              return;
            }
            const model = parseModelPickerModelKey(modelKey);
            if (model) {
              handleModelSelect(
                model.slug,
                model.instanceId,
                "shiftKey" in details.event && details.event.shiftKey === true,
              );
            }
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ComboboxSearchInput
              variant="header"
              ref={searchInputRef}
              placeholder={gt("Search models...")}
              value={searchQuery}
              onChange={(e) => {
                if (!isSearching) setSearchHeight(pickerContentRef.current?.offsetHeight ?? 0);
                setSearchQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  (e as typeof e & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
                  e.stopPropagation();
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onRequestClose?.();
                  return;
                }
                if (e.key === "Enter" && highlightedModelKeyRef.current) {
                  (e as typeof e & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
                  e.preventDefault();
                  e.stopPropagation();
                  const legacyInstanceId = parseModelPickerLegacySectionKey(
                    highlightedModelKeyRef.current,
                  );
                  if (legacyInstanceId) {
                    toggleLegacySection(legacyInstanceId);
                    return;
                  }
                  if (subProviderSectionByKey.has(highlightedModelKeyRef.current)) {
                    toggleSubProviderSection(highlightedModelKeyRef.current);
                    return;
                  }
                  const model = parseModelPickerModelKey(highlightedModelKeyRef.current);
                  if (model) {
                    handleModelSelect(model.slug, model.instanceId, e.shiftKey);
                  }
                  return;
                }
                e.stopPropagation();
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            />

            <ModelPickerList
              listRef={modelListRef}
              itemKeys={filteredItemKeys}
              extraData={modelListExtraData}
              listHeight={estimatedListHeight}
              renderItem={({ item: modelKey, index }) => {
                const sectionHeader = sectionLabelBeforeKeys.get(modelKey);
                const withDivider = (node: ReactNode) =>
                  sectionHeader ? (
                    <div className="flex flex-col">
                      <ModelGroupDivider header={sectionHeader} />
                      {node}
                    </div>
                  ) : (
                    node
                  );

                const legacySection = legacySectionByKey.get(modelKey);
                if (legacySection) {
                  return withDivider(
                    <ComboboxItem
                      hideIndicator
                      appearance="picker"
                      index={index}
                      value={modelKey}
                      aria-expanded={legacySection.isExpanded}
                      className="group w-full cursor-default"
                    >
                      <span className="text-sm leading-snug text-muted-foreground group-hover:text-foreground group-data-highlighted:text-foreground">
                        {legacySection.isExpanded
                          ? gt("Show less", { $context: "collapses the list of older models" })
                          : gt("Show more", { $context: "expands the list of older models" })}
                      </span>
                    </ComboboxItem>,
                  );
                }
                const subProviderSection = subProviderSectionByKey.get(modelKey);
                if (subProviderSection) {
                  const unavailable = subProviderSection.unavailableReason !== undefined;
                  return withDivider(
                    <ComboboxItem
                      hideIndicator
                      appearance="picker"
                      index={index}
                      value={modelKey}
                      disabled={unavailable}
                      aria-expanded={unavailable ? undefined : subProviderSection.isExpanded}
                      className="group w-full cursor-default"
                    >
                      <div className="min-w-0 flex-1 text-left">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="min-w-0 truncate text-sm font-normal leading-snug">
                            {subProviderSection.name}
                          </div>
                          {unavailable ? (
                            <Badge variant="outline" size="sm">
                              {gt("Unavailable", { $context: "backend cannot be used right now" })}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="mt-1 text-xs font-normal leading-snug text-muted-foreground">
                          {subProviderSection.unavailableReason ??
                            gt("{count, plural, one {{count} model} other {{count} models}}", {
                              count: subProviderSection.models.length,
                            })}
                        </div>
                      </div>
                      {unavailable ? null : (
                        <ChevronRightIcon
                          className={cn(
                            "size-4 shrink-0 transition-transform",
                            subProviderSection.isExpanded && "rotate-90",
                          )}
                        />
                      )}
                    </ComboboxItem>,
                  );
                }
                const model = filteredModelByKey.get(modelKey);
                if (!model) {
                  return null;
                }
                const disabledReason =
                  getModelDisabledReason?.(model.instanceId, model.slug) ?? null;
                return withDivider(
                  <ModelListRow
                    key={modelKey}
                    index={index}
                    slug={model.slug}
                    name={model.name}
                    subProvider={model.subProvider}
                    instanceId={model.instanceId}
                    driverKind={model.driverKind}
                    providerDisplayName={model.instanceDisplayName}
                    providerAccentColor={model.instanceAccentColor}
                    acpRegistryAgentId={model.acpRegistryAgentId}
                    acpRegistryIconUrl={model.acpRegistryIconUrl}
                    isSelected={
                      selectedModelKeys !== undefined
                        ? selectedModelKeySet.has(modelKey)
                        : modelKey === activeModelKey
                    }
                    showInstanceBadge={badgedInstanceIds.has(model.instanceId)}
                    showProviderIcon={showRowProviderIcons}
                    showNewBadge={model.badge === "new"}
                    unavailable={model.isUnavailable === true}
                    disabledReason={disabledReason}
                  />,
                );
              }}
            />
            <ModelPickerProviderNotices
              setupEntries={providerSetupEntries}
              updateRequiredNotices={updateRequiredNotices}
              emptyLabel={
                workspaceModelsScanning ? gt("Searching project models...") : gt("No models found")
              }
              onRequestClose={onRequestClose}
              onOpenProviderSetup={onOpenProviderSetup}
            />
            {props.listFooter}
          </div>
        </Combobox>
      </div>
    </>
  );
});
