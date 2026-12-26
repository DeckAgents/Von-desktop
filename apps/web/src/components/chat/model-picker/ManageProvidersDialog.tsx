import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProviderModel,
} from "@von/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, CommandIcon, GripVerticalIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  useEnvironmentModelPreferences,
  useUpdateEnvironmentModelPreferences,
} from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { sortModelsForProviderInstance } from "../../../models/modelOrdering";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../../models/providerInstances";
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Kbd } from "../../ui/kbd";
import { Switch } from "../../ui/switch";
import { getDisplayModelName } from "./providerIconUtils";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  orderProviderEntries,
  saveProviderPickerOrder,
  useProviderPickerOrder,
} from "./providerOrderStore";

const NO_MODELS: ReadonlyArray<string> = [];

function listProviderModels(entry: ProviderInstanceEntry): ReadonlyArray<ServerProviderModel> {
  return entry.snapshot.models.filter(
    (model) => !(entry.driverKind === "antigravity" && model.slug === ANTIGRAVITY_DEFAULT_MODEL),
  );
}

function SortableModelRow(props: {
  readonly model: ServerProviderModel;
  readonly visible: boolean;
  readonly dragDisabled: boolean;
  readonly onToggle: (slug: string, visible: boolean) => void;
}) {
  const gt = useGT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.model.slug,
    disabled: props.dragDisabled,
  });
  const displayName = getDisplayModelName({
    slug: props.model.slug,
    name: props.model.name,
    ...(props.model.subProvider ? { subProvider: props.model.subProvider } : {}),
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={cn(
        "group/model relative ml-2 flex items-center gap-2 rounded-md py-1.5 pr-1.5 pl-2 transition-colors duration-120 before:absolute before:inset-y-0 before:-left-9.5 before:w-9.5",
        isDragging
          ? "z-20 bg-background shadow-md ring-1 ring-foreground/12"
          : "hover:bg-foreground/[0.045]",
        !props.visible && !isDragging && "opacity-45",
      )}
    >
      <button
        type="button"
        aria-label={gt("Reorder {model}", { model: displayName })}
        disabled={props.dragDisabled}
        className={cn(
          "absolute -left-9.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-opacity duration-120 focus-visible:bg-foreground/[0.08] focus-visible:opacity-100",
          props.dragDisabled
            ? "cursor-default opacity-0"
            : "cursor-grab opacity-0 group-hover/model:opacity-55 hover:!opacity-100 active:cursor-grabbing",
        )}
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon className="size-3.5" aria-hidden="true" />
      </button>
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-sm leading-snug",
          props.visible ? "text-foreground/75" : "text-muted-foreground/60",
        )}
      >
        {displayName}
      </span>
      <Switch
        size="sm"
        tone="neutral"
        checked={props.visible}
        disabled={props.model.isCustom}
        aria-label={
          props.visible
            ? gt("Hide {model}", { model: displayName })
            : gt("Show {model}", { model: displayName })
        }
        onCheckedChange={(checked) => {
          props.onToggle(props.model.slug, checked);
        }}
      />
    </div>
  );
}

