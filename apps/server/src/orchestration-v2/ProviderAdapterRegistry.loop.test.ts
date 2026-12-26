/* oxlint-disable deckcode/no-manual-effect-runtime-in-tests -- standalone Effect test fixture */
// @effect-diagnostics nodeBuiltinImport:off effectFnOpportunity:off
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@von/contracts";
import * as ProviderAdapter from "@von/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vite-plus/test";

import * as ModelManifest from "../provider/ModelManifest.ts";
import { NineRouterService, type NineRouterServiceShape } from "../provider/NineRouterService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { ServerSettingsService } from "../runtime/serverSettings.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";

describe("ProviderAdapterRegistry feature-OFF vs feature-ON isolation", () => {
  const makeTestLayers = (enabled: boolean) => {
    let routerCalled = false;
    const legacyAdapter = ProviderAdapter.ProviderAdapterV2.of({
      instanceId: ProviderInstanceId.make("codex-legacy"),
      driver: ProviderDriverKind.make("codex"),
      getCapabilities: () => Effect.succeed({} as never),
      planSelectionTransition: () => Effect.succeed({ kind: "preserve" } as never),
      openSession: () =>
        Effect.fail(
          new ProviderAdapter.ProviderAdapterCapabilitiesError({
            driver: ProviderDriverKind.make("codex"),
          }),
        ),
    });

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      nativeAiLoopEnabled: enabled,
    };
    const fakeSettings = Layer.succeed(ServerSettingsService, {
      getSettings: Effect.succeed(settings),
      subscribeChanges: Effect.succeed(Stream.empty),
    } as never);

    const fakeRouter = Layer.succeed(NineRouterService, {
      resolveEndpoint: () => {
        routerCalled = true;
        return Effect.succeed({
          protocol: "openai-chat" as const,
          baseUrl: "http://127.0.0.1:1/v1",
          model: "test",
        });
      },
      listModels: () =>
        Effect.succeed({ object: "list" as const, data: [], models: [], groups: [] }),
    } as unknown as NineRouterServiceShape);

    const fakeInstances = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
      getInstance: (id: ProviderInstanceId) =>
        Effect.succeed(
          id === ProviderInstanceId.make("codex-legacy")
            ? {
                instanceId: id,
                driverKind: ProviderDriverKind.make("codex"),
                continuationIdentity: { continuationKey: "codex-legacy" },
                enabled: true,
                orchestrationAdapter: legacyAdapter,
                snapshot: {
                  getSnapshot: Effect.succeed({ version: null }),
                  refresh: Effect.succeed({ version: null }),
                },
              }
            : undefined,
        ),
      listInstances: Effect.succeed([]),
      subscribeChanges: Effect.succeed(Stream.fromPubSub(PubSub.unbounded() as never)),
    } as never);

    const fakeManifest = Layer.succeed(ModelManifest.ModelManifest, {
      current: Effect.succeed({ providers: {} }),
    } as never);

    const layer = ProviderAdapterRegistry.layerFromProviderInstanceRegistry.pipe(
      Layer.provide(Layer.mergeAll(fakeInstances, fakeManifest, fakeSettings, fakeRouter)),
    );

    return { layer, wasRouterCalled: () => routerCalled, legacyAdapter };
  };

  it("refuses nr-* virtual instances and keeps legacy adapter untouched when nativeAiLoopEnabled is OFF", async () => {
    const { layer, wasRouterCalled } = makeTestLayers(false);
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const reg = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
        const legacy = yield* reg.get(ProviderInstanceId.make("codex-legacy"));
        const nrLookup = yield* reg.get(ProviderInstanceId.make("nr-opencode")).pipe(Effect.exit);
        return { legacy, nrLookup };
      }).pipe(Effect.provide(layer)),
    );
    expect(result.legacy.instanceId).toBe("codex-legacy");
    expect(result.nrLookup._tag).toBe("Failure");
    expect(wasRouterCalled()).toBe(false);
  });

  it("resolves nr-* virtual instances and exposes full loop capabilities when nativeAiLoopEnabled is ON", async () => {
    const { layer } = makeTestLayers(true);
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const reg = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
        const adapter = yield* reg.get(ProviderInstanceId.make("nr-opencode"));
        const meta = yield* reg.getMetadata!(ProviderInstanceId.make("nr-opencode"));
        return { adapter, meta };
      }).pipe(Effect.provide(layer)),
    );
    expect(result.adapter.instanceId).toBe("nr-opencode");
    expect(result.meta.capabilities.subagents.supportsSubagents).toBe(true);
    expect(result.meta.capabilities.tools.supportsMcpTools).toBe(true);
    expect(result.meta.capabilities.planning.supportsStructuredQuestions).toBe(true);
  });
});
