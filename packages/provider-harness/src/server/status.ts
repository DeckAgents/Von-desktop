import {
  ServerProviderModel,
  TrimmedNonEmptyString,
  type ModelCapabilities,
  type ProviderInstanceId,
} from "@deckcode/contracts";
import type { Model } from "@deckcode/harness-core/model";
import type * as ProviderHost from "@deckcode/provider-core/server/ProviderHost";
import {
  buildServerProvider,
  providerModelsFromSettings,
  type ProviderProbeResult,
} from "@deckcode/provider-core/server/snapshotProbe";
import { createModelCapabilities } from "@deckcode/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type { HarnessProviderDescriptor } from "../providers.ts";
import type { HarnessProviderSettings } from "../settings.ts";
import { readStoredHarnessApiKey, resolveEffectiveHarnessApiKey } from "./auth.ts";
import { HarnessRuntime } from "./HarnessRuntime.ts";

const FALLBACK_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });

const OpenAICompatibleModelResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.optional(Schema.String),
      context_length: Schema.optional(Schema.Number),
    }),
  ),
});
const decodeOpenAICompatibleModels = HttpClientResponse.schemaBodyJson(
  OpenAICompatibleModelResponse,
);

function toCapabilities(model: Model.Info): ModelCapabilities {
  if (model.variants.length === 0) return FALLBACK_CAPABILITIES;
  return createModelCapabilities({
    optionDescriptors: [
      {
        id: TrimmedNonEmptyString.make("reasoning"),
        label: TrimmedNonEmptyString.make("Reasoning"),
        role: "reasoning",
        type: "select",
        options: model.variants.map((variant) => ({
          id: TrimmedNonEmptyString.make(String(variant.id)),
          label: TrimmedNonEmptyString.make(String(variant.id)),
          isDefault: String(variant.id) === "medium",
        })),
      },
    ],
  });
}

function normalizeEndpointModelsUrl(baseUrl: string): string | undefined {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed || !URL.canParse(trimmed)) return undefined;
  return trimmed.endsWith("/models") ? trimmed : `${trimmed}/models`;
}

function buildPresentation(descriptor: HarnessProviderDescriptor, displayName: string | undefined) {
  return {
    displayName: displayName ?? descriptor.label,
    reportsContextWindow: true,
    supportedRuntimeModes: ["approval-required", "auto-accept-edits", "full-access"] as const,
  };
}

export const makePendingHarnessProvider = Effect.fn("makePendingHarnessProvider")(
  function* (input: {
    readonly descriptor: HarnessProviderDescriptor;
    readonly displayName: string | undefined;
    readonly settings: HarnessProviderSettings;
  }) {
    return buildServerProvider({
      presentation: buildPresentation(input.descriptor, input.displayName),
      enabled: input.settings.enabled,
      checkedAt: DateTime.formatIso(yield* DateTime.now),
      models: providerModelsFromSettings([], input.settings.customModels, FALLBACK_CAPABILITIES),
      probe: {
        installed: true,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: input.settings.enabled
          ? `Checking ${input.descriptor.label} configuration...`
          : `${input.descriptor.label} provider is disabled.`,
      },
    });
  },
);

