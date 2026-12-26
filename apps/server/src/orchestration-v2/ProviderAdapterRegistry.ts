import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSetupError,
  type OrchestrationV2ProviderCapabilities,
  type ServerProvider,
} from "@von/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { wrapAdapterWithOpenCodeLoop } from "@von/opencode-loop/server";
import { buildLoopHostServices } from "./makeLoopHostServices.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import {
  hydrateNineRouterEffortRoutes,
  isNineRouterInstanceId,
  resolveNineRouterEffortRoute,
} from "../provider/NineRouterProviderSnapshots.ts";
import { NineRouterService } from "../provider/NineRouterService.ts";
import { brokenRuntimeError } from "../provider/providerCompatibility.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { ServerSettingsService } from "../runtime/serverSettings.ts";
import { ProviderAdapterDriverCreateError } from "@von/provider-core/server/adapterDriver";
import * as ProviderAdapter from "@von/provider-core/server/ProviderAdapter";

const isProviderSetupError = Schema.is(ProviderSetupError);

export class ProviderAdapterRegistryLookupError extends Schema.TaggedError<
  ProviderAdapterRegistryLookupError,
  { readonly brand: unique symbol }
>()("ProviderAdapterRegistryLookupError", {
  instanceId: ProviderInstanceId,
}) {
  override get message(): string {
    return `No orchestration provider adapter is registered for ${this.instanceId}.`;
  }
}

export class ProviderAdapterRegistryMetadataError extends Schema.TaggedError<
  ProviderAdapterRegistryMetadataError,
  { readonly brand: unique symbol }
>()("ProviderAdapterRegistryMetadataError", {
  instanceId: ProviderInstanceId,
  cause: Schema.Defect(),
}) {}

export const ProviderAdapterRegistryV2Error = Schema.Union([
  ProviderAdapterRegistryLookupError,
  ProviderAdapterRegistryMetadataError,
  ProviderAdapterDriverCreateError,
]);
export type ProviderAdapterRegistryV2Error = typeof ProviderAdapterRegistryV2Error.Type;

export interface ProviderAdapterRegistryV2Shape {
  readonly get: (
    instanceId: ProviderInstanceId,
  ) => Effect.Effect<ProviderAdapter.ProviderAdapterV2["Service"], ProviderAdapterRegistryV2Error>;
  readonly list: () => Effect.Effect<ReadonlyArray<ProviderInstanceId>>;
  readonly getMetadata?: (instanceId: ProviderInstanceId) => Effect.Effect<
    {
      readonly driver: ProviderAdapter.ProviderAdapterV2["Service"]["driver"];
      readonly continuationKey: string;
      readonly enabled: boolean;
      readonly capabilities: OrchestrationV2ProviderCapabilities;
    },
    ProviderAdapterRegistryV2Error
  >;
}

export class ProviderAdapterRegistryV2 extends Context.Service<
  ProviderAdapterRegistryV2,
  ProviderAdapterRegistryV2Shape
>()("von/orchestration-v2/ProviderAdapterRegistry/ProviderAdapterRegistryV2") {}

const NINE_ROUTER_CAPABILITIES: OrchestrationV2ProviderCapabilities = {
  sessions: {
    supportsMultipleProviderThreadsPerSession: true,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: true,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: true,
    canRollbackThread: true,
    canForkThread: true,
    canForkFromTurn: true,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: true,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsActiveSteering: true,
    supportsSteeringByInterruptRestart: true,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    streamsPlanText: true,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: true,
    supportsBackgroundWait: true,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: true,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: true,
    approvalsHaveNativeRequestIds: true,
    approvalCallbacksAreLiveOnly: false,
    approvalsCanOriginateFromSubagents: true,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    emitsProposedPlan: true,
    supportsStructuredQuestions: true,
    planDeltasHaveItemIds: true,
  },
  subagents: {
    supportsSubagents: true,
    exposesSubagentThreadIds: true,
    emitsSubagentLifecycle: true,
    canWaitForSubagents: true,
    canCloseSubagents: true,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: true,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: true,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: true,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: true,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
  runtimePolicy: { enforcement: "client-boundary" },
};

function makeNineRouterStubAdapter(
  instanceId: ProviderInstanceId,
): ProviderAdapter.ProviderAdapterV2["Service"] {
  return {
    instanceId,
    driver: ProviderDriverKind.make("openaiCompatible"),
    checksVersionAtHandshake: true,
    getCapabilities: () => Effect.succeed(NINE_ROUTER_CAPABILITIES),
    openSession: () =>
      Effect.fail(
        new ProviderAdapter.ProviderAdapterCapabilitiesError({
          driver: ProviderDriverKind.make("openaiCompatible"),
        }),
      ),
  } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];
}

