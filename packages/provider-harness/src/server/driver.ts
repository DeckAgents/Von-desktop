import { ProviderDriverKind } from "@deckcode/contracts";
import type { Model } from "@deckcode/harness-core/model";
import { ProviderDriverError } from "@deckcode/provider-core/server/errors";
import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";
import * as ProviderHost from "@deckcode/provider-core/server/ProviderHost";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@deckcode/provider-core/server/driver";
import { mergeProviderInstanceEnvironment } from "@deckcode/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@deckcode/provider-core/server/instanceIdentity";
import type { ProviderMaintenanceCapabilities } from "@deckcode/provider-core/server/maintenance";
import { makeManagedServerProvider } from "@deckcode/provider-core/server/managedProvider";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@deckcode/provider-core/server/snapshotSettings";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient } from "effect/http";
import {
  getHarnessProviderDescriptor,
  HARNESS_PROVIDERS,
  resolveHarnessProviderId,
  type HarnessProviderDescriptor,
} from "../providers.ts";
import { makeHarnessProviderSettingsSchema, type HarnessProviderSettings } from "../settings.ts";
import { HarnessRuntime } from "./HarnessRuntime.ts";
import { makeHarnessAdapterV2 } from "./adapter.ts";
import {
  makeHarnessAuthController,
  readStoredHarnessApiKey,
  resolveEffectiveHarnessApiKey,
} from "./auth.ts";
import { checkHarnessProviderStatus, makePendingHarnessProvider } from "./status.ts";
import { makeHarnessTextGeneration } from "./textGeneration.ts";

export type HarnessDriverEnv =
  | HarnessRuntime
  | IdAllocator.IdAllocatorV2
  | ProviderHost.ProviderHost
  | HttpClient.HttpClient
  | SecureRandom.SecureRandom;

