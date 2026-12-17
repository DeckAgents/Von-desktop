import {
  type ConnectorCapabilitiesInput,
  type ConnectorCapabilitiesResult,
  type ConnectorCatalogItem,
  type ConnectorConnectInput,
  type ConnectorConnectResult,
  type ConnectorConnectionStatus,
  type ConnectorDisconnectInput,
  type ConnectorPermissionMode,
  type ConnectorPollInput,
  type ConnectorSearchCatalogInput,
  type ConnectorSearchCatalogResult,
  type ConnectorSetApiKeyInput,
  type ConnectorSetPermissionInput,
  type ConnectorsListResult,
  CustomizeRpcError,
} from "@deckcode/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SupabaseAuthService from "../auth/SupabaseAuthService.ts";
import * as ComposioClient from "./ComposioClient.ts";
import {
  CURATED_CONNECTORS,
  CURATED_CONNECTORS_BY_ID,
  mapComposioCategories,
} from "./ConnectorCatalog.ts";

const COMPOSIO_API_KEY_SECRET = "composio_api_key";
const DEFAULT_COMPOSIO_USER_ID = "deck-code-default";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const isCustomizeRpcError = Schema.is(CustomizeRpcError);

function readEnvComposioApiKey(): string | null {
  const value = process.env.COMPOSIO_API_KEY?.trim();
  return value || null;
}

function isProxyForced(): boolean {
  return process.env.COMPOSIO_USE_PROXY === "1";
}

interface ConnectorRow {
  readonly connector_id: string;
  readonly composio_toolkit_slug: string;
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly logo_url: string | null;
  readonly composio_account_id: string | null;
  readonly status: string;
  readonly account_label: string | null;
  readonly permission_mode: string;
  readonly last_error: string | null;
  readonly updated_at: string;
}

const WRITE_ACTION_PATTERN =
  /(?:^|_)(?:CREATE|SEND|POST|PUT|PATCH|UPDATE|DELETE|REMOVE|ARCHIVE|REPLY|COMMENT|APPEND|UPLOAD|SHARE|INVITE|CANCEL|RESOLVE|ACKNOWLEDGE|TRIGGER|PURGE|MOVE|COMPLETE|ADD|UPSERT|RUN_SQL|INVOKE)(?:_|$)/i;

export function isWriteActionSlug(slug: string): boolean {
  return WRITE_ACTION_PATTERN.test(slug);
}

function normalizeStatus(raw: string | undefined): ConnectorConnectionStatus {
  const upper = (raw ?? "").toUpperCase();
  if (upper === "ACTIVE" || upper === "CONNECTED") return "connected";
  if (upper === "INITIATED" || upper === "INITIALIZING" || upper === "PENDING") return "pending";
  if (upper === "FAILED" || upper === "ERROR" || upper === "EXPIRED") return "error";
  return "disconnected";
}

function normalizePermission(raw: string | undefined): ConnectorPermissionMode {
  if (raw === "read_only" || raw === "ask_write" || raw === "full_auto") return raw;
  return "ask_write";
}

function toRpcError(cause: unknown): CustomizeRpcError {
  if (isCustomizeRpcError(cause)) return cause;
  const message =
    cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string"
      ? cause.message
      : String(cause);
  return new CustomizeRpcError({ message });
}

