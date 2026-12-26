import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useGT } from "gt-react";
import {
  AlertTriangleIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  CheckCircle2Icon,
  XIcon,
} from "lucide-react";

import { ensureLocalApi } from "../../../localApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { toastManager } from "../../ui/toast";
import { SettingsGroup } from "../layout/SettingsGroup";
import { SettingsRow, SettingsSection } from "../layout/settingsLayout";
import { NineRouterConnectDialog } from "./NineRouterConnectDialog";
import { NineRouterCustomNodeDialog } from "./NineRouterCustomNodeDialog";
import {
  nineRouterApi,
  type NineRouterCatalogProvider,
  type NineRouterConnection,
  type NineRouterNode,
  type NineRouterReconnectHint,
  type NineRouterStatus,
} from "./nineRouterApi";

type CategoryFilter = "all" | "connected" | "free" | "oauth" | "apikey" | "webCookie" | "custom";

function authBadgeLabel(provider: NineRouterCatalogProvider, gt: ReturnType<typeof useGT>): string {
  if (provider.noAuth) return gt("No auth");
  if (provider.category === "webCookie" || provider.authModes.includes("cookie"))
    return gt("Cookie");
  if (provider.authModes.includes("oauth") && provider.authModes.includes("apikey"))
    return gt("OAuth / Key");
  if (provider.authModes.includes("oauth")) return gt("OAuth");
  return gt("API key");
}