export const checkHarnessProviderStatus = Effect.fn("checkHarnessProviderStatus")(
  function* (input: {
    readonly descriptor: HarnessProviderDescriptor;
    readonly instanceId: ProviderInstanceId;
    readonly harnessProviderId: string;
    readonly displayName: string | undefined;
    readonly settings: HarnessProviderSettings;
    readonly processEnv: Readonly<Record<string, string | undefined>>;
    readonly host: ProviderHost.ProviderHost["Service"];
    readonly httpClient: HttpClient.HttpClient;
    readonly harnessRuntime: HarnessRuntime["Service"];
    readonly modelCache: Map<string, Model.Info>;
  }) {
    const presentation = buildPresentation(input.descriptor, input.displayName);
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const storedApiKey = yield* readStoredHarnessApiKey(
      input.host,
      input.descriptor,
      input.instanceId,
    );
    const effectiveApiKey = resolveEffectiveHarnessApiKey({
      config: input.settings,
      storedApiKey,
      env: input.processEnv,
      descriptor: input.descriptor,
    });

    yield* input.harnessRuntime.registerProviderConfig({
      harnessProviderId: input.harnessProviderId,
      baseProviderId: input.descriptor.baseProviderId,
      name: input.displayName ?? input.descriptor.label,
      packageName: input.descriptor.package,
      apiKey: effectiveApiKey,
      baseUrl: input.settings.baseUrl || undefined,
      explicitModelId: input.settings.modelId || undefined,
      customModels: input.settings.customModels,
      enabled: input.settings.enabled,
    });

    if (!input.settings.enabled) {
      return buildServerProvider({
        presentation,
        enabled: false,
        checkedAt,
        models: providerModelsFromSettings([], input.settings.customModels, FALLBACK_CAPABILITIES),
        probe: {
          installed: true,
          version: null,
          status: "warning",
          auth: effectiveApiKey ? { status: "authenticated" } : { status: "unauthenticated" },
          message: `${input.descriptor.label} provider is disabled.`,
        },
      });
    }

    let customModels = [...input.settings.customModels];
    let endpointError: string | undefined;

    if (input.descriptor.requiresBaseUrl) {
      const modelsUrl = normalizeEndpointModelsUrl(input.settings.baseUrl);
      if (!modelsUrl) {
        endpointError = "Configure a valid Base URL to connect to this OpenAI-compatible endpoint.";
      } else {
        let req = HttpClientRequest.get(modelsUrl).pipe(HttpClientRequest.acceptJson);
        if (effectiveApiKey) {
          req = req.pipe(HttpClientRequest.bearerToken(effectiveApiKey));
        }
        const probed = yield* HttpClient.filterStatusOk(input.httpClient)
          .execute(req)
          .pipe(
            Effect.flatMap(decodeOpenAICompatibleModels),
            Effect.timeout("4 seconds"),
            Effect.map((body) => ({ body, error: undefined as string | undefined })),
            Effect.catch((err) => Effect.succeed({ body: undefined, error: String(err) })),
          );
        if (probed.body) {
          const discovered: Array<import("@deckcode/contracts").CustomModelSetting> = [];
          for (const m of probed.body.data) {
            const slug = m.id.trim();
            if (slug.length === 0) continue;
            const name = m.name?.trim();
            discovered.push({
              slug: TrimmedNonEmptyString.make(slug),
              ...(name && name.length > 0 ? { name: TrimmedNonEmptyString.make(name) } : {}),
            });
          }
          customModels = [...customModels, ...discovered];
        } else if (
          probed.error &&
          !input.settings.modelId &&
          input.settings.customModels.length === 0
        ) {
          endpointError = `Failed to list models from ${modelsUrl}: ${probed.error}`;
        }
      }
    }

    if (customModels.length > input.settings.customModels.length) {
      yield* input.harnessRuntime.registerProviderConfig({
        harnessProviderId: input.harnessProviderId,
        baseProviderId: input.descriptor.baseProviderId,
        name: input.displayName ?? input.descriptor.label,
        packageName: input.descriptor.package,
        apiKey: effectiveApiKey,
        baseUrl: input.settings.baseUrl || undefined,
        explicitModelId: input.settings.modelId || undefined,
        customModels,
        enabled: input.settings.enabled,
      });
    }

    const harnessModels = yield* input.harnessRuntime.listModels(input.harnessProviderId);
    input.modelCache.clear();
    for (const model of harnessModels) {
      input.modelCache.set(String(model.id), model);
    }

    const mappedModels: ReadonlyArray<ServerProviderModel> = harnessModels.map((model) => ({
      slug: String(model.id),
      name: model.name,
      isCustom: false,
      capabilities: toCapabilities(model),
      ...(model.limit.context > 0 ? { contextWindowOptions: [model.limit.context] } : {}),
    }));

    const hasCredentials = effectiveApiKey !== undefined || input.descriptor.requiresBaseUrl;
    const probe: ProviderProbeResult = endpointError
      ? {
          installed: true,
          version: null,
          status: "warning",
          auth: { status: effectiveApiKey ? "authenticated" : "unknown" },
          message: endpointError,
        }
      : hasCredentials
        ? {
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
          }
        : {
            installed: true,
            version: null,
            status: "warning",
            auth: { status: "unauthenticated" },
            message: `Add your ${input.descriptor.label} API key in settings or sign in.`,
          };

    return buildServerProvider({
      presentation,
      enabled: true,
      checkedAt,
      models: providerModelsFromSettings(
        mappedModels,
        input.settings.customModels,
        FALLBACK_CAPABILITIES,
      ),
      probe,
    });
  },
);