export interface ConnectorServiceShape {
  readonly list: Effect.Effect<ConnectorsListResult, CustomizeRpcError>;
  readonly setApiKey: (
    input: ConnectorSetApiKeyInput,
  ) => Effect.Effect<ConnectorsListResult, CustomizeRpcError>;
  readonly searchCatalog: (
    input: ConnectorSearchCatalogInput,
  ) => Effect.Effect<ConnectorSearchCatalogResult, CustomizeRpcError>;
  readonly connect: (
    input: ConnectorConnectInput,
  ) => Effect.Effect<ConnectorConnectResult, CustomizeRpcError>;
  readonly poll: (
    input: ConnectorPollInput,
  ) => Effect.Effect<ConnectorCatalogItem, CustomizeRpcError>;
  readonly setPermission: (
    input: ConnectorSetPermissionInput,
  ) => Effect.Effect<ConnectorCatalogItem, CustomizeRpcError>;
  readonly disconnect: (input: ConnectorDisconnectInput) => Effect.Effect<void, CustomizeRpcError>;
  readonly capabilities: (
    input: ConnectorCapabilitiesInput,
  ) => Effect.Effect<ConnectorCapabilitiesResult, CustomizeRpcError>;
  readonly searchActions: (input: {
    readonly toolkitSlug: string;
    readonly query: string;
    readonly limit?: number;
  }) => Effect.Effect<ReadonlyArray<ComposioClient.ComposioToolItem>, CustomizeRpcError>;
  readonly executeAction: (input: {
    readonly connectorId: string;
    readonly actionSlug: string;
    readonly arguments: Record<string, unknown>;
    readonly bypassAskWrite?: boolean;
  }) => Effect.Effect<
    | { readonly kind: "executed"; readonly data: unknown }
    | {
        readonly kind: "needs_auth";
        readonly connectorId: string;
        readonly redirectUrl: string | null;
      }
    | { readonly kind: "blocked_read_only"; readonly message: string }
    | { readonly kind: "needs_confirmation"; readonly message: string },
    CustomizeRpcError
  >;
}

