import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ExecutionEnvironmentDescriptor,
  type ExecutionEnvironmentPlatformOs,
  type ServerConfig,
  type ServerConfigStreamEvent,
  type ServerProvider,
  type ServerProviderModel,
  type TrimmedNonEmptyString as TrimmedNonEmptyStringSchema,
} from "@deckcode/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

type TrimmedNonEmptyString = typeof TrimmedNonEmptyStringSchema.Type;

import type { VonConnectionRegistration } from "../connection/catalog.ts";
import type { ConnectionAttemptError } from "../connection/model.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createVonRpcClient, type VonRpcClientHooks } from "./client.ts";
import { createVonCommandDispatcher } from "./commands.ts";
import { vonTransientError } from "./errors.ts";
import { createVonEventBus, type VonEventBus } from "./events.ts";
import { createVonHttpClientFromRegistration, type VonHttpClient } from "./http.ts";
import {
  toTrimmedNonEmpty,
  VON_PROVIDER_DRIVER_KIND,
  VON_PROVIDER_INSTANCE_ID,
} from "./projection.ts";
import { createVonProjectCache, type VonProjectCache } from "./shell.ts";
import type { VonModelInfo, VonProviderInfo, VonServerInfo } from "./types.ts";

function detectOs(): ExecutionEnvironmentPlatformOs {
  if (typeof process === "undefined") return "unknown";
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- client-runtime stays browser-safe; HostProcess imports node:* modules
  switch (process.platform) {
    case "darwin":
      return "darwin";
    case "linux":
      return "linux";
    case "win32":
      return "windows";
    default:
      return "unknown";
  }
}

function detectArch(): "arm64" | "x64" | "other" {
  if (typeof process === "undefined") return "other";
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- client-runtime stays browser-safe; HostProcess imports node:* modules
  switch (process.arch) {
    case "arm64":
      return "arm64";
    case "x64":
      return "x64";
    default:
      return "other";
  }
}

function mapVonModelsToServerProviderModels(
  models: ReadonlyArray<VonModelInfo>,
): ReadonlyArray<ServerProviderModel> {
  return models.map((model) => {
    const slug = model.providerID ? `${model.providerID}/${model.id}` : model.id;
    return {
      slug: toTrimmedNonEmpty(slug, model.id),
      name: toTrimmedNonEmpty(model.name ?? model.id, model.id),
      isCustom: false,
      ...(model.default === true ? { isDefault: true } : {}),
      capabilities: null,
    };
  });
}

function buildVonProvider(
  providers: ReadonlyArray<VonProviderInfo>,
  models: ReadonlyArray<VonModelInfo>,
): ServerProvider {
  const providerModels = mapVonModelsToServerProviderModels(models);
  return {
    instanceId: VON_PROVIDER_INSTANCE_ID,
    driver: VON_PROVIDER_DRIVER_KIND,
    displayName: "Von CLI" as TrimmedNonEmptyString,
    enabled: true,
    installed: true,
    version: null,
    status: providers.length > 0 || models.length > 0 ? "ready" : "warning",
    auth: {
      status: "authenticated",
    },
    checkedAt: DateTime.formatIso(DateTime.nowUnsafe()) as NonNullable<ServerConfig["serverTime"]>,
    models: providerModels,
    slashCommands: [],
    skills: [],
  } as ServerProvider;
}

