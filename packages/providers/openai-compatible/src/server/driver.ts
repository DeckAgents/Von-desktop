import { ProviderDriverKind, TextGenerationError } from "@deckcode/contracts";
import { OpenAICompatibleSettings } from "../settings.ts";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as ProviderHost from "@deckcode/provider-core/server/ProviderHost";
import { makeManagedServerProvider } from "@deckcode/provider-core/server/managedProvider";
import type { ProviderMaintenanceCapabilities } from "@deckcode/provider-core/server/maintenance";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@deckcode/provider-core/server/snapshotSettings";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@deckcode/provider-core/server/driver";
import { withInstanceIdentity } from "@deckcode/provider-core/server/instanceIdentity";
import { mergeProviderInstanceEnvironment } from "@deckcode/provider-core/server/instanceEnvironment";
import { ProviderDriverError } from "@deckcode/provider-core/server/errors";
import { makeOpenAICompatibleAdapterV2 } from "./adapter.ts";
import { checkOpenAICompatibleStatus, makePendingOpenAICompatibleProvider } from "./status.ts";
import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";

const DRIVER_KIND = ProviderDriverKind.make("openaiCompatible");
const decodeSettings = Schema.decodeSync(OpenAICompatibleSettings);

export type OpenAICompatibleDriverEnv =
  | IdAllocator.IdAllocatorV2
  | ProviderHost.ProviderHost
  | HttpClient.HttpClient
  | FileSystem.FileSystem
  | Path.Path;

export const OpenAICompatibleDriver: ProviderDriver<
  OpenAICompatibleSettings,
  OpenAICompatibleDriverEnv
> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "OpenAI Compatible",
    supportsMultipleInstances: true,
    hasDefaultInstance: false,
  },
  configSchema: OpenAICompatibleSettings,
  defaultConfig: (): OpenAICompatibleSettings => decodeSettings({}),
  create: Effect.fn("OpenAICompatibleDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const httpClient = yield* HttpClient.HttpClient;
    const host = yield* ProviderHost.ProviderHost;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = { ...config, enabled } satisfies OpenAICompatibleSettings;
    const processEnv = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<
      ProviderSnapshotSettings<OpenAICompatibleSettings>
    >({
      resolveMaintenance: () => Effect.succeed({} as ProviderMaintenanceCapabilities),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        makePendingOpenAICompatibleProvider(settings.provider).pipe(Effect.map(stampIdentity)),
      checkProvider: checkOpenAICompatibleStatus(effectiveConfig).pipe(
        Effect.map(stampIdentity),
        Effect.provideService(HttpClient.HttpClient, httpClient),
      ),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "Failed to build the OpenAI-compatible provider snapshot.",
            cause,
          }),
      ),
    );
    const orchestrationAdapter = yield* makeOpenAICompatibleAdapterV2({
      instanceId: instanceId as any,
      settings: effectiveConfig,
      httpClient,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "Failed to build the OpenAI-compatible orchestration adapter.",
            cause,
          }),
      ),
    );

    const unsupportedTextGeneration = (() => {
      const unsupported = (operation: string) =>
        Effect.fail(
          new TextGenerationError({
            operation,
            detail: "OpenAI-compatible provider does not provide application text generation.",
          }),
        );
      return {
        generateCommitMessage: () => unsupported("generateCommitMessage"),
        generatePrContent: () => unsupported("generatePrContent"),
        generateBranchName: () => unsupported("generateBranchName"),
        generateThreadTitle: () => unsupported("generateThreadTitle"),
        generateReviewGuide: () => unsupported("generateReviewGuide"),
        generateTranscriptionPostProcessing: () =>
          unsupported("generateTranscriptionPostProcessing"),
      } as any;
    })();

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      textGeneration: unsupportedTextGeneration,
    } satisfies ProviderInstance;
  }),
};
