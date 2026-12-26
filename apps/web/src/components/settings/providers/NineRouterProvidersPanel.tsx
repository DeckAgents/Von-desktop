import {
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  UnplugIcon,
  XIcon,
} from "lucide-react";

import { ensureLocalApi } from "../../../localApi";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { ScrollArea } from "../../ui/scroll-area";
import { SlidingHoverContainer } from "../../ui/sliding-hover-highlight";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { SettingsGroup } from "../layout/SettingsGroup";
import { SettingsSection } from "../layout/settingsLayout";
import { useSearchableSetting } from "../layout/settingsSearch";
import {
  NineRouterConnectPanel,
  needsLocalBaseUrl,
  openExternalUrl,
  primaryAuthMode,
  type NineRouterPrimaryAuthMode,
} from "./NineRouterConnectPanel";
import { NineRouterCustomNodeDialog } from "./NineRouterCustomNodeDialog";
import { NineRouterProviderIcon } from "./NineRouterProviderIcon";
import {
  nineRouterApi,
  type NineRouterCatalogProvider,
  type NineRouterConnection,
  type NineRouterNode,
  type NineRouterOAuthSession,
  type NineRouterReconnectHint,
  type NineRouterStatus,
} from "./nineRouterApi";

const POPULAR_PROVIDER_ORDER: readonly string[] = [
  "claude",
  "codex",
  "gemini",
  "opencode",
  "openrouter",
  "openai",
  "anthropic",
  "github",
];

const POPULAR_PROVIDER_INDEX = new Map<string, number>(
  POPULAR_PROVIDER_ORDER.map((id, index) => [id, index]),
);

type SelectedDetail =
  | { readonly kind: "connection"; readonly id: string }
  | { readonly kind: "node"; readonly id: string }
  | {
      readonly kind: "connect";
      readonly provider: NineRouterCatalogProvider;
      readonly connection: NineRouterConnection | null;
      readonly mode: NineRouterPrimaryAuthMode;
    };