export function NineRouterProvidersPanel() {
  const gt = useGT();
  const [status, setStatus] = useState<NineRouterStatus | null>(null);
  const [providers, setProviders] = useState<ReadonlyArray<NineRouterCatalogProvider>>([]);
  const [connections, setConnections] = useState<ReadonlyArray<NineRouterConnection>>([]);
  const [nodes, setNodes] = useState<ReadonlyArray<NineRouterNode>>([]);
  const [reconnectHints, setReconnectHints] = useState<ReadonlyArray<NineRouterReconnectHint>>([]);
  const [liveModelCounts, setLiveModelCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [showHidden, setShowHidden] = useState(false);
  const [activeProvider, setActiveProvider] = useState<NineRouterCatalogProvider | null>(null);
  const [customDialogOpen, setCustomDialogOpen] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // oxlint-disable-next-line deckcode/no-manual-memo -- derived lookup map over provider catalog
  const loadAll = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [nextStatus, catalog, provData, nodeData, modelsData] = await Promise.all([
        nineRouterApi.getStatus(),
        nineRouterApi.getCatalog(forceRefresh),
        nineRouterApi.getProviders(),
        nineRouterApi.getNodes(),
        nineRouterApi.getModels({ refresh: forceRefresh }).catch(() => ({
          object: "list" as const,
          data: [],
          models: [],
          groups: [],
        })),
      ]);
      setStatus(nextStatus);
      setProviders(catalog.providers);
      setConnections(provData.connections ?? []);
      setReconnectHints(provData.reconnectHints ?? nextStatus.reconnectHints ?? []);
      setNodes(nodeData.nodes ?? []);

      const counts: Record<string, number> = {};
      for (const group of modelsData.groups ?? []) {
        counts[group.providerKey] = group.models.length;
      }
      setLiveModelCounts(counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- loads live 9Router catalog and connections when panel mounts
  useEffect(() => {
    // Initial data load when switching onto the 9Router provider catalog.
    // oxlint-disable-next-line react/set-state-in-effect -- initial catalog load on mount
    void loadAll(false);
  }, [loadAll]);

  // oxlint-disable-next-line deckcode/no-manual-memo -- derived lookup map over provider catalog
  const connectionByProvider = useMemo(() => {
    const map = new Map<string, NineRouterConnection>();
    for (const conn of connections) {
      if (!map.has(conn.provider)) map.set(conn.provider, conn);
    }
    return map;
  }, [connections]);

  // oxlint-disable-next-line deckcode/no-manual-memo -- derived lookup map over provider catalog
  const catalogById = useMemo(() => {
    const map = new Map<string, NineRouterCatalogProvider>();
    for (const p of providers) map.set(p.id, p);
    return map;
  }, [providers]);

  const handleRestart = async () => {
    setRefreshing(true);
    try {
      await nineRouterApi.restart();
      await loadAll(true);
      toastManager.add({ type: "success", title: gt("Router restarted") });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Failed to restart router"),
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRefreshing(false);
    }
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
      await loadAll(false);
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

  const handleDeleteConnection = async (conn: NineRouterConnection) => {
    const confirmed = await ensureLocalApi()
      .dialogs.confirm(
        gt("Disconnect {name}? Its saved credential will be removed from the local router.", {
          name: conn.name ?? conn.provider,
        }),
        { variant: "destructive" },
      )
      .catch(() => true);
    if (!confirmed) return;
    setDeletingId(conn.id);
    try {
      await nineRouterApi.deleteProvider(conn.id);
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
      .dialogs.confirm(gt("Remove custom endpoint {name}?", { name: node.name }), {
        variant: "destructive",
      })
      .catch(() => true);
    if (!confirmed) return;
    try {
      await nineRouterApi.deleteNode(node.id);
      toastManager.add({ type: "success", title: gt("Custom endpoint removed") });
      await loadAll(true);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt("Failed to remove endpoint"),
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const q = deferredSearch.trim().toLowerCase();
  // oxlint-disable-next-line deckcode/no-manual-memo -- derived lookup map over provider catalog
  const filteredProviders = useMemo(() => {
    return providers.filter((p) => {
      if (p.hidden && !showHidden && !q && !connectionByProvider.has(p.id)) return false;
      if (category === "connected" && !connectionByProvider.has(p.id)) return false;
      if (category === "free" && p.category !== "free" && p.category !== "freeTier" && !p.hasFree) {
        return false;
      }
      if (category === "oauth" && !p.hasOAuth && !p.authModes.includes("oauth")) return false;
      if (category === "apikey" && !p.authModes.includes("apikey")) return false;
      if (category === "webCookie" && p.category !== "webCookie") return false;
      if (category === "custom") return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.alias.toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [providers, showHidden, q, category, connectionByProvider]);

  // oxlint-disable-next-line deckcode/no-manual-memo -- derived lookup map over provider catalog
  const unmigratedHints = useMemo(
    () => reconnectHints.filter((h) => !connectionByProvider.has(h.provider)),
    [reconnectHints, connectionByProvider],
  );

  return (
    <div className="space-y-6">
      <SettingsSection id="providers" title={gt("Providers")}>
        <SettingsRow
          serverScoped
          title={
            <span className="flex items-center gap-2">
              {gt("Local router")}
              <Badge
                variant={
                  status?.state === "running"
                    ? "default"
                    : status?.state === "error"
                      ? "destructive"
                      : "secondary"
                }
              >
                {status?.state ?? (loading ? "starting" : "stopped")}
              </Badge>
            </span>
          }
          description={
            status?.lastError
              ? status.lastError
              : gt(
                  "One connection per provider via the built-in AI loop router ({connected} connected · {total} available).",
                  {
                    connected: connections.length,
                    total: providers.length,
                  },
                )
          }
          control={
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={refreshing || loading}
                onClick={() => void loadAll(true)}
              >
                <RefreshCwIcon className="mr-1.5 size-3.5" />
                {gt("Refresh")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={refreshing}
                onClick={() => void handleRestart()}
              >
                {gt("Restart")}
              </Button>
              <Button size="sm" onClick={() => setCustomDialogOpen(true)}>
                <PlusIcon className="mr-1.5 size-3.5" />
                {gt("Custom endpoint")}
              </Button>
            </div>
          }
        />
      </SettingsSection>

      {error ? (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {unmigratedHints.length > 0 ? (
        <SettingsSection id="router-reconnect-hints" title={gt("Sign in again")}>
          <SettingsGroup>
            {unmigratedHints.map((hint) => {
              const cat = catalogById.get(hint.provider);
              return (
                <SettingsRow
                  key={hint.instanceId}
                  title={hint.displayName}
                  description={hint.reason}
                  control={
                    cat ? (
                      <Button size="sm" onClick={() => setActiveProvider(cat)}>
                        {gt("Sign in")}
                      </Button>
                    ) : null
                  }
                />
              );
            })}
          </SettingsGroup>
        </SettingsSection>
      ) : null}

      {connections.length > 0 ? (
        <SettingsSection id="router-connected-providers" title={gt("Connected")}>
          <SettingsGroup>
            {connections.map((conn) => {
              const cat = catalogById.get(conn.provider);
              const alias =
                cat?.alias ??
                (conn.providerSpecificData?.prefix as string | undefined) ??
                conn.provider;
              const modelCount = liveModelCounts[alias] ?? liveModelCounts[conn.provider] ?? 0;
              return (
                <SettingsRow
                  key={conn.id}
                  title={
                    <span className="flex items-center gap-2">
                      <span>{cat?.name ?? conn.name ?? conn.provider}</span>
                      <Badge
                        variant={
                          conn.testStatus === "error" || conn.testStatus === "unavailable"
                            ? "destructive"
                            : "secondary"
                        }
                      >
                        {conn.email || conn.testStatus || "connected"}
                      </Badge>
                      {modelCount > 0 ? (
                        <span className="text-xs text-muted-foreground">
                          {gt("{count} models", { count: modelCount })}
                        </span>
                      ) : null}
                    </span>
                  }
                  description={conn.lastError || conn.name || undefined}
                  control={
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={testingId === conn.id}
                        onClick={() => void handleTest(conn)}
                      >
                        {testingId === conn.id ? (
                          <Spinner className="mr-1.5 size-3.5" />
                        ) : (
                          <CheckCircle2Icon className="mr-1.5 size-3.5" />
                        )}
                        {gt("Test")}
                      </Button>
                      {cat ? (
                        <Button size="sm" variant="outline" onClick={() => setActiveProvider(cat)}>
                          {gt("Reconnect")}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={deletingId === conn.id}
                        onClick={() => void handleDeleteConnection(conn)}
                        aria-label={gt("Disconnect")}
                      >
                        <Trash2Icon className="size-4 text-muted-foreground" />
                      </Button>
                    </div>
                  }
                />
              );
            })}
          </SettingsGroup>
        </SettingsSection>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-56 flex-1 items-center gap-2">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <div className="relative flex-1">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={gt("Search providers...")}
            />
            {search ? (
              <button
                type="button"
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setSearch("")}
                aria-label={gt("Clear search")}
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>
        <ToggleGroup
          variant="segmented"
          value={[category]}
          onValueChange={(next) => {
            if (next[0]) setCategory(next[0] as CategoryFilter);
          }}
        >
          <Toggle value="all">{gt("All")}</Toggle>
          <Toggle value="connected">{gt("Connected")}</Toggle>
          <Toggle value="free">{gt("Free")}</Toggle>
          <Toggle value="oauth">{gt("OAuth")}</Toggle>
          <Toggle value="apikey">{gt("API Key")}</Toggle>
          <Toggle value="webCookie">{gt("Cookie")}</Toggle>
          <Toggle value="custom">{gt("Custom")}</Toggle>
        </ToggleGroup>
        <Button size="sm" variant="ghost" onClick={() => setShowHidden((v) => !v)}>
          {showHidden ? gt("Hide specialized") : gt("Show all")}
        </Button>
      </div>

      {category === "custom" ? (
        <SettingsSection id="router-custom-nodes" title={gt("Custom endpoints")}>
          <SettingsGroup>
            {nodes.length === 0 ? (
              <SettingsRow
                title={gt("No custom endpoints yet")}
                description={gt("Add an OpenAI-compatible or Anthropic-compatible endpoint.")}
                control={
                  <Button size="sm" onClick={() => setCustomDialogOpen(true)}>
                    {gt("Add custom endpoint")}
                  </Button>
                }
              />
            ) : (
              nodes.map((node) => (
                <SettingsRow
                  key={node.id}
                  title={
                    <span className="flex items-center gap-2">
                      <span>{node.name}</span>
                      <Badge variant="secondary">{node.prefix}</Badge>
                      <Badge variant="outline">{node.type}</Badge>
                    </span>
                  }
                  description={node.baseUrl}
                  control={
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleDeleteNode(node)}
                      aria-label={gt("Delete endpoint")}
                    >
                      <Trash2Icon className="size-4 text-muted-foreground" />
                    </Button>
                  }
                />
              ))
            )}
          </SettingsGroup>
        </SettingsSection>
      ) : (
        <SettingsSection id="router-catalog" title={gt("Available providers")}>
          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              <span>{gt("Starting local router and loading provider catalog...")}</span>
            </div>
          ) : (
            <SettingsGroup>
              {filteredProviders.map((provider) => {
                const existing = connectionByProvider.get(provider.id) ?? null;
                return (
                  <SettingsRow
                    key={provider.id}
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{provider.name}</span>
                        <Badge variant="outline">{authBadgeLabel(provider, gt)}</Badge>
                        {provider.hasFree ? <Badge variant="secondary">{gt("Free")}</Badge> : null}
                        {existing ? <Badge>{gt("Connected")}</Badge> : null}
                      </span>
                    }
                    description={
                      provider.riskNotice
                        ? `${provider.description ? `${provider.description}: ` : ""}${provider.riskNotice}`
                        : (provider.description ?? provider.alias)
                    }
                    control={
                      <Button
                        size="sm"
                        variant={existing ? "outline" : "default"}
                        onClick={() => setActiveProvider(provider)}
                      >
                        {existing ? gt("Reconnect") : gt("Connect")}
                      </Button>
                    }
                  />
                );
              })}
            </SettingsGroup>
          )}
        </SettingsSection>
      )}

      <NineRouterConnectDialog
        open={activeProvider !== null}
        provider={activeProvider}
        existingConnection={
          activeProvider ? (connectionByProvider.get(activeProvider.id) ?? null) : null
        }
        onClose={() => setActiveProvider(null)}
        onConnected={() => void loadAll(true)}
      />

      <NineRouterCustomNodeDialog
        open={customDialogOpen}
        onClose={() => setCustomDialogOpen(false)}
        onCreated={() => void loadAll(true)}
      />
    </div>
  );
}
