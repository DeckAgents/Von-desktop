// Client API wrapper for Von's authenticated /api/nine-router/* bridge.
// Only invoked when `nativeAiLoopEnabled === true`. Never receives or stores 9Router's internal token.

import { readDesktopPrimaryBearerToken } from "../../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../../environments/primary/target";

export type NineRouterAuthMode = "oauth" | "apikey" | "cookie" | "none";

export interface NineRouterCatalogModel {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
}

export interface NineRouterCatalogProvider {
  readonly id: string;
  readonly alias: string;
  readonly name: string;
  readonly icon: string | null;
  readonly color: string | null;
  readonly textIcon: string | null;
  readonly description: string | null;
  readonly website: string | null;
  readonly category: string;
  readonly priority: number;
  readonly hidden: boolean;
  readonly hasFree: boolean;
  readonly noAuth: boolean;
  readonly passthroughModels: boolean;
  readonly authModes: ReadonlyArray<NineRouterAuthMode>;
  readonly authType: string;
  readonly authHint: string | null;
  readonly hasOAuth: boolean;
  readonly apiKeyOptionalWith: string | null;
  readonly credentialForm: string | null;
  readonly hasProviderSpecificData: boolean;
  readonly riskNotice: string | null;
  readonly regions: ReadonlyArray<string> | null;
  readonly defaultRegion: string | null;
  readonly serviceKinds: ReadonlyArray<string>;
  readonly supportsWebSearch: boolean;
  readonly supportsWebFetch: boolean;
  readonly supportsImage: boolean;
  readonly supportsVideo: boolean;
  readonly supportsAudio: boolean;
  readonly defaultBaseUrl: string | null;
  readonly defaultModel: string | null;
  readonly models: ReadonlyArray<NineRouterCatalogModel>;
  readonly hasModelsFetcher: boolean;
  readonly supportsWebLogin?: boolean;
  readonly oauthFlow?:
    | "authorization_code"
    | "device_code"
    | "proxy_oauth"
    | "import_token"
    | "cookie"
    | null;
}

export interface NineRouterCustomNodeType {
  readonly type: "openai-compatible" | "anthropic-compatible" | "custom-embedding" | string;
  readonly label: string;
  readonly prefix: string;
  readonly defaultBaseUrl: string;
  readonly apiTypes: ReadonlyArray<string>;
  readonly fields: ReadonlyArray<string>;
}

export interface NineRouterCatalogResponse {
  readonly providers: ReadonlyArray<NineRouterCatalogProvider>;
  readonly customNodeTypes: ReadonlyArray<NineRouterCustomNodeType>;
  readonly counts: {
    readonly total: number;
    readonly visible: number;
    readonly llm: number;
  };
}

export interface NineRouterConnection {
  readonly id: string;
  readonly provider: string;
  readonly authType?: string;
  readonly name?: string | null;
  readonly displayName?: string | null;
  readonly email?: string | null;
  readonly isActive?: boolean;
  readonly testStatus?: string | null;
  readonly lastError?: string | null;
  readonly providerSpecificData?: Record<string, unknown>;
}

export interface NineRouterReconnectHint {
  readonly instanceId: string;
  readonly driver: string;
  readonly provider: string;
  readonly displayName: string;
  readonly reason: string;
}

export interface NineRouterNode {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly prefix: string;
  readonly apiType?: string;
  readonly baseUrl: string;
}

export interface NineRouterStatus {
  readonly state: "stopped" | "starting" | "running" | "error";
  readonly enabled: boolean;
  readonly origin: string | null;
  readonly baseUrl: string | null;
  readonly port: number | null;
  readonly pid: number | null;
  readonly dataDir: string;
  readonly logPath: string;
  readonly vendorDir: string | null;
  readonly buildMode: "standalone" | "source" | "missing";
  readonly lastError: string | null;
  readonly startedAt: number | null;
  readonly restartCount: number;
  readonly reconnectHints: ReadonlyArray<NineRouterReconnectHint>;
}

export interface NineRouterModelEntry {
  readonly id: string;
  readonly owned_by: string;
  readonly kind?: string;
  readonly context_length?: number;
  readonly max_completion_tokens?: number;
  readonly capabilities?: Record<string, unknown>;
  readonly thinking_levels?: ReadonlyArray<string>;
}

export interface NineRouterModelsResponse {
  readonly object: "list";
  readonly data: ReadonlyArray<NineRouterModelEntry>;
  readonly models: ReadonlyArray<NineRouterModelEntry>;
  readonly groups: ReadonlyArray<{
    readonly providerKey: string;
    readonly models: ReadonlyArray<NineRouterModelEntry>;
  }>;
}