export async function buildVonServerConfig(options: {
  readonly http: Pick<
    VonHttpClient,
    "getServerInfo" | "getConfig" | "listProviders" | "listModels"
  >;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly version?: string | undefined;
  readonly directory?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<{
  readonly info: VonServerInfo;
  readonly config: ServerConfig;
}> {
  const [info, _configEntries, providers, models] = await Promise.all([
    options.http.getServerInfo(options.signal),
    options.http.getConfig(options.directory, options.signal).catch(() => []),
    options.http.listProviders(options.directory, options.signal).catch(() => []),
    options.http.listModels(options.directory, options.signal).catch(() => []),
  ]);

  const environment: ExecutionEnvironmentDescriptor = {
    environmentId: options.environmentId,
    label: options.label,
    platform: {
      os: detectOs(),
      arch: detectArch(),
      machine: "desktop",
    },
    serverVersion: info.version || options.version || "unknown",
    orchestrationProtocolVersion: 2,
    capabilities: {
      repositoryIdentity: false,
      connectionProbe: true,
      accessTokenRenewal: false,
      attachmentUploads: true,
    },
  } as ExecutionEnvironmentDescriptor;

  const cwd = (
    typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "/"
  ) as TrimmedNonEmptyString;

  const config: ServerConfig = {
    environment,
    auth: {
      policy: "desktop-managed-local",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: toTrimmedNonEmpty("von_session", "von_session"),
    },
    cwd,
    ...(info.hostname !== undefined ? { hostname: info.hostname } : {}),
    keybindingsConfigPath: "von" as TrimmedNonEmptyString,
    keybindings: [],
    issues: [],
    providers: [buildVonProvider(providers, models)],
    availableEditors: [],
    observability: {
      logsDirectoryPath: info.paths.tmp as TrimmedNonEmptyString,
    } as ServerConfig["observability"],
    settings: DEFAULT_SERVER_SETTINGS,
    shellThreadFamilies: true,
    threadLinkMetadata: true,
    threadFind: true,
    serverTime: DateTime.formatIso(DateTime.nowUnsafe()) as NonNullable<ServerConfig["serverTime"]>,
  };

  return { info, config };
}

export interface CreateVonRpcSessionOptions {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly version?: string | undefined;
  readonly directory?: string | undefined;
  readonly http: VonHttpClient;
  readonly eventBus?: VonEventBus | undefined;
  readonly projectCache?: VonProjectCache | undefined;
  readonly hooks?: VonRpcClientHooks | undefined;
}

export interface VonRpcSessionHandle extends RpcSession {
  readonly http: VonHttpClient;
  readonly eventBus: VonEventBus;
  readonly projectCache: VonProjectCache;
}

/**
 * Create an `RpcSession` backed by a Von service HTTP + SSE connection.
 * Safe to pass directly into the connection driver without altering supervisors,
 * atoms, or UI components.
 */
export const createVonRpcSession = Effect.fn("VonRpcSession.create")(function* (
  options: CreateVonRpcSessionOptions,
): Effect.fn.Return<VonRpcSessionHandle, ConnectionAttemptError, Scope.Scope> {
  const eventBus = options.eventBus ?? createVonEventBus({ http: options.http });
  const projectCache = options.projectCache ?? createVonProjectCache();
  const closedDeferred = yield* Deferred.make<never, ConnectionAttemptError>();

  const fetchConfigEffect: Effect.Effect<ServerConfig, ConnectionAttemptError> = Effect.tryPromise({
    try: (signal) =>
      buildVonServerConfig({
        http: options.http,
        environmentId: options.environmentId,
        label: options.label,
        version: options.version,
        directory: options.directory,
        signal,
      }).then((result) => result.config),
    catch: (error) =>
      vonTransientError(
        error instanceof Error
          ? error.message
          : `Could not reach Von service at ${options.http.baseUrl}.`,
      ),
  });

  const subscribeServerConfig = (): Stream.Stream<ServerConfigStreamEvent, never> =>
    Stream.callback<ServerConfigStreamEvent>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          let disposed = false;

          const pushSnapshot = async () => {
            if (disposed) return;
            try {
              const { config } = await buildVonServerConfig({
                http: options.http,
                environmentId: options.environmentId,
                label: options.label,
                version: options.version,
                directory: options.directory,
                signal: controller.signal,
              });
              if (!disposed) {
                Queue.offerUnsafe(queue, {
                  version: 1,
                  type: "snapshot",
                  config,
                });
              }
            } catch {
              // Keep the subscription alive; reconnect/next update will refresh.
            }
          };

          const removeListener = eventBus.addListener((busItem) => {
            if (disposed) return;
            if (busItem.kind === "resync") {
              void pushSnapshot();
              return;
            }
            const type = busItem.event.type;
            if (
              type === "provider.updated" ||
              type === "model.updated" ||
              type === "agent.updated" ||
              type === "command.updated" ||
              type === "skill.updated" ||
              type === "config.updated"
            ) {
              void pushSnapshot();
            }
          });

          eventBus.start();
          void pushSnapshot();

          return () => {
            disposed = true;
            controller.abort();
            removeListener();
          };
        }),
        (cleanup) => Effect.sync(cleanup),
      ),
    );

  const defaultHooks = createVonCommandDispatcher({
    http: options.http,
    projectCache,
  });
  const hooks: VonRpcClientHooks = {
    dispatchCommand: options.hooks?.dispatchCommand ?? defaultHooks.dispatchCommand,
    launchThread: options.hooks?.launchThread ?? defaultHooks.launchThread,
    forceStopThread: options.hooks?.forceStopThread ?? defaultHooks.forceStopThread,
  };

  const client = createVonRpcClient({
    http: options.http,
    eventBus,
    projectCache,
    getServerConfig: () =>
      buildVonServerConfig({
        http: options.http,
        environmentId: options.environmentId,
        label: options.label,
        version: options.version,
        directory: options.directory,
      }).then((result) => result.config),
    subscribeServerConfig,
    hooks,
  });

  const probe: Effect.Effect<void, ConnectionAttemptError> = Effect.tryPromise({
    try: (signal) => options.http.getServerInfo(signal).then(() => undefined),
    catch: (error) =>
      vonTransientError(
        error instanceof Error
          ? error.message
          : `Von service probe failed at ${options.http.baseUrl}.`,
      ),
  });

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      eventBus.stop();
      projectCache.clear();
    }),
  );

  eventBus.start();

  return {
    client,
    initialConfig: fetchConfigEffect,
    subscribeServerConfig,
    ready: fetchConfigEffect.pipe(Effect.asVoid),
    probe,
    inboundFrames: Effect.sync(() => eventBus.getInboundFrames()),
    closed: Deferred.await(closedDeferred),
    http: options.http,
    eventBus,
    projectCache,
  } satisfies VonRpcSessionHandle;
});

