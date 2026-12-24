import type {
  ConnectorCapability,
  ConnectorCatalogItem,
  ConnectorCategory,
  ConnectorPermissionMode,
  EnvironmentId,
} from "@von/contracts";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldIcon,
  UnplugIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { customizeAtoms, unwrapCommandResult } from "../../state/customize";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Spinner } from "../ui/spinner";

const CATEGORY_ORDER: ReadonlyArray<ConnectorCategory> = [
  "email_meetings",
  "chat",
  "dev_infra",
  "docs_pm",
  "design_media",
  "crm_marketing",
  "support",
  "finance_legal",
  "hr_recruiting",
  "research_web",
  "other",
];

function getCategoryMeta(
  gt: ReturnType<typeof useGT>,
  category: ConnectorCategory,
): { readonly label: string; readonly subtitle: string } {
  switch (category) {
    case "email_meetings":
      return {
        label: gt("Email, Calendar & Meetings"),
        subtitle: gt("Inbox triage, scheduling, and meeting links across your calendar."),
      };
    case "chat":
      return {
        label: gt("Team Chat & Messaging"),
        subtitle: gt("Send updates, search channels, and reply in threads."),
      };
    case "dev_infra":
      return {
        label: gt("Software Engineering & DevOps"),
        subtitle: gt("Code repositories, issue tracking, monitoring, and cloud infrastructure."),
      };
    case "docs_pm":
      return {
        label: gt("Docs, Knowledge & PM"),
        subtitle: gt("Wikis, spreadsheets, documents, and project boards."),
      };
    case "design_media":
      return {
        label: gt("Design, Product & Media"),
        subtitle: gt("Design files, product analytics, and media workflows."),
      };
    case "crm_marketing":
      return {
        label: gt("Sales, CRM & Marketing"),
        subtitle: gt("Contacts, pipelines, outbound campaigns, and social channels."),
      };
    case "support":
      return {
        label: gt("Customer Support"),
        subtitle: gt("Helpdesk tickets, shared inboxes, and customer conversations."),
      };
    case "finance_legal":
      return {
        label: gt("Finance, E-Commerce & Legal"),
        subtitle: gt("Billing, invoicing, storefronts, and e-signatures."),
      };
    case "hr_recruiting":
      return {
        label: gt("HR & Recruiting"),
        subtitle: gt("Candidate pipelines, job postings, and employee directories."),
      };
    case "research_web":
      return {
        label: gt("Research, Web & Search"),
        subtitle: gt("Web search, scraping, and deep research tools."),
      };
    case "other":
      return {
        label: gt("More Apps"),
        subtitle: gt("Additional integrations connected via Composio."),
      };
  }
}

const DARK_MONOCHROME_SLUGS = new Set([
  "tavily",
  "attio",
  "zendesk",
  "github",
  "vercel",
  "twitter",
  "x",
  "notion",
  "openai",
  "anthropic",
  "resend",
  "cal",
  "clerk",
  "cursor",
  "apple",
  "nextjs",
  "prisma",
  "render",
  "deno",
  "bun",
  "upstash",
  "planetscale",
  "framer",
]);

function ConnectorLogo({
  connector,
  sizeClass = "size-8",
}: {
  readonly connector: Pick<ConnectorCatalogItem, "name" | "logoUrl" | "composioToolkitSlug">;
  readonly sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!connector.logoUrl || failed) {
    return <PlugIcon className={`${sizeClass} shrink-0 text-muted-foreground`} />;
  }

  const isMonochromeDark = DARK_MONOCHROME_SLUGS.has(connector.composioToolkitSlug.toLowerCase());

  return (
    <img
      alt={connector.name}
      className={`${sizeClass} shrink-0 object-contain${isMonochromeDark ? " dark:invert" : ""}`}
      loading="lazy"
      src={connector.logoUrl}
      onError={() => setFailed(true)}
    />
  );
}

function getPermissionLabel(gt: ReturnType<typeof useGT>, mode: ConnectorPermissionMode): string {
  switch (mode) {
    case "read_only":
      return gt("Read-only");
    case "ask_write":
      return gt("Ask before writing");
    case "full_auto":
      return gt("Full Auto");
  }
}