export const layerFromProviderInstanceRegistry: Layer.Layer<
  ProviderAdapterRegistryV2,
  never,
  ProviderInstanceRegistry.ProviderInstanceRegistry | ModelManifest.ModelManifest
> = Layer.effect(
  ProviderAdapterRegistryV2,
  Effect.gen(function* () {
    const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const manifest = yield* ModelManifest.ModelManifest;
    const settingsServiceOption = yield* Effect.serviceOption(ServerSettingsService);
    const nineRouterOption = yield* Effect.serviceOption(NineRouterService);
    const loopHostServices = yield* buildLoopHostServices;
    return ProviderAdapterRegistryV2.of({
      get: Effect.fn("ProviderAdapterRegistryV2.get")(function (instanceId) {
        return instances.getInstance(instanceId).pipe(
          Effect.flatMap((instance) => {
            if (instance === undefined) {
              if (!isNineRouterInstanceId(instanceId)) {
                return new ProviderAdapterRegistryLookupError({ instanceId });
              }
              return Effect.gen(function* () {
                const serverSettings = Option.isSome(settingsServiceOption)
                  ? yield* settingsServiceOption.value.getSettings.pipe(
                      Effect.orElseSucceed(() => undefined),
                    )
                  : undefined;
                if (serverSettings?.nativeAiLoopEnabled !== true) {
                  return yield* new ProviderAdapterRegistryLookupError({ instanceId });
                }
                const stubBase = makeNineRouterStubAdapter(instanceId);
                return wrapAdapterWithOpenCodeLoop({
                  baseAdapter: stubBase,
                  host: loopHostServices,
                  resolveEndpoint: Effect.fn("ProviderAdapterRegistryV2.resolveNineRouterEndpoint")(
                    function* (model, modelOptions) {
                      if (Option.isNone(nineRouterOption)) {
                        return yield* Effect.fail({
                          message:
                            "Built-in AI loop is enabled, but the managed 9Router service is unavailable.",
                        });
                      }
                      const effortOpt = modelOptions?.find(
                        (opt) =>
                          (opt.id === "effort" || opt.id === "reasoningEffort") &&
                          typeof opt.value === "string",
                      );
                      const effort =
                        effortOpt && typeof effortOpt.value === "string"
                          ? effortOpt.value
                          : undefined;
                      let route = resolveNineRouterEffortRoute(instanceId, model, effort);
                      if (!route.cacheHit && effort) {
                        const slash = model.indexOf("/");
                        const prefix = slash >= 0 ? model.slice(0, slash) : "";
                        const modelsRes = yield* nineRouterOption.value
                          .listModels({ kind: "llm", refresh: false })
                          .pipe(Effect.orElseSucceed(() => ({ models: [] })));
                        const matching = prefix
                          ? modelsRes.models.filter(
                              (m) => m.owned_by === prefix || m.id.startsWith(`${prefix}/`),
                            )
                          : modelsRes.models;
                        hydrateNineRouterEffortRoutes(instanceId, matching);
                        route = resolveNineRouterEffortRoute(instanceId, model, effort);
                      }
                      const endpoint = yield* nineRouterOption.value.resolveEndpoint(route.model);
                      if (!endpoint) return undefined;
                      return effort && !route.usedSlugVariant
                        ? { ...endpoint, reasoningEffort: effort }
                        : endpoint;
                    },
                  ),
                });
              });
            }
            const baseAdapter = instance.orchestrationAdapter;
            return Effect.gen(function* () {
              const serverSettings = Option.isSome(settingsServiceOption)
                ? yield* settingsServiceOption.value.getSettings.pipe(
                    Effect.orElseSucceed(() => undefined),
                  )
                : undefined;
              const useNativeLoop = serverSettings?.nativeAiLoopEnabled === true;
              const adapter = useNativeLoop
                ? wrapAdapterWithOpenCodeLoop({
                    baseAdapter,
                    host: loopHostServices,
                    resolveEndpoint: Effect.fn("ProviderAdapterRegistryV2.resolveEndpoint")(
                      function* (model, modelOptions) {
                        if (Option.isNone(nineRouterOption)) {
                          return yield* Effect.fail({
                            message:
                              "Built-in AI loop is enabled, but the managed 9Router service is unavailable.",
                          });
                        }
                        const effortOpt = modelOptions?.find(
                          (opt) =>
                            (opt.id === "effort" || opt.id === "reasoningEffort") &&
                            typeof opt.value === "string",
                        );
                        const effort =
                          effortOpt && typeof effortOpt.value === "string"
                            ? effortOpt.value
                            : undefined;
                        let route = resolveNineRouterEffortRoute(instanceId, model, effort);
                        if (!route.cacheHit && effort) {
                          const slash = model.indexOf("/");
                          const prefix = slash >= 0 ? model.slice(0, slash) : "";
                          const modelsRes = yield* nineRouterOption.value
                            .listModels({ kind: "llm", refresh: false })
                            .pipe(Effect.orElseSucceed(() => ({ models: [] })));
                          const matching = prefix
                            ? modelsRes.models.filter(
                                (m) => m.owned_by === prefix || m.id.startsWith(`${prefix}/`),
                              )
                            : modelsRes.models;
                          hydrateNineRouterEffortRoutes(instanceId, matching);
                          route = resolveNineRouterEffortRoute(instanceId, model, effort);
                        }
                        const endpoint = yield* nineRouterOption.value.resolveEndpoint(route.model);
                        if (!endpoint) return undefined;
                        return effort && !route.usedSlugVariant
                          ? { ...endpoint, reasoningEffort: effort }
                          : endpoint;
                      },
                    ),
                  })
                : baseAdapter;
              const auth = instance.auth;
              const refuseBroken = Effect.fnUntraced(function* (snapshot: ServerProvider) {
                return snapshot.version
                  ? brokenRuntimeError({
                      instanceId,
                      name: snapshot.displayName ?? instance.displayName ?? adapter.driver,
                      version: snapshot.version,
                      advisory: ModelManifest.providerCompatibility(
                        yield* manifest.current,
                        adapter.driver,
                        snapshot.version,
                      ),
                    })
                  : undefined;
              });
              return {
                ...adapter,
                openSession: (input) => {
                  const open = Effect.gen(function* () {
                    if (!useNativeLoop && !adapter.checksVersionAtHandshake) {
                      let refused = yield* refuseBroken(yield* instance.snapshot.getSnapshot);
                      // The last probe may predate an update, so look again before refusing.
                      if (refused) refused = yield* refuseBroken(yield* instance.snapshot.refresh);
                      if (refused) return yield* refused;
                    }
                    if (!auth || useNativeLoop) return yield* adapter.openSession(input);
                    const binding = auth.credentialBinding;
                    const related = binding
                      ? (yield* instances.listInstances).filter(
                          (instance) =>
                            instance.auth?.credentialBinding?.key === binding.key &&
                            instance.auth.credentialBinding.owner === binding.owner,
                        )
                      : [instance];
                    for (const instance of related) {
                      if (
                        instance.auth?.isChangingCredentials &&
                        (yield* instance.auth.isChangingCredentials)
                      )
                        return yield* new ProviderSetupError({
                          instanceId,
                          operation: "session",
                          detail:
                            "This provider's sign-in is changing. Try again after it finishes.",
                        });
                    }
                    let admitted: Effect.Effect<
                      ProviderAdapter.ProviderAdapterV2SessionRuntime,
                      ProviderAdapter.ProviderAdapterV2Error | ProviderSetupError,
                      Scope.Scope
                    > = adapter.openSession(input);
                    // Shared credential changes must interrupt a peer's startup too.
                    for (const peer of related) {
                      if (peer.auth?.withAccess) admitted = peer.auth.withAccess(admitted);
                    }
                    return yield* admitted;
                  });
                  return open.pipe(
                    Effect.mapError((cause) =>
                      isProviderSetupError(cause)
                        ? new ProviderAdapter.ProviderAdapterOpenSessionError({
                            driver: adapter.driver,
                            providerSessionId: input.providerSessionId,
                            cause,
                          })
                        : cause,
                    ),
                  );
                },
              } satisfies ProviderAdapter.ProviderAdapterV2["Service"];
            });
          }),
        );
      }),
      list: Effect.fn("ProviderAdapterRegistryV2.list")(function () {
        return instances.listInstances.pipe(
          Effect.map((available) => available.map((instance) => instance.instanceId)),
        );
      }),
      getMetadata: Effect.fn("ProviderAdapterRegistry.getMetadata")(function* (instanceId) {
        const instance = yield* instances.getInstance(instanceId);
        if (instance === undefined) {
          if (isNineRouterInstanceId(instanceId)) {
            const serverSettings = Option.isSome(settingsServiceOption)
              ? yield* settingsServiceOption.value.getSettings.pipe(
                  Effect.orElseSucceed(() => undefined),
                )
              : undefined;
            if (serverSettings?.nativeAiLoopEnabled === true) {
              return {
                driver: ProviderDriverKind.make("openaiCompatible"),
                continuationKey: String(instanceId),
                enabled: true,
                capabilities: NINE_ROUTER_CAPABILITIES,
              };
            }
          }
          return yield* new ProviderAdapterRegistryLookupError({ instanceId });
        }
        const capabilities = yield* instance.orchestrationAdapter
          .getCapabilities()
          .pipe(
            Effect.mapError(
              (cause) => new ProviderAdapterRegistryMetadataError({ instanceId, cause }),
            ),
          );
        return {
          driver: instance.driverKind,
          continuationKey: instance.continuationIdentity.continuationKey,
          enabled: instance.enabled,
          capabilities,
        };
      }),
    });
  }),
);