export function makeHarnessProviderDriver(
  descriptor: HarnessProviderDescriptor,
): ProviderDriver<HarnessProviderSettings, HarnessDriverEnv> {
  const settingsSchema = makeHarnessProviderSettingsSchema(descriptor);
  const decodeSettings = Schema.decodeSync(settingsSchema);

  return {
    driverKind: descriptor.driverKind,
    metadata: {
      displayName: descriptor.label,
      supportsMultipleInstances: descriptor.supportsMultipleInstances,
      hasDefaultInstance: descriptor.hasDefaultInstance,
    },
    configSchema: settingsSchema,
    defaultConfig: (): HarnessProviderSettings =>
      decodeSettings(descriptor.defaultEnabled ? { enabled: true } : {}),
    create: Effect.fn(`HarnessDriver(${descriptor.driverKind}).create`)(function* ({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config,
    }) {
      const harnessRuntime = yield* HarnessRuntime;
      const host = yield* ProviderHost.ProviderHost;
      const httpClient = yield* HttpClient.HttpClient;
      const hostEnv = yield* HostProcess.Environment;

      const continuationIdentity = defaultProviderContinuationIdentity({
        driverKind: descriptor.driverKind,
        instanceId,
      });
      const stampIdentity = withInstanceIdentity({
        instanceId,
        driverKind: descriptor.driverKind,
        displayName,
        accentColor,
        continuationGroupKey: continuationIdentity.continuationKey,
      });
      const effectiveConfig: HarnessProviderSettings = { ...config, enabled };
      const processEnv = yield* mergeProviderInstanceEnvironment(environment, hostEnv);
      const harnessProviderId = resolveHarnessProviderId(descriptor, instanceId);
      const modelCache = new Map<string, Model.Info>();

      const resolveSyncConfig = Effect.fn("HarnessDriver.resolveSyncConfig")(function* () {
        const storedApiKey = yield* readStoredHarnessApiKey(host, descriptor, instanceId);
        return {
          harnessProviderId,
          baseProviderId: descriptor.baseProviderId,
          name: displayName ?? descriptor.label,
          packageName: descriptor.package,
          apiKey: resolveEffectiveHarnessApiKey({
            config: effectiveConfig,
            storedApiKey,
            env: processEnv,
            descriptor,
          }),
          baseUrl: effectiveConfig.baseUrl || undefined,
          explicitModelId: effectiveConfig.modelId || undefined,
          customModels: effectiveConfig.customModels,
          enabled: effectiveConfig.enabled,
        };
      });

      yield* harnessRuntime.registerProviderConfig(yield* resolveSyncConfig());

      const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
      const snapshot = yield* makeManagedServerProvider<
        ProviderSnapshotSettings<HarnessProviderSettings>
      >({
        resolveMaintenance: () => Effect.succeed({} as ProviderMaintenanceCapabilities),
        getSettings: snapshotSettings.getSettings,
        streamSettings: snapshotSettings.streamSettings,
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: (settings) =>
          makePendingHarnessProvider({
            descriptor,
            displayName,
            settings: settings.provider,
          }).pipe(Effect.map(stampIdentity)),
        checkProvider: checkHarnessProviderStatus({
          descriptor,
          instanceId,
          harnessProviderId,
          displayName,
          settings: effectiveConfig,
          processEnv,
          host,
          httpClient,
          harnessRuntime,
          modelCache,
        }).pipe(Effect.map(stampIdentity)),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: descriptor.driverKind,
              instanceId,
              detail: `Failed to initialize ${descriptor.label} provider snapshot.`,
              cause,
            }),
        ),
      );

      const auth = yield* makeHarnessAuthController({
        descriptor,
        instanceId,
        harnessProviderId,
        displayName,
        config: effectiveConfig,
        onCredentialsChanged: snapshot.refresh.pipe(Effect.ignore),
      });

      const orchestrationAdapter = makeHarnessAdapterV2({
        descriptor,
        instanceId,
        harnessProviderId,
        harnessRuntime,
        modelCache,
        syncCredentials: () =>
          resolveSyncConfig().pipe(
            Effect.flatMap((reg) => harnessRuntime.registerProviderConfig(reg)),
          ),
        resolveAttachmentPath: host.resolveAttachmentPath,
      });

      const textGeneration = makeHarnessTextGeneration({
        descriptor,
        instanceId,
        harnessProviderId,
        harnessRuntime,
        fallbackModelId: () => effectiveConfig.modelId,
      });

      return {
        instanceId,
        driverKind: descriptor.driverKind,
        continuationIdentity,
        displayName,
        accentColor,
        enabled,
        snapshot,
        refreshModels: () =>
          snapshot.refresh.pipe(
            Effect.mapError(
              (cause) =>
                new ProviderDriverError({
                  driver: descriptor.driverKind,
                  instanceId,
                  detail: `Failed to refresh ${descriptor.label} models.`,
                  cause,
                }),
            ),
          ),
        orchestrationAdapter,
        textGeneration,
        auth,
      } satisfies ProviderInstance;
    }),
  };
}

export const AnthropicDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("anthropic")),
);
export const OpenAIDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("openai")),
);
export const GoogleDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("google")),
);
export const OpenRouterDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("openrouter")),
);
export const XAIDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("xai")),
);
export const DeepSeekDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("deepseek")),
);
export const OpenAICompatibleHarnessDriver = makeHarnessProviderDriver(
  getHarnessProviderDescriptor(ProviderDriverKind.make("openaiCompatible")),
);

export const ALL_HARNESS_DRIVERS: ReadonlyArray<
  ProviderDriver<HarnessProviderSettings, HarnessDriverEnv>
> = HARNESS_PROVIDERS.map((descriptor) => {
  switch (descriptor.driverKind) {
    case "anthropic":
      return AnthropicDriver;
    case "openai":
      return OpenAIDriver;
    case "google":
      return GoogleDriver;
    case "openrouter":
      return OpenRouterDriver;
    case "xai":
      return XAIDriver;
    case "deepseek":
      return DeepSeekDriver;
    case "openaiCompatible":
      return OpenAICompatibleHarnessDriver;
    default:
      return makeHarnessProviderDriver(descriptor);
  }
});