export interface NineRouterOAuthSession {
  readonly sessionId: string;
  readonly provider: string;
  readonly flow: "authorization_code" | "device_code" | "proxy_oauth" | "fixed_port_proxy";
  readonly status: "waiting" | "done" | "error" | "cancelled";
  readonly authUrl: string | null;
  readonly userCode: string | null;
  readonly verificationUrl: string | null;
  readonly redirectUri: string | null;
  readonly expiresAt: number;
  readonly error: string | null;
  readonly connection: Record<string, unknown> | null;
  readonly supportsManualComplete: boolean;
}

async function routerFetch<T>(
  path: string,
  init?: {
    readonly method?: string;
    readonly body?: unknown;
    readonly searchParams?: Record<string, string>;
    readonly signal?: AbortSignal;
  },
): Promise<T> {
  const qIndex = path.indexOf("?");
  const pathname = qIndex >= 0 ? path.slice(0, qIndex) : path;
  const mergedParams: Record<string, string> = {};
  if (qIndex >= 0) {
    for (const [k, v] of new URLSearchParams(path.slice(qIndex + 1))) {
      mergedParams[k] = v;
    }
  }
  if (init?.searchParams) {
    Object.assign(mergedParams, init.searchParams);
  }
  const url = resolvePrimaryEnvironmentHttpUrl(
    pathname,
    Object.keys(mergedParams).length > 0 ? mergedParams : undefined,
  );
  const headers: Record<string, string> = {};
  const token = await readDesktopPrimaryBearerToken().catch(() => null);
  if (token) {
    headers["authorization"] = `Bearer ${token}`;
  }
  if (init?.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const response = await fetch(url, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers,
    credentials: "include",
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    ...(init?.signal ? { signal: init.signal } : {}),
  });
  const text = await response.text();
  let json: unknown = {};
  if (text.trim().length > 0) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { error: text };
    }
  }
  if (!response.ok) {
    const errMsg =
      json &&
      typeof json === "object" &&
      "error" in json &&
      typeof (json as { error?: unknown }).error === "string"
        ? (json as { error: string }).error
        : `Request failed (HTTP ${response.status})`;
    throw new Error(errMsg);
  }
  return json as T;
}

