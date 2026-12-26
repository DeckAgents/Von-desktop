// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off globalFetch:off extendsNativeError:off effectFnOpportunity:off runEffectInsideEffect:off
// Managed headless 9Router sidecar service + typed management API client.
// Activated solely by `nativeAiLoopEnabled === true`. Binds to 127.0.0.1 with a
// per-launch bearer token and stores all state under `<stateDir>/9router`.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { ServerSettings } from "@von/contracts";
import type { ModelEndpointConfig } from "@von/opencode-loop/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../runtime/serverSettings.ts";
import {
  enrichCatalogResponse,
  groupRouterModels,
  type NineRouterCatalogResponse,
  type NineRouterGroupedModels,
} from "./NineRouterCatalog.ts";
import {
  collectSeedEntriesFromSettings,
  readMigrationMarker,
  runOneTimeMigration,
  type NineRouterMigrationEntry,
  type NineRouterMigrationResult,
  type NineRouterReconnectHint,
} from "./NineRouterMigration.ts";
import {
  NineRouterOAuthManager,
  type CompleteOAuthInput,
  type OAuthSessionSnapshot,
  type StartOAuthInput,
} from "./NineRouterOAuth.ts";
import {
  allocateFreeLoopbackPort,
  assertSafeNineRouterDataDir,
  buildSanitizedRouterEnv,
  detectNineRouterEntrypoint,
  generateLaunchToken,
  isRunningUnderElectron,
  killProcessTree,
  makeRouterLogWriter,
  normalizeOpenAiBaseUrl,
  probeHealth,
  redactRouterSecrets,
  resolveNineRouterVendorDir,
} from "./NineRouterRuntime.ts";

export {
  collectSeedEntriesFromSettings,
  detectNineRouterEntrypoint,
  resolveNineRouterVendorDir,
  type NineRouterCatalogResponse,
  type NineRouterGroupedModels,
  type NineRouterMigrationEntry,
  type NineRouterMigrationResult,
  type NineRouterReconnectHint,
  type OAuthSessionSnapshot,
};

export type NineRouterState = "stopped" | "starting" | "running" | "error";

export interface NineRouterStatus {
  readonly state: NineRouterState;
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

export interface NineRouterConnectionInput {
  readonly id?: string | undefined;
  readonly provider: string;
  readonly apiKey?: string | undefined;
  readonly name?: string | undefined;
  readonly displayName?: string | undefined;
  readonly defaultModel?: string | undefined;
  readonly allowOverwrite?: boolean | undefined;
  readonly providerSpecificData?: Record<string, unknown> | undefined;
}

export interface NineRouterNodeInput {
  readonly name: string;
  readonly prefix: string;
  readonly type: "openai-compatible" | "anthropic-compatible" | "custom-embedding";
  readonly apiType?: "chat" | "responses" | undefined;
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
}

export class NineRouterError extends Error {
  readonly _tag = "NineRouterError" as const;
  readonly status?: number | undefined;