function ConnectorRow({
  connector,
  busy,
  timedOut,
  onConnect,
  onSetPermission,
  onViewCapabilities,
  onReconnect,
  onDisconnect,
}: {
  readonly connector: ConnectorCatalogItem;
  readonly busy: boolean;
  readonly timedOut: boolean;
  readonly onConnect: (connector: ConnectorCatalogItem) => void;
  readonly onSetPermission: (connectorId: string, mode: ConnectorPermissionMode) => void;
  readonly onViewCapabilities: (connector: ConnectorCatalogItem) => void;
  readonly onReconnect: (connector: ConnectorCatalogItem) => void;
  readonly onDisconnect: (connectorId: string) => void;
}) {
  const gt = useGT();
  const [menuOpen, setMenuOpen] = useState(false);
  const isConnected = connector.status === "connected";
  const isPending = connector.status === "pending";

  return (
    <div className="group flex items-center justify-between gap-3.5 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/35">
      <div
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5"
        role="button"
        tabIndex={0}
        onClick={() => onViewCapabilities(connector)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onViewCapabilities(connector);
          }
        }}
      >
        <ConnectorLogo connector={connector} sizeClass="size-8" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium text-foreground text-sm">{connector.name}</span>
            {isConnected ? (
              <span
                aria-label={gt("Connected")}
                className="inline-block size-2 shrink-0 rounded-full bg-success"
              />
            ) : null}
          </div>
          <p className="truncate text-muted-foreground text-xs">
            {connector.description || gt("Connect {name} via Composio.", { name: connector.name })}
          </p>
        </div>
      </div>

      {isConnected ? (
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger
            render={
              <Button
                aria-label={gt("Manage {name}", { name: connector.name })}
                size="icon-sm"
                variant="ghost"
              />
            }
          >
            <EllipsisIcon className="size-4" />
          </MenuTrigger>
          <MenuPopup align="end">
            <div className="px-2 py-1 text-2xs font-medium text-muted-foreground">
              <T>Agent permissions</T>
            </div>
            <MenuRadioGroup
              value={connector.permissionMode}
              onValueChange={(value) => {
                if (value === "read_only" || value === "ask_write" || value === "full_auto") {
                  setMenuOpen(false);
                  onSetPermission(connector.id, value);
                }
              }}
            >
              {(["read_only", "ask_write", "full_auto"] as const).map((mode) => (
                <MenuRadioItem key={mode} value={mode}>
                  <span className="flex items-center justify-between gap-3">
                    <span>{getPermissionLabel(gt, mode)}</span>
                    {connector.permissionMode === mode ? <CheckIcon className="size-3.5" /> : null}
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuItem
              onClick={() => {
                setMenuOpen(false);
                requestAnimationFrame(() => onViewCapabilities(connector));
              }}
            >
              <ShieldIcon className="size-3.5" />
              <span>
                <T>View capabilities</T>
              </span>
            </MenuItem>
            <MenuItem
              onClick={() => {
                setMenuOpen(false);
                void onReconnect(connector);
              }}
            >
              <RefreshCwIcon className="size-3.5" />
              <span>
                <T>Reconnect</T>
              </span>
            </MenuItem>
            <MenuItem
              variant="destructive"
              onClick={() => {
                setMenuOpen(false);
                void onDisconnect(connector.id);
              }}
            >
              <UnplugIcon className="size-3.5" />
              <span>
                <T>Disconnect</T>
              </span>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <Button
          aria-label={
            timedOut
              ? gt("Retry connecting {name}", { name: connector.name })
              : gt("Connect {name}", { name: connector.name })
          }
          disabled={busy || (isPending && !timedOut)}
          size="icon-sm"
          variant="ghost"
          onClick={() => void onConnect(connector)}
        >
          {busy ? (
            <Spinner className="size-4" />
          ) : timedOut ? (
            <RefreshCwIcon className="size-4" />
          ) : (
            <PlusIcon className="size-4" />
          )}
        </Button>
      )}
    </div>
  );
}

const DEFAULT_VISIBLE_PER_SECTION = 6;
const MAX_SEARCH_VISIBLE_PER_SECTION = 40;
const FEATURED_IDS = ["gmail", "notion", "linear", "slack", "figma", "stripe"] as const;
const TILE_ROTATIONS = [
  "-rotate-6 translate-y-1",
  "rotate-3 -translate-y-2",
  "-rotate-3 translate-y-2",
  "rotate-6 -translate-y-1",
  "-rotate-6 translate-y-1",
  "rotate-3 translate-y-2",
] as const;

export function ConnectorsTab({
  environmentId,
  searchQuery,
}: {
  readonly environmentId: EnvironmentId;
  readonly searchQuery: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(customizeAtoms.connectorsList({ environmentId, input: {} }));
  const connectCmd = useAtomCommand(customizeAtoms.connectConnector, {
    label: "connect app",
  });
  const pollCmd = useAtomCommand(customizeAtoms.pollConnector, { label: "poll connector" });
  const setPermissionCmd = useAtomCommand(customizeAtoms.setPermission, {
    label: "set connector permission",
  });
  const disconnectCmd = useAtomCommand(customizeAtoms.disconnectConnector, {
    label: "disconnect connector",
  });
  const capabilitiesCmd = useAtomCommand(customizeAtoms.capabilities, {
    label: "load connector capabilities",
  });

  const [expandedCategories, setExpandedCategories] = useState<ReadonlySet<ConnectorCategory>>(
    new Set(),
  );
  const [featuredId, setFeaturedId] = useState<string>(FEATURED_IDS[0]);
  const [panelFadingOut, setPanelFadingOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  // Connectors whose OAuth polling has expired without reaching "connected"/"error".
  // Keeps the UI recoverable instead of leaving a permanently pending/disabled row.
  const [timedOutIds, setTimedOutIds] = useState<ReadonlySet<string>>(new Set());

  const [capabilitiesTarget, setCapabilitiesTarget] = useState<ConnectorCatalogItem | null>(null);
  const [capabilitiesList, setCapabilitiesList] = useState<ReadonlyArray<ConnectorCapability>>([]);
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(false);
  const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null);

  const pollTimersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const featuredTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- Clears active OAuth polling intervals and featured transition timer on unmount.
  useEffect(() => {
    const timers = pollTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearInterval(timer);
      timers.clear();
      if (featuredTransitionTimerRef.current) {
        clearTimeout(featuredTransitionTimerRef.current);
      }
    };
  }, []);

  const connectors = query.data?.connectors ?? [];

  const needle = searchQuery.trim().toLowerCase();
  const filteredConnectors = connectors.filter((item) => {
    if (!needle) return true;
    return (
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      item.composioToolkitSlug.toLowerCase().includes(needle)
    );
  });

  const groupedSections = CATEGORY_ORDER.map((cat) => ({
    category: cat,
    items: filteredConnectors.filter((item) => item.category === cat),
  })).filter((section) => section.items.length > 0);

  const featuredApps = FEATURED_IDS.map((id) => connectors.find((c) => c.id === id)).filter(
    (item): item is ConnectorCatalogItem => item !== undefined,
  );
  const activeFeatured =
    featuredApps.find((item) => item.id === featuredId) ?? featuredApps[0] ?? null;

  const startPolling = (connectorId: string) => {
    const existing = pollTimersRef.current.get(connectorId);
    if (existing) clearInterval(existing);

    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      void pollCmd({ environmentId, input: { connectorId } }).then((raw) => {
        const res = unwrapCommandResult(raw);
        if (!res.ok) {
          if (attempts >= 40) {
            clearInterval(timer);
            pollTimersRef.current.delete(connectorId);
            setTimedOutIds((prev) => new Set(prev).add(connectorId));
          }
          return;
        }
        if (res.value.status === "connected" || res.value.status === "error") {
          clearInterval(timer);
          pollTimersRef.current.delete(connectorId);
        } else if (attempts >= 40) {
          clearInterval(timer);
          pollTimersRef.current.delete(connectorId);
          setTimedOutIds((prev) => new Set(prev).add(connectorId));
          setErrorMessage(
            gt("Connection timed out while waiting for {name} to finish signing in.", {
              name: connectors.find((c) => c.id === connectorId)?.name ?? connectorId,
            }),
          );
        }
      });
    }, 2500);
    pollTimersRef.current.set(connectorId, timer);
  };

  const handleConnect = async (connector: ConnectorCatalogItem) => {
    setErrorMessage(null);
    setTimedOutIds((prev) => {
      const next = new Set(prev);
      next.delete(connector.id);
      return next;
    });
    setBusyIds((prev) => new Set(prev).add(connector.id));
    const res = unwrapCommandResult(
      await connectCmd({
        environmentId,
        input: {
          connectorId: connector.id,
          composioToolkitSlug: connector.composioToolkitSlug,
          name: connector.name,
          description: connector.description,
          ...(connector.logoUrl ? { logoUrl: connector.logoUrl } : {}),
        },
      }),
    );
    setBusyIds((prev) => {
      const next = new Set(prev);
      next.delete(connector.id);
      return next;
    });
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    if (res.value.redirectUrl) {
      try {
        await ensureLocalApi().shell.openExternal(res.value.redirectUrl);
        startPolling(connector.id);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }
  };

  const handleSetPermission = async (
    connectorId: string,
    permissionMode: ConnectorPermissionMode,
  ) => {
    setErrorMessage(null);
    const res = unwrapCommandResult(
      await setPermissionCmd({ environmentId, input: { connectorId, permissionMode } }),
    );
    if (!res.ok) setErrorMessage(res.message);
  };

  const handleDisconnect = async (connectorId: string) => {
    setErrorMessage(null);
    const res = unwrapCommandResult(await disconnectCmd({ environmentId, input: { connectorId } }));
    if (!res.ok) setErrorMessage(res.message);
  };

  const handleViewCapabilities = async (connector: ConnectorCatalogItem) => {
    setCapabilitiesTarget(connector);
    setCapabilitiesList([]);
    setCapabilitiesError(null);
    setCapabilitiesLoading(true);
    const res = unwrapCommandResult(
      await capabilitiesCmd({ environmentId, input: { connectorId: connector.id } }),
    );
    setCapabilitiesLoading(false);
    if (!res.ok) {
      setCapabilitiesError(res.message);
      return;
    }
    setCapabilitiesList(res.value.capabilities);
  };

  const switchFeaturedTo = (nextId: string) => {
    if (nextId === featuredId) return;
    if (featuredTransitionTimerRef.current) {
      clearTimeout(featuredTransitionTimerRef.current);
    }
    setPanelFadingOut(true);
    featuredTransitionTimerRef.current = setTimeout(() => {
      setFeaturedId(nextId);
      setPanelFadingOut(false);
      featuredTransitionTimerRef.current = null;
    }, 180);
  };

  const toggleExpandCategory = (cat: ConnectorCategory) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {errorMessage ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs">
          {errorMessage}
        </div>
      ) : null}

      {needle.length === 0 && activeFeatured ? (
        <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border/80 bg-card/60 md:h-52 md:grid-cols-12">
          <div className="customize-hero-backdrop relative flex min-h-48 items-center justify-center overflow-hidden p-6 md:col-span-6 md:h-full">
            <div className="grid grid-cols-3 gap-4">
              {featuredApps.map((app, index) => {
                const isActive = app.id === activeFeatured.id;
                const tiltClass = TILE_ROTATIONS[index % TILE_ROTATIONS.length];
                return (
                  <div
                    key={app.id}
                    className="customize-tile-float"
                    style={{ animationDelay: `${index * 0.45}s` }}
                  >
                    <button
                      aria-label={app.name}
                      className={`relative flex size-14 items-center justify-center rounded-2xl border bg-background p-3 shadow-md transition-transform duration-200 ease-out hover:scale-105 ${tiltClass} ${
                        isActive
                          ? "scale-105 border-transparent"
                          : "border-border/60 opacity-80 hover:opacity-100"
                      }`}
                      type="button"
                      onClick={() => switchFeaturedTo(app.id)}
                    >
                      {isActive ? (
                        <svg
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-0.5 size-[calc(100%+4px)] text-primary"
                          viewBox="0 0 60 60"
                        >
                          <rect
                            key={activeFeatured.id}
                            className="customize-orbit-rect"
                            fill="none"
                            height="56"
                            pathLength={100}
                            rx="16"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeWidth="2.5"
                            width="56"
                            x="2"
                            y="2"
                            onAnimationEnd={() => {
                              const currentIdx = featuredApps.findIndex(
                                (item) => item.id === activeFeatured.id,
                              );
                              const nextApp = featuredApps[(currentIdx + 1) % featuredApps.length];
                              if (nextApp) switchFeaturedTo(nextApp.id);
                            }}
                          />
                        </svg>
                      ) : null}
                      <ConnectorLogo connector={app} sizeClass="size-8" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className={`customize-panel-fade flex flex-col justify-center gap-3 p-6 md:col-span-6 md:h-full ${
              panelFadingOut ? "translate-y-2 opacity-0" : "translate-y-0 opacity-100"
            }`}
          >
            <div className="text-xs font-medium text-muted-foreground">
              <T>Featured</T>
            </div>
            <div className="truncate text-xl font-semibold tracking-tight text-foreground">
              {activeFeatured.name}
            </div>
            <p className="line-clamp-2 min-h-[2.85rem] text-sm leading-relaxed text-muted-foreground">
              {activeFeatured.description}
            </p>
            <div className="mt-1 flex items-center gap-2">
              {activeFeatured.status === "connected" ? (
                <Badge size="sm" variant="secondary">
                  <T>Connected</T>
                </Badge>
              ) : (
                <Button
                  disabled={
                    busyIds.has(activeFeatured.id) ||
                    (activeFeatured.status === "pending" && !timedOutIds.has(activeFeatured.id))
                  }
                  size="sm"
                  onClick={() => handleConnect(activeFeatured)}
                >
                  {busyIds.has(activeFeatured.id) || activeFeatured.status === "pending" ? (
                    <>
                      {timedOutIds.has(activeFeatured.id) ? (
                        <>
                          <RefreshCwIcon className="size-3.5" />
                          <span>
                            <T>Retry</T>
                          </span>
                        </>
                      ) : (
                        <>
                          <Spinner className="size-3.5" />
                          <span>
                            <T>Connecting</T>
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <PlusIcon className="size-3.5" />
                      <span>
                        <T>Connect</T>
                      </span>
                    </>
                  )}
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleViewCapabilities(activeFeatured)}
              >
                <T>Details</T>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {query.isPending && connectors.length === 0 ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          <Spinner className="mr-2 size-4" />
          <span>
            <T>Loading connectors...</T>
          </span>
        </div>
      ) : groupedSections.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-12 text-center text-muted-foreground text-sm">
          <T>No connectors match your filter.</T>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {groupedSections.map((section) => {
            const meta = getCategoryMeta(gt, section.category);
            const isSearching = needle.length > 0;
            const isExpanded = expandedCategories.has(section.category);
            const visibleItems = isExpanded
              ? section.items
              : section.items.slice(
                  0,
                  isSearching ? MAX_SEARCH_VISIBLE_PER_SECTION : DEFAULT_VISIBLE_PER_SECTION,
                );
            const remainingCount = section.items.length - visibleItems.length;

            return (
              <section key={section.category} className="flex flex-col gap-3">
                <div className="flex items-baseline gap-2">
                  <h2 className="font-semibold text-base tracking-tight text-foreground">
                    {meta.label}
                  </h2>
                  <span className="text-xs text-muted-foreground">({section.items.length})</span>
                </div>

                <div className="grid grid-cols-1 gap-x-10 gap-y-2 md:grid-cols-2">
                  {visibleItems.map((connector) => (
                    <ConnectorRow
                      key={connector.id}
                      busy={busyIds.has(connector.id)}
                      timedOut={timedOutIds.has(connector.id) && connector.status === "pending"}
                      connector={connector}
                      onConnect={handleConnect}
                      onDisconnect={handleDisconnect}
                      onReconnect={handleConnect}
                      onSetPermission={handleSetPermission}
                      onViewCapabilities={handleViewCapabilities}
                    />
                  ))}
                </div>

                {!isSearching && section.items.length > DEFAULT_VISIBLE_PER_SECTION ? (
                  <div>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => toggleExpandCategory(section.category)}
                    >
                      {remainingCount > 0 ? (
                        <>
                          <PlusIcon className="size-3.5" />
                          <span>{gt("See {count} more", { count: remainingCount })}</span>
                        </>
                      ) : (
                        <span>
                          <T>Show less</T>
                        </span>
                      )}
                    </Button>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      <Dialog
        open={capabilitiesTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCapabilitiesTarget(null);
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <div className="flex items-start gap-3.5">
              {capabilitiesTarget ? (
                <ConnectorLogo connector={capabilitiesTarget} sizeClass="size-10" />
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <DialogTitle>{capabilitiesTarget?.name}</DialogTitle>
                  {capabilitiesTarget?.status === "connected" ? (
                    <Badge size="sm" variant="secondary">
                      <T>Connected</T>
                    </Badge>
                  ) : null}
                </div>
                {capabilitiesTarget?.appUrl ? (
                  <button
                    className="mt-0.5 inline-flex items-center gap-1 rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    type="button"
                    onClick={() => {
                      const url = capabilitiesTarget.appUrl;
                      if (url) void ensureLocalApi().shell.openExternal(url);
                    }}
                  >
                    <span>
                      {capabilitiesTarget.appUrl
                        .replace(/^https?:\/\/(www\.)?/, "")
                        .replace(/\/$/, "")}
                    </span>
                    <ExternalLinkIcon className="size-3" />
                  </button>
                ) : null}
              </div>
            </div>
            <DialogDescription className="mt-2">
              {capabilitiesTarget?.description ||
                gt("Connect {name} so your agent can read and act on your behalf.", {
                  name: capabilitiesTarget?.name ?? "",
                })}
            </DialogDescription>
          </DialogHeader>

          <DialogPanel className="max-h-96 overflow-y-auto">
            <div className="flex flex-col gap-4">
              {capabilitiesTarget && capabilitiesTarget.popularActions.length > 0 ? (
                <div>
                  <div className="mb-1.5 text-xs font-medium text-foreground">
                    <T>What you & your agent can do</T>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {capabilitiesTarget.popularActions.map((action) => (
                      <Badge key={action} size="sm" variant="outline">
                        {action}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}

              <div>
                <div className="mb-1.5 text-xs font-medium text-foreground">
                  <T>Available agent actions</T>
                </div>
                {capabilitiesLoading ? (
                  <div className="flex items-center justify-center py-8 text-muted-foreground text-sm">
                    <Spinner className="mr-2 size-4" />
                    <span>
                      <T>Loading actions...</T>
                    </span>
                  </div>
                ) : capabilitiesError ? (
                  <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs">
                    {capabilitiesError}
                  </div>
                ) : capabilitiesList.length === 0 ? (
                  <div className="py-6 text-center text-muted-foreground text-sm">
                    <T>No actions returned.</T>
                  </div>
                ) : (
                  <div className="flex flex-col divide-y divide-border/60">
                    {capabilitiesList.map((cap) => (
                      <div key={cap.slug} className="py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-xs">{cap.name}</span>
                          <Badge size="sm" variant={cap.isWrite ? "outline" : "secondary"}>
                            {cap.isWrite ? <T>Write</T> : <T>Read</T>}
                          </Badge>
                        </div>
                        {cap.description ? (
                          <p className="mt-1 text-muted-foreground text-xs">{cap.description}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCapabilitiesTarget(null)}>
              <T>Close</T>
            </Button>
            {capabilitiesTarget && capabilitiesTarget.status !== "connected" ? (
              <Button
                disabled={
                  busyIds.has(capabilitiesTarget.id) || capabilitiesTarget.status === "pending"
                }
                onClick={() => {
                  const target = capabilitiesTarget;
                  setCapabilitiesTarget(null);
                  void handleConnect(target);
                }}
              >
                <PlusIcon className="size-3.5" />
                <span>
                  <T>Connect</T>
                </span>
              </Button>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