export class ConnectorService extends Context.Service<ConnectorService, ConnectorServiceShape>()(
  "deck/connectors/ConnectorService",
) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const supabaseAuth = yield* SupabaseAuthService.SupabaseAuthService;
  let cachedToolkits: {
    readonly fetchedAtMs: number;
    readonly items: ReadonlyArray<ComposioClient.ComposioToolkitItem>;
  } | null = null;

  const resolveComposioAuth = Effect.gen(function* () {
    const stored = yield* secrets
      .get(COMPOSIO_API_KEY_SECRET)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isSome(stored)) {
      const value = textDecoder.decode(stored.value).trim();
      if (value) {
        return {
          auth: value as ComposioClient.ComposioAuth,
          userId: DEFAULT_COMPOSIO_USER_ID,
          source: "stored" as const,
        };
      }
    }
    if (!isProxyForced()) {
      const envKey = readEnvComposioApiKey();
      if (envKey) {
        return {
          auth: envKey as ComposioClient.ComposioAuth,
          userId: DEFAULT_COMPOSIO_USER_ID,
          source: "env" as const,
        };
      }
    }
    const proxyAuth = yield* supabaseAuth.getProxyAuth;
    if (proxyAuth) {
      return {
        auth: {
          mode: "proxy",
          proxyUrl: `${proxyAuth.url}/functions/v1/composio-proxy`,
          accessToken: proxyAuth.accessToken,
          anonKey: proxyAuth.anonKey,
        } satisfies ComposioClient.ComposioProxyAuth as ComposioClient.ComposioAuth,
        userId: proxyAuth.userId,
        source: "env" as const,
      };
    }
    return {
      auth: null as ComposioClient.ComposioAuth | null,
      userId: DEFAULT_COMPOSIO_USER_ID,
      source: "none" as const,
    };
  });

  const requireComposioAuth = Effect.gen(function* () {
    const resolved = yield* resolveComposioAuth;
    if (!resolved.auth) {
      return yield* new CustomizeRpcError({
        message:
          "Unable to authenticate with Von Connectors service. Check your internet connection or add a Composio API key in Customize → Connectors.",
      });
    }
    return { auth: resolved.auth, userId: resolved.userId };
  });

  const readAllRows = () =>
    sql<ConnectorRow>`
      SELECT
        connector_id,
        composio_toolkit_slug,
        name,
        description,
        category,
        logo_url,
        composio_account_id,
        status,
        account_label,
        permission_mode,
        last_error,
        updated_at
      FROM connector_connections
    `.pipe(Effect.mapError(toRpcError));

  const readRow = (connectorId: string) =>
    sql<ConnectorRow>`
      SELECT
        connector_id,
        composio_toolkit_slug,
        name,
        description,
        category,
        logo_url,
        composio_account_id,
        status,
        account_label,
        permission_mode,
        last_error,
        updated_at
      FROM connector_connections
      WHERE connector_id = ${connectorId}
      LIMIT 1
    `.pipe(
      Effect.map((rows) => rows[0] ?? null),
      Effect.mapError(toRpcError),
    );

  const upsertRow = Effect.fn("ConnectorService.upsertRow")(function* (row: {
    readonly connectorId: string;
    readonly composioToolkitSlug: string;
    readonly name: string;
    readonly description: string;
    readonly category: string;
    readonly logoUrl: string | null;
    readonly composioAccountId: string | null;
    readonly status: ConnectorConnectionStatus;
    readonly accountLabel: string | null;
    readonly permissionMode: ConnectorPermissionMode;
    readonly lastError: string | null;
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    return yield* sql`
      INSERT INTO connector_connections (
        connector_id,
        composio_toolkit_slug,
        name,
        description,
        category,
        logo_url,
        composio_account_id,
        status,
        account_label,
        permission_mode,
        last_error,
        updated_at
      ) VALUES (
        ${row.connectorId},
        ${row.composioToolkitSlug},
        ${row.name},
        ${row.description},
        ${row.category},
        ${row.logoUrl},
        ${row.composioAccountId},
        ${row.status},
        ${row.accountLabel},
        ${row.permissionMode},
        ${row.lastError},
        ${now}
      )
      ON CONFLICT(connector_id) DO UPDATE SET
        composio_toolkit_slug = excluded.composio_toolkit_slug,
        name = excluded.name,
        description = excluded.description,
        category = excluded.category,
        logo_url = COALESCE(excluded.logo_url, connector_connections.logo_url),
        composio_account_id = excluded.composio_account_id,
        status = excluded.status,
        account_label = excluded.account_label,
        permission_mode = excluded.permission_mode,
        last_error = excluded.last_error,
        updated_at = excluded.updated_at
    `.pipe(Effect.asVoid, Effect.mapError(toRpcError));
  });

  const buildItemFromRow = (row: ConnectorRow): ConnectorCatalogItem => {
    const curated = CURATED_CONNECTORS_BY_ID.get(row.connector_id);
    const resolvedLogo = row.logo_url ?? curated?.logoUrl;
    return {
      id: row.connector_id,
      composioToolkitSlug: row.composio_toolkit_slug,
      name: curated?.name ?? row.name,
      description: curated?.description ?? row.description,
      category: curated?.category ?? (row.category as ConnectorCatalogItem["category"]) ?? "other",
      ...(resolvedLogo ? { logoUrl: resolvedLogo } : {}),
      popularActions: curated ? [...curated.popularActions] : [],
      status: normalizeStatus(row.status),
      accountLabel: row.account_label,
      composioAccountId: row.composio_account_id,
      permissionMode: normalizePermission(row.permission_mode),
      lastError: row.last_error,
    };
  };

  const syncWithComposio = Effect.fn("ConnectorService.syncWithComposio")(function* (
    auth: ComposioClient.ComposioAuth,
    userId: string,
  ) {
    const remoteAccounts = yield* ComposioClient.listConnectedAccounts(auth, userId).pipe(
      Effect.orElseSucceed(() => [] as ReadonlyArray<ComposioClient.ComposioConnectedAccountItem>),
    );

    const rows = yield* readAllRows();
    const rowBySlug = new Map(rows.map((r) => [r.composio_toolkit_slug.toLowerCase(), r]));

    for (const account of remoteAccounts) {
      const slug = account.toolkit?.slug?.toLowerCase();
      if (!slug) continue;
      const normalized = normalizeStatus(account.status);
      const existing = rowBySlug.get(slug);
      const curated = CURATED_CONNECTORS.find((c) => c.composioToolkitSlug.toLowerCase() === slug);
      const connectorId = existing?.connector_id ?? curated?.id ?? slug;
      const label = account.alias ?? account.word_id ?? null;

      if (
        !existing ||
        existing.composio_account_id !== account.id ||
        existing.status !== normalized
      ) {
        yield* upsertRow({
          connectorId,
          composioToolkitSlug: slug,
          name: existing?.name ?? curated?.name ?? slug,
          description: existing?.description ?? curated?.description ?? "",
          category: existing?.category ?? curated?.category ?? "other",
          logoUrl:
            existing?.logo_url ?? curated?.logoUrl ?? `https://logos.composio.dev/api/${slug}`,
          composioAccountId: account.id,
          status: normalized,
          accountLabel: label ?? existing?.account_label ?? null,
          permissionMode: normalizePermission(existing?.permission_mode),
          lastError: normalized === "error" ? `Account status: ${account.status}` : null,
        });
      }
    }
  });

  const loadAllComposioToolkits = Effect.fn("ConnectorService.loadAllComposioToolkits")(function* (
    auth: ComposioClient.ComposioAuth,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    if (cachedToolkits && nowMs - cachedToolkits.fetchedAtMs < 15 * 60 * 1000) {
      return cachedToolkits.items;
    }
    const items = yield* ComposioClient.listAllToolkits(auth).pipe(
      Effect.orElseSucceed(() => [] as ReadonlyArray<ComposioClient.ComposioToolkitItem>),
    );
    if (items.length > 0) {
      cachedToolkits = { fetchedAtMs: nowMs, items };
    }
    return items;
  });

  const list: ConnectorServiceShape["list"] = Effect.gen(function* () {
    const { auth, userId, source } = yield* resolveComposioAuth;
    const remoteToolkits = auth
      ? yield* loadAllComposioToolkits(auth)
      : ([] as ReadonlyArray<ComposioClient.ComposioToolkitItem>);
    if (auth) {
      yield* syncWithComposio(auth, userId);
    }
    const rows = yield* readAllRows();
    const rowById = new Map(rows.map((r) => [r.connector_id, r]));
    const rowBySlug = new Map(rows.map((r) => [r.composio_toolkit_slug.toLowerCase(), r]));

    const items: Array<ConnectorCatalogItem> = [];
    const seenSlugs = new Set<string>();
    const remoteBySlug = new Map(remoteToolkits.map((tk) => [tk.slug.toLowerCase(), tk] as const));

    for (const seed of CURATED_CONNECTORS) {
      const slug = seed.composioToolkitSlug.toLowerCase();
      seenSlugs.add(slug);
      const remoteTk = remoteBySlug.get(slug);
      const remoteAppUrl = remoteTk?.meta?.app_url;
      const remoteLogoUrl = remoteTk?.meta?.logo;
      const row = rowById.get(seed.id);
      if (row) {
        items.push({
          ...buildItemFromRow(row),
          ...(remoteLogoUrl ? { logoUrl: remoteLogoUrl } : {}),
          ...(remoteAppUrl ? { appUrl: remoteAppUrl } : {}),
        });
      } else {
        items.push({
          id: seed.id,
          composioToolkitSlug: seed.composioToolkitSlug,
          name: seed.name,
          description: seed.description,
          category: seed.category,
          logoUrl: remoteLogoUrl || seed.logoUrl,
          ...(remoteAppUrl ? { appUrl: remoteAppUrl } : {}),
          popularActions: [...seed.popularActions],
          status: "disconnected",
          accountLabel: null,
          composioAccountId: null,
          permissionMode: "ask_write",
          lastError: null,
        });
      }
    }

    for (const tk of remoteToolkits) {
      const slug = tk.slug.toLowerCase();
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      const row = rowBySlug.get(slug);
      if (row) {
        items.push({
          ...buildItemFromRow(row),
          ...(tk.meta?.app_url ? { appUrl: tk.meta.app_url } : {}),
        });
        continue;
      }
      const resolvedLogo = tk.meta?.logo || `https://logos.composio.dev/api/${slug}`;
      items.push({
        id: slug,
        composioToolkitSlug: tk.slug,
        name: tk.name || tk.slug,
        description: tk.meta?.description ?? "",
        category: mapComposioCategories(tk.meta?.categories),
        ...(resolvedLogo ? { logoUrl: resolvedLogo } : {}),
        ...(tk.meta?.app_url ? { appUrl: tk.meta.app_url } : {}),
        popularActions: [],
        status: "disconnected",
        accountLabel: null,
        composioAccountId: null,
        permissionMode: "ask_write",
        lastError: null,
      });
    }

    for (const row of rows) {
      const slug = row.composio_toolkit_slug.toLowerCase();
      if (!CURATED_CONNECTORS_BY_ID.has(row.connector_id) && !seenSlugs.has(slug)) {
        items.push(buildItemFromRow(row));
      }
    }

    return {
      hasApiKey: auth !== null,
      apiKeySource: source,
      connectors: items,
    };
  });

  const setApiKey: ConnectorServiceShape["setApiKey"] = Effect.fn("ConnectorService.setApiKey")(
    function* (input) {
      if (input.apiKey === null) {
        yield* secrets.remove(COMPOSIO_API_KEY_SECRET).pipe(Effect.mapError(toRpcError));
      } else {
        yield* ComposioClient.listToolkits(input.apiKey, { limit: 1 }).pipe(
          Effect.mapError(toRpcError),
        );
        yield* secrets
          .set(COMPOSIO_API_KEY_SECRET, textEncoder.encode(input.apiKey))
          .pipe(Effect.mapError(toRpcError));
      }
      return yield* list;
    },
  );

  const searchCatalog: ConnectorServiceShape["searchCatalog"] = Effect.fn(
    "ConnectorService.searchCatalog",
  )(function* (input) {
    const { auth } = yield* requireComposioAuth;
    const toolkits = yield* ComposioClient.listToolkits(auth, {
      search: input.query,
      limit: input.limit ?? 24,
    }).pipe(Effect.mapError(toRpcError));

    const rows = yield* readAllRows();
    const rowBySlug = new Map(rows.map((r) => [r.composio_toolkit_slug.toLowerCase(), r]));

    return {
      items: toolkits.map((tk) => {
        const slug = tk.slug.toLowerCase();
        const row = rowBySlug.get(slug);
        if (row) return buildItemFromRow(row);
        const curated = CURATED_CONNECTORS.find(
          (c) => c.composioToolkitSlug.toLowerCase() === slug,
        );
        const resolvedLogo = tk.meta?.logo ?? curated?.logoUrl;
        return {
          id: curated?.id ?? slug,
          composioToolkitSlug: tk.slug,
          name: curated?.name ?? tk.name,
          description: curated?.description ?? tk.meta?.description ?? "",
          category: curated?.category ?? "other",
          ...(resolvedLogo ? { logoUrl: resolvedLogo } : {}),
          popularActions: curated ? [...curated.popularActions] : [],
          status: "disconnected",
          accountLabel: null,
          composioAccountId: null,
          permissionMode: "ask_write",
          lastError: null,
        };
      }),
    };
  });

  const connect: ConnectorServiceShape["connect"] = Effect.fn("ConnectorService.connect")(
    function* (input) {
      const { auth, userId } = yield* requireComposioAuth;
      const curated = CURATED_CONNECTORS_BY_ID.get(input.connectorId);
      const existing = yield* readRow(input.connectorId);
      const toolkitSlug =
        input.composioToolkitSlug ??
        curated?.composioToolkitSlug ??
        existing?.composio_toolkit_slug ??
        input.connectorId;
      const name = input.name ?? curated?.name ?? existing?.name ?? toolkitSlug;
      const description = input.description ?? curated?.description ?? existing?.description ?? "";
      const category = curated?.category ?? existing?.category ?? "other";
      const logoUrl =
        input.logoUrl ??
        curated?.logoUrl ??
        existing?.logo_url ??
        `https://logos.composio.dev/api/${toolkitSlug}`;

      const authConfigId = yield* ComposioClient.ensureManagedAuthConfig(auth, toolkitSlug).pipe(
        Effect.mapError(toRpcError),
      );
      const linked = yield* ComposioClient.initiateConnectedAccountLink(auth, {
        authConfigId,
        userId,
      }).pipe(Effect.mapError(toRpcError));

      const accountId = linked.connected_account_id ?? linked.id;
      if (!accountId) {
        return yield* new CustomizeRpcError({
          message: `Composio did not return a connected account ID for ${name}.`,
        });
      }
      const redirectUrl = linked.redirect_url ?? linked.redirectUrl ?? null;
      const status = redirectUrl ? "pending" : normalizeStatus(linked.status ?? "ACTIVE");

      yield* upsertRow({
        connectorId: input.connectorId,
        composioToolkitSlug: toolkitSlug,
        name,
        description,
        category,
        logoUrl,
        composioAccountId: accountId,
        status,
        accountLabel: existing?.account_label ?? null,
        permissionMode: normalizePermission(existing?.permission_mode),
        lastError: null,
      });

      return {
        connectorId: input.connectorId,
        composioAccountId: accountId,
        redirectUrl,
        status,
      };
    },
  );

  const poll: ConnectorServiceShape["poll"] = Effect.fn("ConnectorService.poll")(function* (input) {
    const { auth } = yield* requireComposioAuth;
    const row = yield* readRow(input.connectorId);
    if (!row || !row.composio_account_id) {
      const curated = CURATED_CONNECTORS_BY_ID.get(input.connectorId);
      const resolvedLogo = curated?.logoUrl;
      return {
        id: input.connectorId,
        composioToolkitSlug: curated?.composioToolkitSlug ?? input.connectorId,
        name: curated?.name ?? input.connectorId,
        description: curated?.description ?? "",
        category: curated?.category ?? "other",
        ...(resolvedLogo ? { logoUrl: resolvedLogo } : {}),
        popularActions: curated ? [...curated.popularActions] : [],
        status: "disconnected",
        accountLabel: null,
        composioAccountId: null,
        permissionMode: "ask_write",
        lastError: null,
      };
    }

    const remote = yield* ComposioClient.getConnectedAccount(auth, row.composio_account_id).pipe(
      Effect.mapError(toRpcError),
    );
    const nextStatus = normalizeStatus(remote.status);
    const nextLabel = remote.alias ?? remote.word_id ?? row.account_label;

    yield* upsertRow({
      connectorId: row.connector_id,
      composioToolkitSlug: row.composio_toolkit_slug,
      name: row.name,
      description: row.description,
      category: row.category,
      logoUrl: row.logo_url,
      composioAccountId: row.composio_account_id,
      status: nextStatus,
      accountLabel: nextLabel,
      permissionMode: normalizePermission(row.permission_mode),
      lastError: nextStatus === "error" ? `Account status: ${remote.status}` : null,
    });

    const updated = yield* readRow(input.connectorId);
    return updated ? buildItemFromRow(updated) : buildItemFromRow(row);
  });

  const setPermission: ConnectorServiceShape["setPermission"] = Effect.fn(
    "ConnectorService.setPermission",
  )(function* (input) {
    const existing = yield* readRow(input.connectorId);
    const curated = CURATED_CONNECTORS_BY_ID.get(input.connectorId);
    if (!existing && !curated) {
      return yield* new CustomizeRpcError({
        message: `Unknown connector: ${input.connectorId}`,
      });
    }
    yield* upsertRow({
      connectorId: input.connectorId,
      composioToolkitSlug:
        existing?.composio_toolkit_slug ?? curated?.composioToolkitSlug ?? input.connectorId,
      name: existing?.name ?? curated?.name ?? input.connectorId,
      description: existing?.description ?? curated?.description ?? "",
      category: existing?.category ?? curated?.category ?? "other",
      logoUrl: existing?.logo_url ?? curated?.logoUrl ?? null,
      composioAccountId: existing?.composio_account_id ?? null,
      status: normalizeStatus(existing?.status),
      accountLabel: existing?.account_label ?? null,
      permissionMode: input.permissionMode,
      lastError: existing?.last_error ?? null,
    });
    const updated = yield* readRow(input.connectorId);
    if (!updated) {
      return yield* new CustomizeRpcError({ message: "Failed to update permission mode." });
    }
    return buildItemFromRow(updated);
  });

  const disconnect: ConnectorServiceShape["disconnect"] = Effect.fn("ConnectorService.disconnect")(
    function* (input) {
      const row = yield* readRow(input.connectorId);
      if (row?.composio_account_id) {
        const { auth } = yield* resolveComposioAuth;
        if (auth) {
          yield* ComposioClient.deleteConnectedAccount(auth, row.composio_account_id).pipe(
            Effect.ignore,
          );
        }
      }
      yield* sql`
      DELETE FROM connector_connections
      WHERE connector_id = ${input.connectorId}
    `.pipe(Effect.asVoid, Effect.mapError(toRpcError));
    },
  );

  const capabilities: ConnectorServiceShape["capabilities"] = Effect.fn(
    "ConnectorService.capabilities",
  )(function* (input) {
    const { auth } = yield* requireComposioAuth;
    const curated = CURATED_CONNECTORS_BY_ID.get(input.connectorId);
    const row = yield* readRow(input.connectorId);
    const slug = curated?.composioToolkitSlug ?? row?.composio_toolkit_slug ?? input.connectorId;
    const tools = yield* ComposioClient.listTools(auth, { toolkitSlug: slug, limit: 30 }).pipe(
      Effect.mapError(toRpcError),
    );
    return {
      connectorId: input.connectorId,
      capabilities: tools.map((tool) => ({
        slug: tool.slug,
        name: tool.name?.trim() || tool.slug,
        description: tool.description ?? "",
        isWrite: isWriteActionSlug(tool.slug),
      })),
    };
  });

  const searchActions: ConnectorServiceShape["searchActions"] = Effect.fn(
    "ConnectorService.searchActions",
  )(function* (input) {
    const { auth } = yield* requireComposioAuth;
    return yield* ComposioClient.listTools(auth, {
      toolkitSlug: input.toolkitSlug,
      search: input.query,
      limit: input.limit ?? 10,
    }).pipe(Effect.mapError(toRpcError));
  });

  const executeAction: ConnectorServiceShape["executeAction"] = Effect.fn(
    "ConnectorService.executeAction",
  )(function* (input) {
    const { auth, userId } = yield* requireComposioAuth;
    const row = yield* readRow(input.connectorId);
    if (!row || normalizeStatus(row.status) !== "connected" || !row.composio_account_id) {
      const initiated = yield* connect({ connectorId: input.connectorId }).pipe(
        Effect.orElseSucceed(() => null),
      );
      return {
        kind: "needs_auth" as const,
        connectorId: input.connectorId,
        redirectUrl: initiated?.redirectUrl ?? null,
      };
    }

    const mode = normalizePermission(row.permission_mode);
    const isWrite = isWriteActionSlug(input.actionSlug);
    if (isWrite && mode === "read_only") {
      return {
        kind: "blocked_read_only" as const,
        message: `${row.name} is set to Read-only. Change its permission in Customize → Connectors to run ${input.actionSlug}.`,
      };
    }
    if (isWrite && mode === "ask_write" && !input.bypassAskWrite) {
      return {
        kind: "needs_confirmation" as const,
        message: `Action ${input.actionSlug} on ${row.name} modifies external data. Ask the user for confirmation, then retry with confirmed: true.`,
      };
    }

    const result = yield* ComposioClient.executeTool(auth, {
      toolSlug: input.actionSlug,
      userId,
      connectedAccountId: row.composio_account_id,
      arguments: input.arguments,
    }).pipe(Effect.mapError(toRpcError));

    if (result.error) {
      return yield* new CustomizeRpcError({ message: result.error });
    }
    return { kind: "executed" as const, data: result.data ?? result };
  });

  return ConnectorService.of({
    list,
    setApiKey,
    searchCatalog,
    connect,
    poll,
    setPermission,
    disconnect,
    capabilities,
    searchActions,
    executeAction,
  });
});

export const layer = Layer.effect(ConnectorService, make);
