// Typed catalog & model-grouping helpers for Von's headless 9Router backend.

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
  readonly category: "free" | "freeTier" | "oauth" | "apikey" | "webCookie" | string;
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
  /** Derived OAuth flow hint so the UI knows whether to show browser/device/proxy/manual controls. */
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

/** Device-code OAuth providers matching 9Router's OAuth flow registry. */
export const DEVICE_CODE_OAUTH_PROVIDERS: ReadonlySet<string> = new Set([
  "github",
  "kiro",
  "kimi",
  "kimi-coding",
  "kilocode",
  "codebuddy-cn",
  "codebuddy-intl",
  "qoder",
  "qoder-cn",
  "grok-cli",
  "muse",
  "glm",
  "minimax-code",
  "minimax-code-global",
  "nous",
  "opencode-go",
  "opencode-zen",
  "opendesign-go",
]);

/** Dynamic-port loopback callback proxy OAuth providers. */
export const PROXY_OAUTH_PROVIDERS: ReadonlySet<string> = new Set([
  "trae",
  "windsurf",
  "zed",
  "google-ai-plan",
]);

/** Fixed-port loopback callback OAuth providers. */
export const FIXED_PORT_OAUTH_PROVIDERS: Readonly<
  Record<string, { readonly port: number; readonly redirectUri: string }>
> = {
  codex: { port: 1455, redirectUri: "http://localhost:1455/auth/callback" },
  chatgpt: { port: 1456, redirectUri: "http://127.0.0.1:1456/auth/callback" },
  xai: { port: 56121, redirectUri: "http://127.0.0.1:56121/callback" },
};

export function classifyOAuthFlow(
  provider: Pick<NineRouterCatalogProvider, "id" | "category" | "authModes" | "hasOAuth">,
): "authorization_code" | "device_code" | "proxy_oauth" | "import_token" | "cookie" | null {
  if (provider.category === "webCookie" || provider.authModes.includes("cookie")) {
    return "cookie";
  }
  if (!provider.hasOAuth && !provider.authModes.includes("oauth")) return null;
  if (provider.id === "cursor") return "import_token";
  if (DEVICE_CODE_OAUTH_PROVIDERS.has(provider.id)) return "device_code";
  if (PROXY_OAUTH_PROVIDERS.has(provider.id)) return "proxy_oauth";
  return "authorization_code";
}

export function enrichCatalogResponse(raw: Record<string, unknown>): NineRouterCatalogResponse {
  const providersRaw = Array.isArray(raw["providers"]) ? raw["providers"] : [];
  const providers: NineRouterCatalogProvider[] = providersRaw
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
    .map((p) => {
      const typed = p as unknown as NineRouterCatalogProvider;
      return {
        ...typed,
        oauthFlow: classifyOAuthFlow(typed),
      };
    });
  const customNodeTypes = Array.isArray(raw["customNodeTypes"])
    ? (raw["customNodeTypes"] as NineRouterCustomNodeType[])
    : [];
  const countsRaw =
    raw["counts"] && typeof raw["counts"] === "object"
      ? (raw["counts"] as Record<string, unknown>)
      : {};
  return {
    providers,
    customNodeTypes,
    counts: {
      total: typeof countsRaw["total"] === "number" ? countsRaw["total"] : providers.length,
      visible:
        typeof countsRaw["visible"] === "number"
          ? countsRaw["visible"]
          : providers.filter((p) => !p.hidden).length,
      llm:
        typeof countsRaw["llm"] === "number"
          ? countsRaw["llm"]
          : providers.filter((p) => p.serviceKinds.includes("llm")).length,
    },
  };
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

export interface NineRouterGroupedModels {
  readonly models: ReadonlyArray<NineRouterModelEntry>;
  readonly groups: ReadonlyArray<{
    readonly providerKey: string;
    readonly models: ReadonlyArray<NineRouterModelEntry>;
  }>;
}

/** Strips any combo entries (defense-in-depth) and groups models by provider alias. */
export function groupRouterModels(raw: Record<string, unknown>): NineRouterGroupedModels {
  const list = Array.isArray(raw["data"]) ? raw["data"] : [];
  const models: NineRouterModelEntry[] = [];
  const byOwner = new Map<string, NineRouterModelEntry[]>();

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec["id"] === "string" ? rec["id"].trim() : "";
    const ownedBy = typeof rec["owned_by"] === "string" ? rec["owned_by"].trim() : "other";
    if (!id || ownedBy === "combo") continue;
    const entry: NineRouterModelEntry = {
      id,
      owned_by: ownedBy,
      ...(typeof rec["kind"] === "string" ? { kind: rec["kind"] } : {}),
      ...(typeof rec["context_length"] === "number"
        ? { context_length: rec["context_length"] }
        : {}),
      ...(typeof rec["max_completion_tokens"] === "number"
        ? { max_completion_tokens: rec["max_completion_tokens"] }
        : {}),
      ...(rec["capabilities"] && typeof rec["capabilities"] === "object"
        ? { capabilities: rec["capabilities"] as Record<string, unknown> }
        : {}),
      ...(Array.isArray(rec["thinking_levels"])
        ? {
            thinking_levels: rec["thinking_levels"].filter(
              (v): v is string => typeof v === "string",
            ),
          }
        : {}),
    };
    models.push(entry);
    const bucket = byOwner.get(ownedBy) ?? [];
    bucket.push(entry);
    byOwner.set(ownedBy, bucket);
  }

  return {
    models,
    groups: [...byOwner.entries()].map(([providerKey, items]) => ({
      providerKey,
      models: items,
    })),
  };
}