export const nineRouterApi = {
  getStatus: () => routerFetch<NineRouterStatus>("/api/nine-router/status"),
  restart: () => routerFetch<NineRouterStatus>("/api/nine-router/restart", { method: "POST" }),
  getCatalog: (refresh = false) =>
    routerFetch<NineRouterCatalogResponse>(
      "/api/nine-router/catalog",
      refresh ? { searchParams: { refresh: "1" } } : undefined,
    ),
  getProviders: () =>
    routerFetch<{
      readonly connections: ReadonlyArray<NineRouterConnection>;
      readonly liveModels?: Record<string, ReadonlyArray<{ id: string; name?: string }>>;
      readonly reconnectHints?: ReadonlyArray<NineRouterReconnectHint>;
    }>("/api/nine-router/providers"),
  createProvider: (body: {
    readonly id?: string;
    readonly provider: string;
    readonly apiKey?: string;
    readonly name?: string;
    readonly defaultModel?: string;
    readonly allowOverwrite?: boolean;
    readonly providerSpecificData?: Record<string, unknown>;
  }) =>
    routerFetch<{ readonly connection: NineRouterConnection }>("/api/nine-router/providers", {
      method: "POST",
      body,
    }),
  validateProvider: (body: {
    readonly provider: string;
    readonly apiKey?: string;
    readonly providerSpecificData?: Record<string, unknown>;
  }) =>
    routerFetch<{ readonly valid: boolean; readonly error?: string | null }>(
      "/api/nine-router/providers/validate",
      { method: "POST", body },
    ),
  testProvider: (id: string) =>
    routerFetch<{
      readonly valid: boolean;
      readonly error?: string | null;
      readonly refreshed?: boolean;
    }>(`/api/nine-router/providers/${encodeURIComponent(id)}/test`, { method: "POST" }),
  deleteProvider: (id: string) =>
    routerFetch<{ readonly message?: string }>(
      `/api/nine-router/providers/${encodeURIComponent(id)}/delete`,
      { method: "POST" },
    ),
  webLogin: (body: Record<string, unknown>) =>
    routerFetch<{ readonly provider?: string; readonly status?: string; readonly error?: string }>(
      "/api/nine-router/providers/web-login",
      {
        method: "POST",
        body,
      },
    ),
  getWebLoginStatus: (provider: string) =>
    routerFetch<{
      readonly provider?: string;
      readonly status?: string;
      readonly error?: string | null;
      readonly connectionId?: string | null;
      readonly email?: string | null;
    }>("/api/nine-router/providers/web-login", { searchParams: { provider } }),
  cancelWebLogin: (provider: string) =>
    routerFetch<{ readonly cancelled?: boolean }>("/api/nine-router/providers/web-login/cancel", {
      method: "POST",
      body: { provider },
    }),
  autoImportCursor: () =>
    routerFetch<{
      readonly found?: boolean;
      readonly accessToken?: string;
      readonly machineId?: string;
      readonly refreshToken?: string | null;
      readonly dpopJwk?: unknown;
      readonly error?: string;
    }>("/api/nine-router/oauth/cursor/auto-import", { method: "POST", body: {} }),
  importCursor: (body: {
    readonly accessToken: string;
    readonly machineId: string;
    readonly refreshToken?: string | null;
    readonly dpopJwk?: unknown;
  }) =>
    routerFetch<{ readonly success?: boolean; readonly connection?: NineRouterConnection }>(
      "/api/nine-router/oauth/cursor/import",
      { method: "POST", body },
    ),
  gitlabPat: (body: { readonly token: string; readonly baseUrl?: string }) =>
    routerFetch<{ readonly success?: boolean; readonly connection?: NineRouterConnection }>(
      "/api/nine-router/oauth/gitlab/pat",
      { method: "POST", body },
    ),
  getProviderModels: (id: string, refresh = false) =>
    routerFetch<{ readonly models?: ReadonlyArray<{ id: string; name?: string }> }>(
      `/api/nine-router/providers/${encodeURIComponent(id)}/models`,
      refresh ? { searchParams: { refresh: "1" } } : undefined,
    ),
  getNodes: () =>
    routerFetch<{ readonly nodes: ReadonlyArray<NineRouterNode> }>("/api/nine-router/nodes"),
  createNode: (body: {
    readonly name: string;
    readonly prefix: string;
    readonly type: "openai-compatible" | "anthropic-compatible" | "custom-embedding";
    readonly apiType?: "chat" | "responses";
    readonly baseUrl: string;
    readonly apiKey?: string;
  }) =>
    routerFetch<{ readonly node: NineRouterNode; readonly connection?: NineRouterConnection }>(
      "/api/nine-router/nodes",
      { method: "POST", body },
    ),
  deleteNode: (id: string) =>
    routerFetch<{ readonly success?: boolean }>(
      `/api/nine-router/nodes/${encodeURIComponent(id)}/delete`,
      { method: "POST" },
    ),
  getModels: (options?: { readonly kind?: string; readonly refresh?: boolean }) => {
    const searchParams: Record<string, string> = {};
    if (options?.kind) searchParams.kind = options.kind;
    if (options?.refresh) searchParams.refresh = "1";
    return routerFetch<NineRouterModelsResponse>(
      "/api/nine-router/models",
      Object.keys(searchParams).length > 0 ? { searchParams } : undefined,
    );
  },
  refreshModels: (kind?: string) =>
    routerFetch<NineRouterModelsResponse>("/api/nine-router/models/refresh", {
      method: "POST",
      body: kind ? { kind } : {},
    }),
  getUsage: () => routerFetch<Record<string, unknown>>("/api/nine-router/usage"),
  getLogs: () => routerFetch<{ readonly lines: ReadonlyArray<string> }>("/api/nine-router/logs"),
  startOAuth: (
    provider: string,
    body?: {
      readonly oauthMeta?: Record<string, string>;
      readonly idcConfig?: { readonly startUrl?: string; readonly region?: string };
      readonly reconnectConnectionId?: string;
    },
  ) =>
    routerFetch<NineRouterOAuthSession>(
      `/api/nine-router/oauth/${encodeURIComponent(provider)}/start`,
      { method: "POST", body: body ?? {} },
    ),
  getOAuthStatus: (provider: string, sessionId?: string) =>
    routerFetch<NineRouterOAuthSession>(
      `/api/nine-router/oauth/${encodeURIComponent(provider)}/status`,
      sessionId ? { searchParams: { sessionId } } : undefined,
    ),
  completeOAuth: (
    provider: string,
    body: {
      readonly sessionId?: string;
      readonly input: string;
      readonly mode?: "callback" | "manual-code" | "paste-token";
    },
  ) =>
    routerFetch<NineRouterOAuthSession>(
      `/api/nine-router/oauth/${encodeURIComponent(provider)}/complete`,
      { method: "POST", body },
    ),
  cancelOAuth: (provider: string, sessionId?: string) =>
    routerFetch<{ readonly cancelled: boolean }>(
      `/api/nine-router/oauth/${encodeURIComponent(provider)}/cancel`,
      { method: "POST", body: sessionId ? { sessionId } : {} },
    ),
};