export function NineRouterProvidersPanel({
  initialInstanceId,
}: {
  readonly initialInstanceId?: string | undefined;
} = {}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [status, setStatus] = useState<NineRouterStatus | null>(null);
  const [providers, setProviders] = useState<ReadonlyArray<NineRouterCatalogProvider>>([]);
  const [connections, setConnections] = useState<ReadonlyArray<NineRouterConnection>>([]);
  const [nodes, setNodes] = useState<ReadonlyArray<NineRouterNode>>([]);
  const [reconnectHints, setReconnectHints] = useState<ReadonlyArray<NineRouterReconnectHint>>([]);
  const [modelsByGroup, setModelsByGroup] = useState<Record<string, ReadonlyArray<string>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const [activeListIndex, setActiveListIndex] = useState<number>(-1);
  const [selectedDetail, setSelectedDetail] = useState<SelectedDetail | null>(null);
  const appliedInitialRef = useRef<string | null>(null);
  const [navDirection, setNavDirection] = useState<"none" | "forward" | "back">("none");
  const [customDialogOpen, setCustomDialogOpen] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [refreshingModelsId, setRefreshingModelsId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [oauthSession, setOauthSession] = useState<NineRouterOAuthSession | null>(null);
  const [oauthStarting, setOauthStarting] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeOAuthRef = useRef<{ provider: string; sessionId: string } | null>(null);
  const listViewportRef = useRef<HTMLDivElement | null>(null);

  const stopOAuthPolling = () => {
    if (pollRef.current) {
      clearTimeout(pollRef.current);
      pollRef.current = null;
    }
  };

  const cancelActiveOAuth = () => {
    stopOAuthPolling();
    const active = activeOAuthRef.current;
    activeOAuthRef.current = null;
    if (active) {
      void nineRouterApi.cancelOAuth(active.provider, active.sessionId).catch(() => {});
    }
    setOauthSession(null);
    setOauthStarting(false);
    setOauthError(null);
  };

  // oxlint-disable-next-line deckcode/no-manual-memo -- stable loader reused by mount effect and actions
  const loadAll = useCallback(
    async (forceRefresh = false) => {
      if (!forceRefresh) setLoading(true);
      setError(null);
      try {
        const [nextStatus, catalog, provData, nodeData, modelsData] = await Promise.all([
          nineRouterApi.getStatus(),
          nineRouterApi.getCatalog(forceRefresh),
          nineRouterApi.getProviders(),
          nineRouterApi.getNodes(),
          nineRouterApi.getModels({ refresh: true }).catch(() => ({
            object: "list" as const,
            data: [],
            models: [],
            groups: [],
          })),
        ]);
        setStatus(nextStatus);
        setProviders(catalog.providers);
        const nextConnections = provData.connections ?? [];
        const nextNodes = nodeData.nodes ?? [];
        setConnections(nextConnections);
        setReconnectHints(provData.reconnectHints ?? nextStatus.reconnectHints ?? []);
        setNodes(nextNodes);

        const grouped: Record<string, ReadonlyArray<string>> = {};
        for (const group of modelsData.groups ?? []) {
          grouped[group.providerKey] = group.models.map((m) => m.id);
        }
        setModelsByGroup(grouped);

        if (initialInstanceId && appliedInitialRef.current !== initialInstanceId) {
          appliedInitialRef.current = initialInstanceId;
          const normalized = initialInstanceId.startsWith("nr-")
            ? initialInstanceId.slice(3)
            : initialInstanceId;
          const matchingConn = nextConnections.find(
            (c) => c.provider === normalized || c.id === normalized,
          );
          if (matchingConn) {
            setSelectedDetail({ kind: "connection", id: matchingConn.id });
          } else {
            const matchingNode = nextNodes.find((n) => n.id === normalized);
            if (matchingNode) {
              setSelectedDetail({ kind: "node", id: matchingNode.id });
            }
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [initialInstanceId],
  );

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- loads live 9Router catalog and connections when panel mounts
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial catalog load on mount
    void loadAll(false);
    return () => {
      if (pollRef.current) {
        clearTimeout(pollRef.current);
        pollRef.current = null;
      }
      const active = activeOAuthRef.current;
      activeOAuthRef.current = null;
      if (active) {
        void nineRouterApi.cancelOAuth(active.provider, active.sessionId).catch(() => {});
      }
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- pollRef and activeOAuthRef are stable refs
  }, [loadAll]);

  const connectionByProvider = new Map<string, NineRouterConnection>();
  for (const conn of connections) {
    if (!connectionByProvider.has(conn.provider)) connectionByProvider.set(conn.provider, conn);
  }

  const catalogById = new Map<string, NineRouterCatalogProvider>();
  for (const p of providers) catalogById.set(p.id, p);

  const openDetail = (next: SelectedDetail) => {
    setNavDirection("forward");
    setSelectedDetail(next);
  };

  const backToList = () => {
    cancelActiveOAuth();
    setNavDirection("back");
    setSelectedDetail(null);
  };

  const startPollingOAuth = (provider: NineRouterCatalogProvider, sessionId: string) => {
    stopOAuthPolling();
    const tick = async () => {
      if (activeOAuthRef.current?.sessionId !== sessionId) return;
      try {
        const nextStatus = await nineRouterApi.getOAuthStatus(provider.id, sessionId);
        if (activeOAuthRef.current?.sessionId !== sessionId) return;
        setOauthSession(nextStatus);
        if (nextStatus.status === "done") {
          activeOAuthRef.current = null;
          stopOAuthPolling();
          toastManager.add({
            type: "success",
            title: gt("Connected {name}", { name: provider.name }),
          });
          setOauthSession(null);
          setOauthStarting(false);
          setOauthError(null);
          setNavDirection("back");
          setSelectedDetail(null);
          await loadAll(true);
          return;
        }
        if (nextStatus.status === "error" || nextStatus.status === "cancelled") {
          activeOAuthRef.current = null;
          stopOAuthPolling();
          setOauthError(nextStatus.error ?? gt("Sign-in did not complete."));
          return;
        }
      } catch (err) {
        activeOAuthRef.current = null;
        stopOAuthPolling();
        setOauthError(err instanceof Error ? err.message : String(err));
        return;
      }
      pollRef.current = setTimeout(() => void tick(), 1500);
    };
    pollRef.current = setTimeout(() => void tick(), 1500);
  };

  const beginOAuthFlow = async (
    provider: NineRouterCatalogProvider,
    existingConnection: NineRouterConnection | null,
    oauthMeta?: Record<string, string>,
  ) => {
    cancelActiveOAuth();
    setOauthStarting(true);
    setOauthError(null);
    setNavDirection("forward");
    setSelectedDetail({
      kind: "connect",
      provider,
      connection: existingConnection,
      mode: "oauth",
    });
    try {
      const session = await nineRouterApi.startOAuth(provider.id, {
        ...(existingConnection?.id ? { reconnectConnectionId: existingConnection.id } : {}),
        ...(oauthMeta && Object.keys(oauthMeta).length > 0 ? { oauthMeta } : {}),
      });
      setOauthSession(session);
      setOauthStarting(false);
      activeOAuthRef.current = { provider: provider.id, sessionId: session.sessionId };
      const urlToOpen = session.verificationUrl || session.authUrl;
      if (urlToOpen) {
        void openExternalUrl(urlToOpen);
      }
      startPollingOAuth(provider, session.sessionId);
    } catch (err) {
      setOauthStarting(false);
      setOauthError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleManualOAuthComplete = async (provider: NineRouterCatalogProvider, input: string) => {
    const res = await nineRouterApi.completeOAuth(provider.id, {
      ...(oauthSession?.sessionId ? { sessionId: oauthSession.sessionId } : {}),
      input,
    });
    if (res.status === "done") {
      cancelActiveOAuth();
      toastManager.add({
        type: "success",
        title: gt("Connected {name}", { name: provider.name }),
      });
      setNavDirection("back");
      setSelectedDetail(null);
      await loadAll(true);
      return;
    }
    throw new Error(res.error ?? gt("Authorization could not be completed."));
  };

  const connectProvider = (
    provider: NineRouterCatalogProvider,
    existingConnection: NineRouterConnection | null = null,
  ) => {
    const mode = primaryAuthMode(provider);
    if (
      mode === "oauth" &&
      provider.oauthFlow !== "import_token" &&
      provider.id !== "cursor" &&
      provider.id !== "gitlab"
    ) {
      void beginOAuthFlow(provider, existingConnection);
      return;
    }
    if (mode === "none" && !needsLocalBaseUrl(provider)) {
      void (async () => {
        try {
          await nineRouterApi.createProvider({
            ...(existingConnection?.id ? { id: existingConnection.id } : {}),
            provider: provider.id,
            apiKey: "",
            name: existingConnection?.name ?? provider.name,
            allowOverwrite: true,
          });
          toastManager.add({
            type: "success",
            title: gt("Connected {name}", { name: provider.name }),
          });
          setNavDirection("back");
          setSelectedDetail(null);
          await loadAll(true);
        } catch (err) {
          toastManager.add({
            type: "error",
            title: gt("Could not connect {name}", { name: provider.name }),
            description: err instanceof Error ? err.message : String(err),
          });
        }
      })();
      return;
    }
    cancelActiveOAuth();
    setNavDirection("forward");
    setSelectedDetail({
      kind: "connect",
      provider,
      connection: existingConnection,
      mode,
    });
  };

  const handleTest = async (conn: NineRouterConnection) => {
    setTestingId(conn.id);
    try {
      const res = await nineRouterApi.testProvider(conn.id);
      if (res.valid) {
        toastManager.add({
          type: "success",
          title: gt("{name} connection verified", { name: conn.name ?? conn.provider }),
        });
      } else {
        toastManager.add({
          type: "error",
          title: gt("{name} test failed", { name: conn.name ?? conn.provider }),
          description: res.error ?? gt("Credentials rejected."),
        });
      }
      await loadAll(true);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Test failed"),
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleRefreshModels = async (conn: NineRouterConnection) => {
    setRefreshingModelsId(conn.id);
    try {
      const res = await nineRouterApi.getProviderModels(conn.id, true);
      await loadAll(true);
      const count = Array.isArray(res.models) ? res.models.length : 0;
      toastManager.add({
        type: "success",
        title: gt("Refreshed {count} models", { count }),
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Failed to refresh models"),
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRefreshingModelsId(null);
    }
  };

  const handleDeleteConnection = async (conn: NineRouterConnection) => {
    const confirmed = await ensureLocalApi()
      .dialogs.confirm(
        gt("Disconnect {name}? Its saved credential will be removed.", {
          name: conn.name ?? conn.provider,
        }),
        { variant: "destructive" },
      )
      .catch(() => true);
    if (!confirmed) return;
    setDeletingId(conn.id);
    try {
      await nineRouterApi.deleteProvider(conn.id);
      if (selectedDetail?.kind === "connection" && selectedDetail.id === conn.id) {
        backToList();
      }
      toastManager.add({ type: "success", title: gt("Provider disconnected") });
      await loadAll(true);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Failed to disconnect provider"),
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteNode = async (node: NineRouterNode) => {
    const confirmed = await ensureLocalApi()
      .dialogs.confirm(gt("Disconnect {name}?", { name: node.name }), {
        variant: "destructive",
      })
      .catch(() => true);
    if (!confirmed) return;
    setDeletingId(node.id);
    try {
      await nineRouterApi.deleteNode(node.id);
      if (selectedDetail?.kind === "node" && selectedDetail.id === node.id) {
        backToList();
      }
      toastManager.add({ type: "success", title: gt("Custom endpoint removed") });
      await loadAll(true);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Failed to remove endpoint"),
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingId(null);
    }
  };

  const needle = deferredSearch.trim().toLowerCase();
  const matchesQuery = (text: string | null | undefined) =>
    !needle || (text ?? "").toLowerCase().includes(needle);

  const visibleConnections = connections.filter((conn) => {
    if (!needle) return true;
    const cat = catalogById.get(conn.provider);
    return (
      matchesQuery(cat?.name) ||
      matchesQuery(conn.name) ||
      matchesQuery(conn.provider) ||
      matchesQuery(conn.email)
    );
  });

  const visibleNodes = nodes.filter(
    (node) =>
      !needle || matchesQuery(node.name) || matchesQuery(node.prefix) || matchesQuery(node.baseUrl),
  );

  const seenHintProviders = new Set<string>();
  const unmigratedHints = reconnectHints.filter((h) => {
    if (connectionByProvider.has(h.provider) || seenHintProviders.has(h.provider)) return false;
    if (!matchesQuery(h.displayName) && !matchesQuery(h.provider)) return false;
    seenHintProviders.add(h.provider);
    return true;
  });

  const availableProviders = providers.filter((p) => {
    if (connectionByProvider.has(p.id)) return false;
    if (p.hidden && !needle) return false;
    if (!needle) return true;
    return (
      matchesQuery(p.name) ||
      matchesQuery(p.id) ||
      matchesQuery(p.alias) ||
      matchesQuery(p.description)
    );
  });

  const popularProviders = availableProviders
    .filter((p) => POPULAR_PROVIDER_INDEX.has(p.id))
    .toSorted(
      (a, b) =>
        (POPULAR_PROVIDER_INDEX.get(a.id) ?? 999) - (POPULAR_PROVIDER_INDEX.get(b.id) ?? 999),
    );

  const serviceProviders = availableProviders
    .filter((p) => !POPULAR_PROVIDER_INDEX.has(p.id))
    .toSorted((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

  const showCustomEndpointEntry =
    !needle ||
    "custom endpoint openai anthropic compatible".includes(needle) ||
    matchesQuery(gt("Add custom endpoint"));

  const hasConnectedSection = visibleConnections.length > 0 || visibleNodes.length > 0;
  const hasAnyListMatch =
    loading ||
    hasConnectedSection ||
    unmigratedHints.length > 0 ||
    popularProviders.length > 0 ||
    serviceProviders.length > 0 ||
    showCustomEndpointEntry;

  type RowItem =
    | { readonly kind: "connection"; readonly id: string }
    | { readonly kind: "node"; readonly id: string }
    | { readonly kind: "provider"; readonly provider: NineRouterCatalogProvider }
    | { readonly kind: "custom" };
  const rowItems: RowItem[] = [];
  const registerItem = (item: RowItem) => {
    const idx = rowItems.length;
    rowItems.push(item);
    return idx;
  };
  const activateRowItem = (item: RowItem) => {
    if (item.kind === "connection") openDetail({ kind: "connection", id: item.id });
    else if (item.kind === "node") openDetail({ kind: "node", id: item.id });
    else if (item.kind === "provider") connectProvider(item.provider);
    else setCustomDialogOpen(true);
  };
  const clampedActiveIndex =
    activeListIndex >= 0 && activeListIndex < rowItems.length ? activeListIndex : -1;

  const scrollRowIntoView = (index: number) => {
    const row = listViewportRef.current?.querySelector<HTMLElement>(`[data-row-index="${index}"]`);
    row?.scrollIntoView({ block: "nearest" });
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      if (rowItems.length === 0) return;
      event.preventDefault();
      const next = (clampedActiveIndex + 1) % rowItems.length;
      setActiveListIndex(next);
      scrollRowIntoView(next);
    } else if (event.key === "ArrowUp") {
      if (rowItems.length === 0) return;
      event.preventDefault();
      const next = clampedActiveIndex <= 0 ? rowItems.length - 1 : clampedActiveIndex - 1;
      setActiveListIndex(next);
      scrollRowIntoView(next);
    } else if (event.key === "Enter") {
      const target = rowItems[clampedActiveIndex];
      if (target) {
        event.preventDefault();
        activateRowItem(target);
      }
    } else if (event.key === "Escape" && searchQuery) {
      event.preventDefault();
      setSearchQuery("");
      setActiveListIndex(-1);
    }
  };

  const selectedConnection =
    selectedDetail?.kind === "connection"
      ? (connections.find((c) => c.id === selectedDetail.id) ?? null)
      : null;
  const selectedNode =
    selectedDetail?.kind === "node"
      ? (nodes.find((n) => n.id === selectedDetail.id) ?? null)
      : null;
  const inDetailView = selectedDetail !== null;
  const bannerError = error ?? (status?.state === "error" ? status.lastError : null);

  return (
    <>
      <SettingsSection {...searchableSetting("providers")} variant="plain">
        <SettingsGroup
          divided={false}
          className="overflow-hidden rounded-xl border border-border/60 bg-card/90 shadow-sm"
        >
          {inDetailView ? (
            <div
              key={`detail:${selectedDetail.kind}:${selectedDetail.kind === "connect" ? selectedDetail.provider.id : selectedDetail.id}`}
              data-provider-detail
              className="animate-von-drill-right min-w-0"
            >
              <ScrollArea
                scrollFade
                chainVerticalScroll
                className="max-h-[min(44rem,calc(100dvh-10rem))]"
              >
                {selectedDetail.kind === "connect" ? (
                  <NineRouterConnectPanel
                    key={`${selectedDetail.provider.id}:${selectedDetail.mode}`}
                    provider={selectedDetail.provider}
                    existingConnection={selectedDetail.connection}
                    initialMode={selectedDetail.mode}
                    oauthSession={oauthSession}
                    oauthStarting={oauthStarting}
                    oauthError={oauthError}
                    onRetryOAuth={(meta) =>
                      void beginOAuthFlow(selectedDetail.provider, selectedDetail.connection, meta)
                    }
                    onManualOAuthComplete={(input) =>
                      handleManualOAuthComplete(selectedDetail.provider, input)
                    }
                    onCancelOAuth={cancelActiveOAuth}
                    onBack={backToList}
                    onConnected={() => {
                      backToList();
                      void loadAll(true);
                    }}
                  />
                ) : (
                  <div className="space-y-5 p-5 sm:p-6">
                    <Button type="button" size="xs" variant="ghost-muted" onClick={backToList}>
                      <ArrowLeftIcon className="size-3.5" />
                      <T>Back to providers</T>
                    </Button>

                    {selectedConnection ? (
                      (() => {
                        const cat = catalogById.get(selectedConnection.provider);
                        const displayName =
                          cat?.name ?? selectedConnection.name ?? selectedConnection.provider;
                        const alias =
                          cat?.alias ??
                          (typeof selectedConnection.providerSpecificData?.prefix === "string"
                            ? selectedConnection.providerSpecificData.prefix
                            : selectedConnection.provider);
                        const models =
                          modelsByGroup[alias] ?? modelsByGroup[selectedConnection.provider] ?? [];
                        const statusBadge =
                          selectedConnection.email ||
                          selectedConnection.testStatus ||
                          gt("Connected");
                        const isDisconnecting = deletingId === selectedConnection.id;
                        const isTesting = testingId === selectedConnection.id;
                        const isRefreshingModels = refreshingModelsId === selectedConnection.id;
                        return (
                          <div className="space-y-5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <NineRouterProviderIcon
                                  providerId={selectedConnection.provider}
                                  name={displayName}
                                  color={cat?.color}
                                  textIcon={cat?.textIcon}
                                  className="size-6 rounded-md text-3xs"
                                />
                                <div className="min-w-0">
                                  <h3 className="truncate text-base font-semibold text-foreground">
                                    {displayName}
                                  </h3>
                                  <p className="truncate text-xs text-muted-foreground">
                                    {statusBadge}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={isTesting}
                                  onClick={() => void handleTest(selectedConnection)}
                                >
                                  {isTesting ? (
                                    <Spinner size="sm" />
                                  ) : (
                                    <CheckCircle2Icon className="size-3.5" />
                                  )}
                                  <T>Test</T>
                                </Button>
                                {cat ? (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    onClick={() => connectProvider(cat, selectedConnection)}
                                  >
                                    <T>Reconnect</T>
                                  </Button>
                                ) : null}
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost-destructive"
                                  disabled={isDisconnecting}
                                  onClick={() => void handleDeleteConnection(selectedConnection)}
                                >
                                  {isDisconnecting ? (
                                    <Spinner size="sm" />
                                  ) : (
                                    <UnplugIcon aria-hidden />
                                  )}
                                  <T>Disconnect</T>
                                </Button>
                              </div>
                            </div>

                            {selectedConnection.lastError ? (
                              <p
                                role="alert"
                                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                              >
                                {selectedConnection.lastError}
                              </p>
                            ) : null}

                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="text-xs font-medium text-muted-foreground">
                                  {models.length > 0
                                    ? gt("{count} models", { count: models.length })
                                    : gt("Models")}
                                </h4>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost-muted"
                                  disabled={isRefreshingModels}
                                  onClick={() => void handleRefreshModels(selectedConnection)}
                                >
                                  <RefreshCwIcon
                                    className={cn("size-3.5", isRefreshingModels && "animate-spin")}
                                  />
                                  <T>Refresh models</T>
                                </Button>
                              </div>
                              {models.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {models.map((modelId) => (
                                    <span
                                      key={modelId}
                                      className="rounded border border-border/60 bg-muted/50 px-2 py-0.5 font-mono text-2xs text-foreground"
                                    >
                                      {modelId}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-xs text-muted-foreground">
                                  <T>No models reported yet.</T>
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })()
                    ) : selectedNode ? (
                      <div className="space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <NineRouterProviderIcon
                              providerId={
                                selectedNode.type === "anthropic-compatible"
                                  ? "anthropic"
                                  : "openai"
                              }
                              name={selectedNode.name}
                              className="size-6 rounded-md text-3xs"
                            />
                            <div className="min-w-0">
                              <h3 className="truncate text-base font-semibold text-foreground">
                                {selectedNode.name}
                              </h3>
                              <p className="truncate text-xs text-muted-foreground">
                                {selectedNode.baseUrl}
                              </p>
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost-destructive"
                            disabled={deletingId === selectedNode.id}
                            onClick={() => void handleDeleteNode(selectedNode)}
                          >
                            {deletingId === selectedNode.id ? (
                              <Spinner size="sm" />
                            ) : (
                              <UnplugIcon aria-hidden />
                            )}
                            <T>Disconnect</T>
                          </Button>
                        </div>
                        <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                          <div>
                            <span className="font-medium text-foreground">{gt("Prefix")}: </span>
                            <span className="font-mono">{selectedNode.prefix}</span>
                          </div>
                          <div>
                            <span className="font-medium text-foreground">{gt("Type")}: </span>
                            <span>{selectedNode.type}</span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        <T>This provider instance is no longer available on this device.</T>
                      </p>
                    )}
                  </div>
                )}
              </ScrollArea>
            </div>
          ) : (
            <div
              key="list"
              className={cn(
                "min-w-0",
                navDirection === "back" ? "animate-von-drill-left" : "animate-von-tab-fade",
              )}
            >
              <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-2.5 sm:px-5">
                <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <input
                  type="text"
                  role="searchbox"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.currentTarget.value);
                    setActiveListIndex(-1);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={gt("Search")}
                  aria-label={gt("Search providers")}
                  className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/80"
                />
                {loading ? <Spinner tone="muted" size="sm" /> : null}
                {searchQuery ? (
                  <Button
                    type="button"
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={gt("Clear search")}
                    onClick={() => {
                      setSearchQuery("");
                      setActiveListIndex(-1);
                    }}
                  >
                    <XIcon className="size-3.5" />
                  </Button>
                ) : null}
              </div>

              {bannerError ? (
                <p
                  role="alert"
                  className="border-b border-border/60 px-4 py-2 text-xs text-destructive sm:px-5"
                >
                  {bannerError}
                </p>
              ) : null}

              <ScrollArea
                scrollFade
                chainVerticalScroll
                className="max-h-[min(36rem,calc(100dvh-16rem))]"
              >
                <div ref={listViewportRef} className="px-2 py-3 sm:px-3">
                  <SlidingHoverContainer
                    itemSelector="[data-provider-row]"
                    highlightedSelector='[data-highlighted="true"]'
                    variant="menu"
                  >
                    <div className="space-y-3">
                      {hasConnectedSection ? (
                        <section aria-label={gt("Connected")}>
                          <div className="relative z-10 flex items-center justify-between gap-2 px-2.5 pb-1.5">
                            <h3 className="text-xs font-medium text-muted-foreground">
                              <T>Connected</T>
                            </h3>
                          </div>
                          <div className="space-y-0.5">
                            {visibleConnections.map((conn) => {
                              const cat = catalogById.get(conn.provider);
                              const displayName = cat?.name ?? conn.name ?? conn.provider;
                              const authBadge =
                                conn.email ||
                                (conn.testStatus === "error" || conn.testStatus === "unavailable"
                                  ? gt("Reconnect")
                                  : gt("Connected"));
                              const isDisconnecting = deletingId === conn.id;
                              const rowIndex = registerItem({ kind: "connection", id: conn.id });
                              return (
                                <div
                                  key={conn.id}
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  className="relative z-10 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-opacity"
                                >
                                  <button
                                    type="button"
                                    onClick={() => openDetail({ kind: "connection", id: conn.id })}
                                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                  >
                                    <NineRouterProviderIcon
                                      providerId={conn.provider}
                                      name={displayName}
                                      color={cat?.color}
                                      textIcon={cat?.textIcon}
                                    />
                                    <span className="min-w-0 truncate font-medium text-foreground">
                                      {displayName}
                                    </span>
                                    {authBadge ? (
                                      <span className="max-w-[16rem] truncate rounded border border-border/60 bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                        {authBadge}
                                      </span>
                                    ) : null}
                                  </button>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost-destructive"
                                    disabled={isDisconnecting}
                                    onClick={() => void handleDeleteConnection(conn)}
                                  >
                                    {isDisconnecting ? (
                                      <Spinner size="sm" />
                                    ) : (
                                      <UnplugIcon aria-hidden />
                                    )}
                                    <T>Disconnect</T>
                                  </Button>
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    aria-hidden
                                    onClick={() => openDetail({ kind: "connection", id: conn.id })}
                                    className="shrink-0 cursor-pointer text-muted-foreground/60"
                                  >
                                    <ChevronRightIcon className="size-3.5" />
                                  </button>
                                </div>
                              );
                            })}

                            {visibleNodes.map((node) => {
                              const isDisconnecting = deletingId === node.id;
                              const rowIndex = registerItem({ kind: "node", id: node.id });
                              return (
                                <div
                                  key={node.id}
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  className="relative z-10 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-opacity"
                                >
                                  <button
                                    type="button"
                                    onClick={() => openDetail({ kind: "node", id: node.id })}
                                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                  >
                                    <NineRouterProviderIcon
                                      providerId={
                                        node.type === "anthropic-compatible"
                                          ? "anthropic"
                                          : "openai"
                                      }
                                      name={node.name}
                                    />
                                    <span className="min-w-0 truncate font-medium text-foreground">
                                      {node.name}
                                    </span>
                                    <span className="max-w-[16rem] truncate rounded border border-border/60 bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                      {node.prefix}
                                    </span>
                                  </button>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost-destructive"
                                    disabled={isDisconnecting}
                                    onClick={() => void handleDeleteNode(node)}
                                  >
                                    {isDisconnecting ? (
                                      <Spinner size="sm" />
                                    ) : (
                                      <UnplugIcon aria-hidden />
                                    )}
                                    <T>Disconnect</T>
                                  </Button>
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    aria-hidden
                                    onClick={() => openDetail({ kind: "node", id: node.id })}
                                    className="shrink-0 cursor-pointer text-muted-foreground/60"
                                  >
                                    <ChevronRightIcon className="size-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}

                      {unmigratedHints.length > 0 ? (
                        <section aria-label={gt("Sign in again")}>
                          <h3 className="relative z-10 px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
                            <T>Sign in again</T>
                          </h3>
                          <div className="space-y-0.5">
                            {unmigratedHints.map((hint) => {
                              const cat = catalogById.get(hint.provider);
                              const rowIndex = cat
                                ? registerItem({ kind: "provider", provider: cat })
                                : -1;
                              return (
                                <button
                                  key={hint.instanceId}
                                  type="button"
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  disabled={!cat}
                                  onClick={() => {
                                    if (cat) connectProvider(cat);
                                  }}
                                  className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
                                >
                                  <NineRouterProviderIcon
                                    providerId={hint.provider}
                                    name={hint.displayName}
                                    color={cat?.color}
                                    textIcon={cat?.textIcon}
                                  />
                                  <span className="min-w-0 truncate font-medium text-foreground">
                                    {hint.displayName}
                                  </span>
                                  <span className="rounded border border-border/60 bg-muted/60 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                    <T>Sign in</T>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}

                      {popularProviders.length > 0 ? (
                        <section aria-label={gt("Popular")}>
                          <h3 className="relative z-10 px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
                            <T>Popular</T>
                          </h3>
                          <div className="space-y-0.5">
                            {popularProviders.map((provider) => {
                              const rowIndex = registerItem({ kind: "provider", provider });
                              return (
                                <button
                                  key={provider.id}
                                  type="button"
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  onClick={() => connectProvider(provider)}
                                  className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                >
                                  <NineRouterProviderIcon
                                    providerId={provider.id}
                                    name={provider.name}
                                    color={provider.color}
                                    textIcon={provider.textIcon}
                                  />
                                  <span className="min-w-0 truncate font-medium text-foreground">
                                    {provider.name}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}

                      {serviceProviders.length > 0 || showCustomEndpointEntry ? (
                        <section aria-label={gt("Services")}>
                          <h3 className="relative z-10 px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
                            <T>Services</T>
                          </h3>
                          <div className="space-y-0.5">
                            {serviceProviders.map((provider) => {
                              const rowIndex = registerItem({ kind: "provider", provider });
                              return (
                                <button
                                  key={provider.id}
                                  type="button"
                                  data-provider-row
                                  data-row-index={rowIndex}
                                  data-highlighted={clampedActiveIndex === rowIndex || undefined}
                                  onClick={() => connectProvider(provider)}
                                  className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                >
                                  <NineRouterProviderIcon
                                    providerId={provider.id}
                                    name={provider.name}
                                    color={provider.color}
                                    textIcon={provider.textIcon}
                                  />
                                  <span className="min-w-0 truncate font-medium text-foreground">
                                    {provider.name}
                                  </span>
                                </button>
                              );
                            })}
                            {showCustomEndpointEntry
                              ? (() => {
                                  const rowIndex = registerItem({ kind: "custom" });
                                  return (
                                    <button
                                      type="button"
                                      data-provider-row
                                      data-row-index={rowIndex}
                                      data-highlighted={
                                        clampedActiveIndex === rowIndex || undefined
                                      }
                                      onClick={() => setCustomDialogOpen(true)}
                                      className="relative z-10 flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                    >
                                      <PlusIcon className="size-4 shrink-0" aria-hidden />
                                      <span className="min-w-0 truncate font-medium">
                                        <T>Add custom endpoint…</T>
                                      </span>
                                    </button>
                                  );
                                })()
                              : null}
                          </div>
                        </section>
                      ) : null}

                      {!hasAnyListMatch ? (
                        <p
                          role="status"
                          className="px-3 py-8 text-center text-sm text-muted-foreground"
                        >
                          <T>No providers found</T>
                        </p>
                      ) : null}
                    </div>
                  </SlidingHoverContainer>
                </div>
              </ScrollArea>
            </div>
          )}
        </SettingsGroup>
      </SettingsSection>

      <NineRouterCustomNodeDialog
        open={customDialogOpen}
        onClose={() => setCustomDialogOpen(false)}
        onCreated={() => void loadAll(true)}
      />
    </>
  );
}