export const createVonRpcSessionFromRegistration = (
  registration: VonConnectionRegistration,
  options?: {
    readonly fetchImpl?: typeof fetch | undefined;
    readonly hooks?: VonRpcClientHooks | undefined;
    readonly directory?: string | undefined;
  },
): Effect.Effect<VonRpcSessionHandle, ConnectionAttemptError, Scope.Scope> =>
  createVonRpcSession({
    environmentId: registration.environmentId,
    label: registration.label,
    version: registration.version,
    directory: options?.directory,
    http: createVonHttpClientFromRegistration(registration, options?.fetchImpl),
    hooks: options?.hooks,
  });

interface SharedVonSessionEntry {
  readonly handle: VonRpcSessionHandle;
  readonly underlyingScope: Scope.Closeable;
  refCount: number;
}

const sharedVonSessions = new Map<string, SharedVonSessionEntry>();
const pendingSharedVonSessions = new Map<string, Promise<SharedVonSessionEntry>>();

function sharedVonSessionKey(registration: VonConnectionRegistration): string {
  return `${registration.environmentId}|${registration.endpointUrl}|${registration.credential ?? ""}`;
}

/**
 * Acquire a ref-counted `VonRpcSessionHandle` shared per `(environmentId, endpointUrl, credential)`
 * so desktop opens one `/api/event` stream; disposed when the last scope closes.
 */
export const acquireSharedVonRpcSession = (
  registration: VonConnectionRegistration,
  options?: {
    readonly fetchImpl?: typeof fetch | undefined;
    readonly hooks?: VonRpcClientHooks | undefined;
    readonly directory?: string | undefined;
    readonly key?: string | undefined;
  },
): Effect.Effect<VonRpcSessionHandle, ConnectionAttemptError, Scope.Scope> => {
  const key = options?.key ?? sharedVonSessionKey(registration);
  return Effect.acquireRelease(
    Effect.gen(function* () {
      const existing = sharedVonSessions.get(key);
      if (existing !== undefined) {
        existing.refCount += 1;
        return existing;
      }

      const services = yield* Effect.context<never>();
      const runExit = Effect.runPromiseExitWith(services);
      const runPromise = Effect.runPromiseWith(services);

      const entry = yield* Effect.tryPromise({
        try: () => {
          const pending = pendingSharedVonSessions.get(key);
          if (pending !== undefined) return pending;

          const created = (async () => {
            const underlyingScope = Scope.makeUnsafe();
            const exit = await runExit(
              createVonRpcSessionFromRegistration(registration, {
                fetchImpl: options?.fetchImpl,
                hooks: options?.hooks,
                directory: options?.directory,
              }).pipe(Scope.provide(underlyingScope)),
            );
            if (Exit.isFailure(exit)) {
              await runPromise(Scope.close(underlyingScope, exit)).catch(() => undefined);
              throw exit.cause;
            }
            const next: SharedVonSessionEntry = {
              handle: exit.value,
              underlyingScope,
              refCount: 0,
            };
            sharedVonSessions.set(key, next);
            return next;
          })().finally(() => {
            pendingSharedVonSessions.delete(key);
          });

          pendingSharedVonSessions.set(key, created);
          return created;
        },
        catch: (error) =>
          vonTransientError(
            error instanceof Error
              ? error.message
              : `Could not open shared Von session for ${registration.endpointUrl}.`,
          ),
      });

      entry.refCount += 1;
      return entry;
    }),
    (entry) =>
      Effect.suspend(() => {
        entry.refCount -= 1;
        if (entry.refCount > 0) return Effect.void;
        if (sharedVonSessions.get(key) === entry) {
          sharedVonSessions.delete(key);
        }
        return Scope.close(entry.underlyingScope, Exit.void).pipe(Effect.ignore);
      }),
  ).pipe(Effect.map((entry) => entry.handle));
};