function SortableProviderCard(props: {
  readonly entry: ProviderInstanceEntry;
  readonly showBadge: boolean;
  readonly expanded: boolean;
  readonly query: string;
  readonly hiddenModels: ReadonlyArray<string>;
  readonly modelOrder: ReadonlyArray<string>;
  readonly onToggleExpanded: () => void;
  readonly onToggleModel: (slug: string, visible: boolean) => void;
  readonly onModelOrderChange: (nextOrder: ReadonlyArray<string>) => void;
  readonly dragDisabled: boolean;
}) {
  const gt = useGT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.entry.instanceId,
    disabled: props.dragDisabled,
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [pendingOrder, setPendingOrder] = useState<ReadonlyArray<string> | null>(null);
  if (
    pendingOrder !== null &&
    pendingOrder.length === props.modelOrder.length &&
    pendingOrder.every((slug, index) => slug === props.modelOrder[index])
  ) {
    setPendingOrder(null);
  }
  const hiddenSet = new Set(props.hiddenModels);
  const allModels = listProviderModels(props.entry);
  const effectiveOrder = pendingOrder ?? props.modelOrder;
  const orderedModels = sortModelsForProviderInstance(allModels, {
    modelOrder: effectiveOrder,
  });
  const normalizedQuery = props.query.trim().toLowerCase();
  const filteredModels = normalizedQuery
    ? orderedModels.filter((model) => {
        const displayName = getDisplayModelName({
          slug: model.slug,
          name: model.name,
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
        }).toLowerCase();
        return (
          displayName.includes(normalizedQuery) ||
          model.slug.toLowerCase().includes(normalizedQuery)
        );
      })
    : orderedModels;

  const isVisibleModel = (model: ServerProviderModel) =>
    model.isCustom || !hiddenSet.has(model.slug);
  const visibleCount = orderedModels.filter(isVisibleModel).length;
  const isExpanded = props.expanded || normalizedQuery.length > 0;
  const modelDragDisabled = normalizedQuery.length > 0;

  const handleModelDragEnd = (event: DragEndEvent) => {
    if (event.over === null || event.active.id === event.over.id) return;
    const currentSlugs = orderedModels.map((model) => model.slug);
    const oldIndex = currentSlugs.indexOf(String(event.active.id));
    const newIndex = currentSlugs.indexOf(String(event.over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const nextOrder = arrayMove(currentSlugs, oldIndex, newIndex);
    setPendingOrder(nextOrder);
    props.onModelOrderChange(nextOrder);
  };

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={cn(
        "relative rounded-lg transition-shadow duration-150",
        isDragging && "z-30 bg-background shadow-xl ring-1 ring-foreground/15",
      )}
    >
      <div
        className={cn(
          "group/provider flex items-center gap-1.5 rounded-lg px-1.5 py-1.5 transition-colors duration-120",
          isDragging ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]",
        )}
      >
        <button
          type="button"
          aria-label={gt("Reorder {provider}", { provider: props.entry.displayName })}
          disabled={props.dragDisabled}
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-opacity duration-120 focus-visible:bg-foreground/[0.08] focus-visible:opacity-100",
            props.dragDisabled
              ? "cursor-default opacity-0"
              : "cursor-grab opacity-35 group-hover/provider:opacity-80 hover:!opacity-100 active:cursor-grabbing",
          )}
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={props.onToggleExpanded}
          className="flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-md py-0.5 text-left outline-none focus-visible:bg-foreground/[0.05]"
        >
          <ProviderInstanceIcon
            instanceId={props.entry.instanceId}
            driverKind={props.entry.driverKind}
            displayName={props.entry.displayName}
            accentColor={props.entry.accentColor}
            acpRegistryAgentId={props.entry.acpRegistryAgentId}
            acpRegistryIconUrl={props.entry.acpRegistryIconUrl}
            showBadge={props.showBadge}
            className="size-4 shrink-0"
            iconClassName="size-4"
            indicatorBackground="var(--popover)"
            badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
          />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
            {props.entry.displayName}
          </span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground/60">
            {visibleCount}/{orderedModels.length}
          </span>
          <ChevronDownIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/55 transition-transform duration-150",
              isExpanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        </button>
      </div>

      {isExpanded && filteredModels.length > 0 ? (
        <div className="mt-1 ms-9 flex flex-col gap-0.5 border-s border-border/80 pb-0.5">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
            onDragEnd={handleModelDragEnd}
          >
            <SortableContext
              items={filteredModels.map((model) => model.slug)}
              strategy={verticalListSortingStrategy}
            >
              {filteredModels.map((model) => (
                <SortableModelRow
                  key={model.slug}
                  model={model}
                  visible={isVisibleModel(model)}
                  dragDisabled={modelDragDisabled}
                  onToggle={props.onToggleModel}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>
      ) : null}
    </div>
  );
}

export function ManageProvidersDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<ProviderInstanceId>>(() => new Set());
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- focuses the search input on Cmd/Ctrl+/ while the dialog is open
  useEffect(() => {
    if (!props.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "/") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.open]);
  const { providerModelPreferences } = useEnvironmentModelPreferences(props.environmentId);
  const updateModelPreferences = useUpdateEnvironmentModelPreferences(props.environmentId);
  const savedProviderOrder = useProviderPickerOrder(props.environmentId);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const visibleEntries = orderProviderEntries(
    props.instanceEntries.filter(
      (entry) => isProviderInstancePickerVisible(entry) && isProviderInstancePickerReady(entry),
    ),
    savedProviderOrder,
  );
  const normalizedQuery = query.trim().toLowerCase();
  const displayedEntries = normalizedQuery
    ? visibleEntries.filter((entry) => {
        if (entry.displayName.toLowerCase().includes(normalizedQuery)) return true;
        return listProviderModels(entry).some((model) => {
          const displayName = getDisplayModelName({
            slug: model.slug,
            name: model.name,
            ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          }).toLowerCase();
          return (
            displayName.includes(normalizedQuery) ||
            model.slug.toLowerCase().includes(normalizedQuery)
          );
        });
      })
    : visibleEntries;
  const totalModels = visibleEntries.reduce(
    (sum, entry) => sum + listProviderModels(entry).length,
    0,
  );
  const defaultExpanded = visibleEntries.length <= 2 && totalModels <= 16;

  const toggleExpanded = (instanceId: ProviderInstanceId) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(instanceId)) {
        next.delete(instanceId);
      } else {
        next.add(instanceId);
      }
      return next;
    });
  };

  const handleProviderDragEnd = (event: DragEndEvent) => {
    if (event.over === null || event.active.id === event.over.id) return;
    const ids = visibleEntries.map((entry) => entry.instanceId);
    const oldIndex = ids.indexOf(event.active.id as ProviderInstanceId);
    const newIndex = ids.indexOf(event.over.id as ProviderInstanceId);
    if (oldIndex < 0 || newIndex < 0) return;
    saveProviderPickerOrder(props.environmentId, arrayMove(ids, oldIndex, newIndex));
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) setQuery("");
        props.onOpenChange(open);
      }}
    >
      <DialogPopup className="max-w-md overflow-hidden" showCloseButton={false}>
        <div className="flex items-center justify-between px-4 pt-4 pb-2.5">
          <DialogTitle
            render={
              <h2 className="text-sm font-semibold leading-none tracking-tight text-foreground" />
            }
          >
            {gt("Manage providers")}
          </DialogTitle>
          <DialogClose
            aria-label={gt("Close")}
            render={
              <button
                type="button"
                className="flex size-7 cursor-default items-center justify-center rounded-md text-muted-foreground/70 outline-none transition-colors duration-120 hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-1 focus-visible:ring-foreground/25 focus-visible:ring-inset"
              />
            }
          >
            <XIcon className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>

        {totalModels > 6 ? (
          <div className="px-4 pb-2.5">
            <label className="manage-search-inner flex h-10 shrink-0 cursor-text items-center gap-2.5 rounded-xl px-3 transition-[border-color,box-shadow] duration-150 focus-within:border-foreground/22">
              <SearchIcon
                className="size-4 shrink-0 text-foreground/75"
                strokeWidth={1.9}
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={gt("Search models...")}
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground/55"
              />
              {query.length > 0 ? (
                <button
                  type="button"
                  aria-label={gt("Clear search")}
                  onClick={() => setQuery("")}
                  className="flex size-5 shrink-0 cursor-default items-center justify-center rounded-md text-muted-foreground/70 hover:bg-foreground/[0.06] hover:text-foreground"
                >
                  <XIcon className="size-3.5" aria-hidden="true" />
                </button>
              ) : (
                <span
                  className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground/75"
                  aria-hidden="true"
                >
                  <Kbd>
                    <CommandIcon className="size-3" aria-hidden="true" />
                  </Kbd>
                  <span>+</span>
                  <Kbd>/</Kbd>
                </span>
              )}
            </label>
          </div>
        ) : null}

        <div className="max-h-96 overflow-y-auto overscroll-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="pt-1.5 pr-7 pb-5 pl-2">
            {displayedEntries.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {gt("No matching models")}
              </p>
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[restrictToVerticalAxis, restrictToParentElement]}
                onDragEnd={handleProviderDragEnd}
              >
                <SortableContext
                  items={displayedEntries.map((entry) => entry.instanceId)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="flex flex-col gap-4">
                    {displayedEntries.map((entry) => {
                      const prefs = providerModelPreferences?.[entry.instanceId];
                      const isExpanded = defaultExpanded
                        ? !expandedIds.has(entry.instanceId)
                        : expandedIds.has(entry.instanceId);
                      return (
                        <SortableProviderCard
                          key={entry.instanceId}
                          entry={entry}
                          showBadge={shouldShowInstanceBadge(entry, props.instanceEntries)}
                          expanded={isExpanded}
                          query={query}
                          hiddenModels={prefs?.hiddenModels ?? NO_MODELS}
                          modelOrder={prefs?.modelOrder ?? NO_MODELS}
                          dragDisabled={normalizedQuery.length > 0}
                          onToggleExpanded={() => toggleExpanded(entry.instanceId)}
                          onToggleModel={(slug, visible) => {
                            void updateModelPreferences({
                              setModelsHidden: [
                                { provider: entry.instanceId, model: slug, hidden: !visible },
                              ],
                            });
                          }}
                          onModelOrderChange={(nextOrder) => {
                            void updateModelPreferences({
                              setProviderModelOrder: {
                                provider: entry.instanceId,
                                modelOrder: nextOrder,
                              },
                            });
                          }}
                        />
                      );
                    })}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
