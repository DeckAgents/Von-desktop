import { createModelCapabilities } from "@deckcode/shared/model";
import { resolveProviderProbeTimeoutMs } from "@deckcode/provider-core/server/snapshotProbe";
import { ServerProviderModel } from "@deckcode/contracts";
import { OpenAICompatibleSettings } from "../settings.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  buildServerProvider,
  providerModelsFromSettings,
  type ProviderProbeResult,
} from "@deckcode/provider-core/server/snapshotProbe";
import { listOpenAICompatibleModels, normalizeBaseUrl } from "./http.ts";

const PRESENTATION = {
  displayName: "OpenAI Compatible",
  reportsContextWindow: true,
  supportedRuntimeModes: ["approval-required", "full-access"] as const,
};

const FALLBACK_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });

export const makePendingOpenAICompatibleProvider = Effect.fn("makePendingOpenAICompatibleProvider")(
  function* (settings: OpenAICompatibleSettings) {
    return buildServerProvider({
      presentation: PRESENTATION,
      enabled: settings.enabled,
      checkedAt: DateTime.formatIso(yield* DateTime.now),
      models: providerModelsFromSettings([], settings.customModels, FALLBACK_CAPABILITIES),
      probe: {
        installed: false,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: settings.enabled
          ? "Checking OpenAI-compatible endpoint..."
          : "OpenAI-compatible provider is disabled.",
      },
    });
  },
);

export const checkOpenAICompatibleStatus = Effect.fn("checkOpenAICompatibleStatus")(function* (
  settings: OpenAICompatibleSettings,
) {
  if (!settings.enabled) return yield* makePendingOpenAICompatibleProvider(settings);
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const connection = {
    baseUrl: settings.baseUrl,
    apiKey: typeof settings.apiKey === "string" ? settings.apiKey : "",
  };
  const probeResult = yield* listOpenAICompatibleModels(connection).pipe(
    Effect.map((models) => ({ models, error: undefined as string | undefined })),
    Effect.catch((error) => Effect.succeed({ models: [] as const, error: error.message })),
  );
  const probe: ProviderProbeResult = {
    installed: true,
    version: null,
    status: probeResult.error ? "error" : "ready",
    auth: probeResult.error ? { status: "unknown" } : { status: "authenticated" },
    ...(probeResult.error ? { message: probeResult.error } : {}),
  };
  const discoveredModels: ReadonlyArray<ServerProviderModel> = probeResult.models.map((model) => ({
    slug: model.id,
    name: model.name ?? model.id,
    isCustom: false,
    capabilities: FALLBACK_CAPABILITIES,
    ...(model.context_length !== undefined ? { contextWindowOptions: [model.context_length] } : {}),
  }));
  return buildServerProvider({
    presentation: PRESENTATION,
    enabled: true,
    checkedAt,
    models: providerModelsFromSettings(
      discoveredModels,
      settings.customModels,
      FALLBACK_CAPABILITIES,
    ),
    probe,
  });
});