  constructor(message: string, options?: { readonly cause?: unknown; readonly status?: number }) {
    super(message, options);
    this.name = "NineRouterError";
    this.status = options?.status;
  }
}

export interface NineRouterServiceShape {
  readonly getStatus: () => Effect.Effect<NineRouterStatus>;
  readonly ensureRunning: () => Effect.Effect<ModelEndpointConfig | undefined, NineRouterError>;
  readonly resolveEndpoint: (
    model: string,
  ) => Effect.Effect<ModelEndpointConfig | undefined, NineRouterError>;
  readonly restart: () => Effect.Effect<NineRouterStatus, NineRouterError>;
  readonly stop: () => Effect.Effect<void>;
  readonly healthCheck: () => Effect.Effect<boolean>;
  readonly getCatalog: (
    refresh?: boolean,
  ) => Effect.Effect<NineRouterCatalogResponse, NineRouterError>;
  readonly listProviders: (
    includeModels?: boolean,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly createProvider: (
    input: NineRouterConnectionInput,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly validateProvider: (input: {
    readonly provider: string;
    readonly apiKey?: string | undefined;
    readonly providerSpecificData?: Record<string, unknown> | undefined;
  }) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly deleteProvider: (id: string) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly testProvider: (id: string) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly getProviderModels: (
    id: string,
    refresh?: boolean,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly webLogin: (
    input: Record<string, unknown>,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly getWebLoginStatus: (
    provider: string,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly cancelWebLogin: (
    provider: string,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly autoImportCursor: () => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly importCursor: (
    input: Record<string, unknown>,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly gitlabPat: (
    input: Record<string, unknown>,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly listNodes: () => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly createNode: (
    input: NineRouterNodeInput,
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly deleteNode: (id: string) => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly listModels: (options?: {
    readonly kind?: string | undefined;
    readonly refresh?: boolean | undefined;
  }) => Effect.Effect<
    NineRouterGroupedModels & { readonly object: "list"; readonly data: ReadonlyArray<unknown> },
    NineRouterError
  >;
  readonly getUsageStats: () => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly getUsageHistory: () => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly getProviderUsage: () => Effect.Effect<Record<string, unknown>, NineRouterError>;
  readonly getRecentLogs: () => Effect.Effect<ReadonlyArray<string>>;
  readonly getReconnectHints: () => Effect.Effect<ReadonlyArray<NineRouterReconnectHint>>;
  readonly startOAuth: (
    input: StartOAuthInput,
  ) => Effect.Effect<OAuthSessionSnapshot, NineRouterError>;
  readonly getOAuthStatus: (
    provider: string,
    sessionId?: string,
  ) => Effect.Effect<OAuthSessionSnapshot | null>;
  readonly completeOAuth: (
    provider: string,
    input: CompleteOAuthInput,
  ) => Effect.Effect<OAuthSessionSnapshot, NineRouterError>;
  readonly cancelOAuth: (provider: string, sessionId?: string) => Effect.Effect<boolean>;
  readonly seedFromSettings: (
    settings: ServerSettings,
  ) => Effect.Effect<NineRouterMigrationResult, NineRouterError>;
  readonly callRouterApi: (
    apiPath: string,
    init?: { readonly method?: string; readonly body?: unknown; readonly timeoutMs?: number },
  ) => Effect.Effect<Record<string, unknown>, NineRouterError>;
}

export class NineRouterService extends Context.Service<NineRouterService, NineRouterServiceShape>()(
  "von/provider/NineRouterService",
) {}

export interface MakeNineRouterServiceOptions {
  readonly stateDir: string;
  readonly vendorDir?: string | undefined;
  readonly getSettings: () => Effect.Effect<ServerSettings>;
  readonly nodeExecutable?: string | undefined;
  readonly startupTimeoutMs?: number | undefined;
  readonly maxRestarts?: number | undefined;
}

const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const MODELS_CACHE_TTL_MS = 30 * 1000;

// oxlint-disable-next-line deckcode/prefer-effect-fn -- exported factory returns Scoped Effect
export function makeNineRouterService(
  options: MakeNineRouterServiceOptions,
): Effect.Effect<NineRouterServiceShape, never, Scope.Scope> {
  return Effect.gen(function* () {
    const rawDataDir = NodePath.join(options.stateDir, "9router");
    const dataDir = assertSafeNineRouterDataDir(rawDataDir);
    const vendorDir = resolveNineRouterVendorDir(options.vendorDir);
    const useElectronNode = !options.nodeExecutable && isRunningUnderElectron();
    const nodeBin = options.nodeExecutable ?? process.execPath;
    const startupTimeoutMs = options.startupTimeoutMs ?? 45_000;
    const maxRestarts = options.maxRestarts ?? 3;
    const logWriter = makeRouterLogWriter(dataDir);

    let state: NineRouterState = "stopped";
    let child: NodeChildProcess.ChildProcess | null = null;
    let currentPort: number | null = null;
    let currentOrigin: string | null = null;
    let currentToken: string | null = null;
    let lastError: string | null = null;
    let startedAt: number | null = null;
    let restartCount = 0;
    let stopping = false;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let startingPromise: Promise<ModelEndpointConfig | undefined> | null = null;
    let seededOnce = false;
    let catalogCache: { data: NineRouterCatalogResponse; expiresAt: number } | null = null;
    const modelsCache = new Map<string, { raw: Record<string, unknown>; expiresAt: number }>();

    const getKnownSecrets = (): ReadonlyArray<string> => (currentToken ? [currentToken] : []);

    const getStatusSnapshot = (settings: ServerSettings): NineRouterStatus => {
      const entry = detectNineRouterEntrypoint(vendorDir);
      const marker = readMigrationMarker(dataDir);
      return {
        state,
        enabled: settings.nativeAiLoopEnabled === true,
        origin: currentOrigin,
        baseUrl: currentOrigin ? normalizeOpenAiBaseUrl(currentOrigin) : null,
        port: currentPort,
        pid: child?.pid ?? null,
        dataDir,
        logPath: logWriter.logPath,
        vendorDir,
        buildMode: entry.mode,
        lastError,
        startedAt,
        restartCount,
        reconnectHints: marker?.skippedOAuth ?? [],
      };
    };

    const apiFetch = async (
      targetOrigin: string,
      token: string | null,
      apiPath: string,
      init?: {
        readonly method?: string;
        readonly body?: unknown;
        readonly timeoutMs?: number;
        readonly signal?: AbortSignal;
      },
    ): Promise<Record<string, unknown>> => {
      const url = `${targetOrigin}${apiPath}`;
      const headers = new Headers();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
        headers.set("x-von-router-token", token);
      }
      let bodyStr: string | undefined;
      if (init?.body !== undefined) {
        headers.set("Content-Type", "application/json");
        bodyStr = JSON.stringify(init.body);
      }
      const res = await fetch(url, {
        method: init?.method ?? (bodyStr !== undefined ? "POST" : "GET"),
        headers,
        ...(bodyStr !== undefined ? { body: bodyStr } : {}),
        signal: init?.signal ?? AbortSignal.timeout(init?.timeoutMs ?? 20_000),
      });
      const text = await res.text();
      let json: unknown = {};
      if (text.trim().length > 0) {
        try {
          json = JSON.parse(text);
        } catch {
          json = { raw: text };
        }
      }
      if (!res.ok) {
        const rawMsg =
          json && typeof json === "object" && "error" in json
            ? typeof (json as { error?: unknown }).error === "string"
              ? (json as { error: string }).error
              : typeof (json as { error?: { message?: unknown } }).error?.message === "string"
                ? String((json as { error: { message: string } }).error.message)
                : `9Router API ${apiPath} failed with HTTP ${res.status}`
            : `9Router API ${apiPath} failed with HTTP ${res.status}`;
        throw new NineRouterError(redactRouterSecrets(rawMsg, getKnownSecrets()), {
          status: res.status,
        });
      }
      return json && typeof json === "object" && !Array.isArray(json)
        ? (json as Record<string, unknown>)
        : { data: json };
    };

    const getConnectionTarget = async (): Promise<{ origin: string; token: string | null }> => {
      if (!currentOrigin) {
        const started = await startIfNeeded();
        if (!started || !currentOrigin) {
          throw new NineRouterError(
            lastError ?? "Built-in AI loop is disabled or 9Router sidecar is not running.",
          );
        }
      }
      return { origin: currentOrigin, token: currentToken };
    };

    const forceRefreshConnectionModels = async (
      origin: string,
      token: string | null,
      connectionId: string | undefined,
    ): Promise<void> => {
      modelsCache.clear();
      if (!connectionId) return;
      await apiFetch(origin, token, `/api/providers/${encodeURIComponent(connectionId)}/models`, {
        method: "POST",
        timeoutMs: 12_000,
      }).catch(() => {});
      modelsCache.clear();
    };

    const oauthManager = new NineRouterOAuthManager(
      async (apiPath, init) => {
        const { origin, token } = await getConnectionTarget();
        const res = await apiFetch(origin, token, apiPath, init);
        if (apiPath.includes("/exchange") || apiPath.includes("/poll")) {
          modelsCache.clear();
        }
        return res;
      },
      {
        onConnected: (connectionId) => {
          modelsCache.clear();
          if (connectionId && currentOrigin) {
            void forceRefreshConnectionModels(currentOrigin, currentToken, connectionId);
          }
        },
      },
    );

    const stopChild = async (): Promise<void> => {
      stopping = true;
      if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      await oauthManager.cancelAll().catch(() => {});
      const proc = child;
      child = null;
      currentOrigin = null;
      currentPort = null;
      currentToken = null;
      startedAt = null;
      modelsCache.clear();
      state = "stopped";
      if (!proc || proc.exitCode !== null) return;
      await killProcessTree(proc);
    };

    const seedOnceInternal = async (
      origin: string,
      token: string | null,
      settings: ServerSettings,
    ): Promise<NineRouterMigrationResult> =>
      runOneTimeMigration({
        dataDir,
        settings,
        createNode: (payload) =>
          apiFetch(origin, token, "/api/provider-nodes", { method: "POST", body: payload }),
        createConnection: (payload) =>
          apiFetch(origin, token, "/api/providers", { method: "POST", body: payload }),
      });

    const startIfNeeded = async (): Promise<ModelEndpointConfig | undefined> => {
      const fullSettings = await Effect.runPromise(options.getSettings());
      if (fullSettings.nativeAiLoopEnabled !== true) return undefined;
      const defaultModel = fullSettings.nineRouter.defaultModel.trim() || "auto";

      if (child && child.exitCode === null && currentOrigin && state === "running") {
        if (await probeHealth(currentOrigin)) {
          return {
            protocol: "openai-chat",
            baseUrl: normalizeOpenAiBaseUrl(currentOrigin),
            apiKey: currentToken ?? undefined,
            model: defaultModel,
          };
        }
      }

      if (startingPromise) return startingPromise;

      startingPromise = (async () => {
        stopping = false;
        state = "starting";
        lastError = null;
        try {
          const entry = detectNineRouterEntrypoint(vendorDir);
          if (entry.mode === "missing" || !entry.scriptPath || !entry.cwd) {
            throw new NineRouterError(
              `9Router engine files are missing (checked ${vendorDir ?? "vendor/9router"}). Rebuild the app or run npm run build in vendor/9router.`,
            );
          }

          assertSafeNineRouterDataDir(dataDir);
          NodeFS.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
          const port =
            fullSettings.nineRouter.port > 0
              ? fullSettings.nineRouter.port
              : await allocateFreeLoopbackPort();
          const token = generateLaunchToken();
          const origin = `http://127.0.0.1:${port}`;
          const args =
            entry.mode === "standalone"
              ? [entry.scriptPath]
              : [entry.scriptPath, "-H", "127.0.0.1", "-p", String(port)];

          const proc = NodeChildProcess.spawn(nodeBin, args, {
            cwd: entry.cwd,
            env: buildSanitizedRouterEnv({
              port,
              dataDir,
              token,
              useElectronAsNode: useElectronNode,
            }),
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
            // oxlint-disable-next-line deckcode/no-global-process-runtime -- POSIX process-group detach flag
            detached: process.platform !== "win32",
          });

          let stderrBuf = "";
          proc.stdout?.on("data", (chunk) => {
            logWriter.append("stdout", String(chunk), [token]);
          });
          proc.stderr?.on("data", (chunk) => {
            const text = String(chunk);
            stderrBuf = redactRouterSecrets((stderrBuf + text).slice(-3000), [token]);
            logWriter.append("stderr", text, [token]);
          });

          child = proc;
          currentPort = port;
          currentOrigin = origin;
          currentToken = token;

          proc.once("exit", (code, signal) => {
            if (child === proc) {
              child = null;
              currentOrigin = null;
              currentPort = null;
              currentToken = null;
              startedAt = null;
              if (!stopping) {
                state = "error";
                lastError =
                  `9Router exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}). ${stderrBuf.trim()}`.trim();
                if (restartCount < maxRestarts) {
                  restartCount += 1;
                  const delayMs = Math.min(10_000, 1000 * 2 ** (restartCount - 1));
                  restartTimer = setTimeout(() => {
                    restartTimer = null;
                    if (!stopping) {
                      void startIfNeeded().catch(() => {});
                    }
                  }, delayMs);
                }
              }
            }
          });

          const deadline = Date.now() + startupTimeoutMs;
          while (Date.now() < deadline) {
            if (stopping) {
              await killProcessTree(proc);
              return undefined;
            }
            if (proc.exitCode !== null) {
              throw new NineRouterError(
                `9Router exited during startup (code=${proc.exitCode}). ${stderrBuf.trim()}`.trim(),
              );
            }
            if (await probeHealth(origin)) {
              state = "running";
              startedAt = Date.now();
              restartCount = 0;
              if (!seededOnce) {
                seededOnce = true;
                await seedOnceInternal(origin, token, fullSettings).catch(() => {});
              }
              return {
                protocol: "openai-chat",
                baseUrl: normalizeOpenAiBaseUrl(origin),
                apiKey: token,
                model: defaultModel,
              };
            }
            await new Promise((r) => setTimeout(r, 250));
          }

          await stopChild();
          throw new NineRouterError(
            `Timed out waiting for 9Router health check at ${origin}/api/health. ${stderrBuf.trim()}`.trim(),
          );
        } catch (err) {
          state = "error";
          lastError = redactRouterSecrets(
            err instanceof Error ? err.message : String(err),
            getKnownSecrets(),
          );
          throw err instanceof NineRouterError
            ? err
            : new NineRouterError(lastError, { cause: err });
        } finally {
          startingPromise = null;
        }
      })();

      return startingPromise;
    };

    yield* Effect.addFinalizer(() => Effect.promise(() => stopChild()));

    const wrapFetch = <T>(fn: (origin: string, token: string | null) => Promise<T>) =>
      Effect.tryPromise({
        try: async () => {
          const { origin, token } = await getConnectionTarget();
          return await fn(origin, token);
        },
        catch: (err) =>
          err instanceof NineRouterError
            ? err
            : new NineRouterError(
                redactRouterSecrets(
                  err instanceof Error ? err.message : String(err),
                  getKnownSecrets(),
                ),
                { cause: err },
              ),
      });

    return NineRouterService.of({
      getStatus: () => options.getSettings().pipe(Effect.map(getStatusSnapshot)),
      ensureRunning: () =>
        Effect.tryPromise({
          try: () => startIfNeeded(),
          catch: (err) =>
            err instanceof NineRouterError
              ? err
              : new NineRouterError(err instanceof Error ? err.message : String(err), {
                  cause: err,
                }),
        }),
      resolveEndpoint: (model) =>
        Effect.tryPromise({
          try: async () => {
            const ep = await startIfNeeded();
            if (!ep) return undefined;
            const settings = await Effect.runPromise(options.getSettings());
            const trimmedModel = model.trim() || settings.nineRouter.defaultModel.trim() || "auto";
            return { ...ep, model: trimmedModel };
          },
          catch: (err) =>
            err instanceof NineRouterError
              ? err
              : new NineRouterError(err instanceof Error ? err.message : String(err), {
                  cause: err,
                }),
        }),
      restart: () =>
        Effect.tryPromise({
          try: async () => {
            await stopChild();
            restartCount = 0;
            await startIfNeeded();
            const settings = await Effect.runPromise(options.getSettings());
            return getStatusSnapshot(settings);
          },
          catch: (err) =>
            err instanceof NineRouterError
              ? err
              : new NineRouterError(err instanceof Error ? err.message : String(err), {
                  cause: err,
                }),
        }),
      stop: () => Effect.promise(() => stopChild()),
      healthCheck: () =>
        Effect.tryPromise({
          try: async () => {
            const { origin } = await getConnectionTarget();
            return await probeHealth(origin);
          },
          catch: () => false,
        }).pipe(Effect.orElseSucceed(() => false)),
      getCatalog: (refresh = false) =>
        wrapFetch(async (origin, token) => {
          if (!refresh && catalogCache && catalogCache.expiresAt > Date.now()) {
            return catalogCache.data;
          }
          const raw = await apiFetch(origin, token, "/api/von/catalog");
          const enriched = enrichCatalogResponse(raw);
          catalogCache = { data: enriched, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS };
          return enriched;
        }),
      listProviders: (includeModels = true) =>
        wrapFetch((origin, token) =>
          apiFetch(
            origin,
            token,
            includeModels ? "/api/providers?include=models" : "/api/providers",
          ),
        ),
      createProvider: (input) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(origin, token, "/api/providers", {
            method: "POST",
            body: { ...input, allowOverwrite: input.allowOverwrite !== false },
          });
          const conn = res["connection"] as { id?: unknown } | undefined;
          const connId =
            typeof conn?.id === "string"
              ? conn.id
              : typeof res["id"] === "string"
                ? res["id"]
                : undefined;
          await forceRefreshConnectionModels(origin, token, connId);
          return res;
        }),
      validateProvider: (input) =>
        wrapFetch((origin, token) =>
          apiFetch(origin, token, "/api/providers/validate", { method: "POST", body: input }),
        ),
      deleteProvider: (id) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(origin, token, `/api/providers/${encodeURIComponent(id)}`, {
            method: "DELETE",
          });
          modelsCache.clear();
          return res;
        }),
      testProvider: (id) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(
            origin,
            token,
            `/api/providers/${encodeURIComponent(id)}/test`,
            {
              method: "POST",
            },
          );
          if (res["valid"] === true) {
            await apiFetch(origin, token, `/api/providers/${encodeURIComponent(id)}/models`, {
              method: "POST",
            }).catch(() => {});
            modelsCache.clear();
          }
          return res;
        }),
      getProviderModels: (id, refresh = false) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(
            origin,
            token,
            `/api/providers/${encodeURIComponent(id)}/models`,
            {
              method: refresh ? "POST" : "GET",
            },
          );
          if (refresh) modelsCache.clear();
          return res;
        }),
      webLogin: (input) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(origin, token, "/api/providers/web-login", {
            method: "POST",
            body: input,
            timeoutMs: 30_000,
          });
          modelsCache.clear();
          return res;
        }),
      getWebLoginStatus: (provider) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(
            origin,
            token,
            `/api/providers/web-login?provider=${encodeURIComponent(provider)}`,
          );
          if (res["status"] === "success") {
            const connId =
              typeof res["connectionId"] === "string" ? res["connectionId"] : undefined;
            await forceRefreshConnectionModels(origin, token, connId);
          }
          return res;
        }),
      cancelWebLogin: (provider) =>
        wrapFetch((origin, token) =>
          apiFetch(
            origin,
            token,
            `/api/providers/web-login?provider=${encodeURIComponent(provider)}`,
            {
              method: "DELETE",
            },
          ),
        ),
      autoImportCursor: () =>
        wrapFetch((origin, token) =>
          apiFetch(origin, token, "/api/oauth/cursor/auto-import", { method: "GET" }),
        ),
      importCursor: (input) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(origin, token, "/api/oauth/cursor/import", {
            method: "POST",
            body: input,
          });
          const conn = res["connection"] as { id?: unknown } | undefined;
          await forceRefreshConnectionModels(
            origin,
            token,
            typeof conn?.id === "string" ? conn.id : undefined,
          );
          return res;
        }),
      gitlabPat: (input) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(origin, token, "/api/oauth/gitlab/pat", {
            method: "POST",
            body: input,
          });
          const conn = res["connection"] as { id?: unknown } | undefined;
          await forceRefreshConnectionModels(
            origin,
            token,
            typeof conn?.id === "string" ? conn.id : undefined,
          );
          return res;
        }),
      listNodes: () => wrapFetch((origin, token) => apiFetch(origin, token, "/api/provider-nodes")),
      createNode: (input) =>
        wrapFetch(async (origin, token) => {
          const nodeRes = await apiFetch(origin, token, "/api/provider-nodes", {
            method: "POST",
            body: {
              name: input.name,
              prefix: input.prefix,
              type: input.type,
              ...(input.apiType ? { apiType: input.apiType } : {}),
              baseUrl: input.baseUrl,
            },
          });
          const node = nodeRes["node"] as { id?: string } | undefined;
          let connection: Record<string, unknown> | undefined;
          if (node?.id && input.apiKey !== undefined) {
            const connRes = await apiFetch(origin, token, "/api/providers", {
              method: "POST",
              body: {
                provider: node.id,
                apiKey: input.apiKey.trim() || "local",
                name: input.name,
                allowOverwrite: true,
              },
            });
            connection = connRes["connection"] as Record<string, unknown> | undefined;
          }
          modelsCache.clear();
          return { node: node ?? nodeRes, ...(connection ? { connection } : {}) };
        }),
      deleteNode: (id) =>
        wrapFetch(async (origin, token) => {
          const res = await apiFetch(
            origin,
            token,
            `/api/provider-nodes/${encodeURIComponent(id)}`,
            {
              method: "DELETE",
            },
          );
          modelsCache.clear();
          return res;
        }),
      listModels: (opts) =>
        wrapFetch(async (origin, token) => {
          const cacheKey = opts?.kind ?? "llm";
          const cached = modelsCache.get(cacheKey);
          if (!opts?.refresh && cached && cached.expiresAt > Date.now()) {
            const grouped = groupRouterModels(cached.raw);
            return { object: "list" as const, data: grouped.models, ...grouped };
          }
          const qs = opts?.kind ? `?kind=${encodeURIComponent(opts.kind)}` : "";
          const raw = await apiFetch(origin, token, `/v1/models${qs}`);
          modelsCache.set(cacheKey, { raw, expiresAt: Date.now() + MODELS_CACHE_TTL_MS });
          const grouped = groupRouterModels(raw);
          return { object: "list" as const, data: grouped.models, ...grouped };
        }),
      getUsageStats: () =>
        wrapFetch((origin, token) => apiFetch(origin, token, "/api/usage/stats")),
      getUsageHistory: () =>
        wrapFetch((origin, token) => apiFetch(origin, token, "/api/usage/history")),
      getProviderUsage: () =>
        wrapFetch((origin, token) => apiFetch(origin, token, "/api/usage/providers")),
      getRecentLogs: () => Effect.sync(() => logWriter.getRecentLines()),
      getReconnectHints: () => Effect.sync(() => readMigrationMarker(dataDir)?.skippedOAuth ?? []),
      startOAuth: (input) =>
        Effect.tryPromise({
          try: async () => {
            await getConnectionTarget();
            return await oauthManager.start(input);
          },
          catch: (err) =>
            err instanceof NineRouterError
              ? err
              : new NineRouterError(err instanceof Error ? err.message : String(err), {
                  cause: err,
                }),
        }),
      getOAuthStatus: (provider, sessionId) =>
        Effect.sync(() => {
          const snap = oauthManager.getStatus(provider, sessionId);
          if (snap?.status === "done") modelsCache.clear();
          return snap;
        }),
      completeOAuth: (provider, input) =>
        Effect.tryPromise({
          try: () => oauthManager.complete(provider, input),
          catch: (err) =>
            err instanceof NineRouterError
              ? err
              : new NineRouterError(err instanceof Error ? err.message : String(err), {
                  cause: err,
                }),
        }),
      cancelOAuth: (provider, sessionId) =>
        Effect.promise(() => oauthManager.cancel(provider, sessionId)),
      seedFromSettings: (settings) =>
        wrapFetch((origin, token) => seedOnceInternal(origin, token, settings)),
      callRouterApi: (apiPath, init) =>
        wrapFetch((origin, token) => apiFetch(origin, token, apiPath, init)),
    });
  });
}

export const layer: Layer.Layer<
  NineRouterService,
  never,
  ServerConfig.ServerConfig | ServerSettingsService
> = Layer.effect(
  NineRouterService,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const settingsService = yield* ServerSettingsService;
    const service = yield* makeNineRouterService({
      stateDir: config.stateDir,
      getSettings: () => settingsService.getSettings.pipe(Effect.orDie),
    });

    // React immediately when the single switch `nativeAiLoopEnabled` toggles.
    const changes = yield* settingsService.subscribeChanges;
    yield* Stream.runForEach(changes, (next) =>
      next.nativeAiLoopEnabled ? Effect.void : service.stop(),
    ).pipe(Effect.forkScoped);

    return service;
  }),
);