function makeRegistry(
  adapters: ReadonlyArray<ProviderAdapter.ProviderAdapterV2["Service"]>,
): ProviderAdapterRegistryV2Shape {
  return {
    get: Effect.fn("ProviderAdapterRegistry.get")(function* (instanceId) {
      const adapter = adapters.find((candidate) => candidate.instanceId === instanceId);
      if (!adapter) {
        return yield* new ProviderAdapterRegistryLookupError({ instanceId });
      }
      return adapter;
    }),
    list: () => Effect.succeed(adapters.map((adapter) => adapter.instanceId)),
  };
}

export function layerFromAdapters(
  adapters: ReadonlyArray<ProviderAdapter.ProviderAdapterV2["Service"]>,
): Layer.Layer<ProviderAdapterRegistryV2> {
  return Layer.succeed(
    ProviderAdapterRegistryV2,
    ProviderAdapterRegistryV2.of(makeRegistry(adapters)),
  );
}

export function layerFromAdaptersEffect<R, E>(
  adapters: Effect.Effect<ReadonlyArray<ProviderAdapter.ProviderAdapterV2["Service"]>, E, R>,
): Layer.Layer<ProviderAdapterRegistryV2, E, Exclude<R, Scope.Scope>> {
  return Layer.effect(
    ProviderAdapterRegistryV2,
    adapters.pipe(Effect.map((entries) => ProviderAdapterRegistryV2.of(makeRegistry(entries)))),
  );
}

export function layerSingle(
  adapter: ProviderAdapter.ProviderAdapterV2["Service"],
): Layer.Layer<ProviderAdapterRegistryV2> {
  return layerFromAdapters([adapter]);
}
