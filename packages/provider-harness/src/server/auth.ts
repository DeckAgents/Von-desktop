import {
  ProviderSetupError,
  TrimmedNonEmptyString,
  type ProviderInstanceId,
} from "@deckcode/contracts";
import * as ProviderAuthFlow from "@deckcode/provider-core/server/providerAuthFlow";
import * as ProviderHost from "@deckcode/provider-core/server/ProviderHost";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { HarnessProviderDescriptor } from "../providers.ts";
import type { HarnessProviderSettings } from "../settings.ts";
import { HarnessRuntime } from "./HarnessRuntime.ts";

const StoredApiKeyCodec = Schema.fromJsonString(
  Schema.Struct({
    apiKey: Schema.String,
  }),
);
const decodeStoredApiKey = Schema.decodeUnknownEffect(StoredApiKeyCodec);
const encodeStoredApiKey = Schema.encodeEffect(StoredApiKeyCodec);

const METHOD_ID = TrimmedNonEmptyString.make("api-key");
const FIELD_NAME = TrimmedNonEmptyString.make("apiKey");

export const readStoredHarnessApiKey = Effect.fn("readStoredHarnessApiKey")(function* (
  host: ProviderHost.ProviderHost["Service"],
  descriptor: HarnessProviderDescriptor,
  instanceId: ProviderInstanceId,
) {
  const credentials = yield* host.credentials(descriptor.driverKind, instanceId);
  const stored = yield* credentials.get.pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
  if (Option.isNone(stored)) return undefined;
  const parsed = yield* decodeStoredApiKey(new TextDecoder().decode(stored.value)).pipe(
    Effect.option,
  );
  if (Option.isNone(parsed)) return undefined;
  const trimmed = parsed.value.apiKey.trim();
  return trimmed.length > 0 ? trimmed : undefined;
});

export function resolveEffectiveHarnessApiKey(input: {
  readonly config: HarnessProviderSettings;
  readonly storedApiKey: string | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly descriptor: HarnessProviderDescriptor;
}): string | undefined {
  const configKey = typeof input.config.apiKey === "string" ? input.config.apiKey.trim() : "";
  if (configKey.length > 0) return configKey;
  if (input.storedApiKey && input.storedApiKey.length > 0) return input.storedApiKey;
  for (const envName of input.descriptor.env) {
    const candidate = input.env[envName]?.trim();
    if (candidate && candidate.length > 0) return candidate;
  }
  return undefined;
}

export const makeHarnessAuthController = Effect.fn("makeHarnessAuthController")(function* (input: {
  readonly descriptor: HarnessProviderDescriptor;
  readonly instanceId: ProviderInstanceId;
  readonly harnessProviderId: string;
  readonly displayName: string | undefined;
  readonly config: HarnessProviderSettings;
  readonly onCredentialsChanged?: Effect.Effect<void> | undefined;
}) {
  const host = yield* ProviderHost.ProviderHost;
  const harnessRuntime = yield* HarnessRuntime;
  const credentials = yield* host.credentials(input.descriptor.driverKind, input.instanceId);

  return yield* ProviderAuthFlow.make({
    instanceId: input.instanceId,
    credentialBinding: credentials.binding,
    methods: Effect.succeed([
      {
        id: METHOD_ID,
        name: TrimmedNonEmptyString.make(`${input.descriptor.label} API Key`),
        description: `Enter your ${input.descriptor.label} API key.`,
        type: "credentials",
      },
    ]),
    defaultMethodId: METHOD_ID,
    authenticate: Effect.fn("authenticate")(function* (_methodId, context) {
      const submittedApiKey = yield* Deferred.make<string>();
      yield* context.setInteraction(
        {
          type: "credentials",
          id: METHOD_ID,
          fields: [
            {
              name: FIELD_NAME,
              label: TrimmedNonEmptyString.make(`${input.descriptor.label} API Key`),
              secret: true,
            },
          ],
        },
        Effect.fn("respond")(function* (response) {
          if (response.type !== "credentials") {
            return yield* new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "auth",
              detail: "Unexpected authentication response type.",
            });
          }
          const apiKey = response.values[FIELD_NAME]?.trim() ?? "";
          if (apiKey.length === 0) {
            return yield* new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "auth",
              detail: "API key cannot be empty.",
            });
          }
          yield* Deferred.succeed(submittedApiKey, apiKey);
        }),
      );
      const apiKey = yield* Deferred.await(submittedApiKey);
      // Let `authController.respond` observe `respond` completion before `authenticate` finishes the flow.
      yield* Effect.yieldNow;
      const encoded = yield* encodeStoredApiKey({ apiKey }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "auth",
              detail: "Failed to encode API key.",
              cause,
            }),
        ),
      );
      yield* credentials.set(new TextEncoder().encode(encoded)).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "auth",
              detail: "Failed to save API key to credential store.",
              cause,
            }),
        ),
      );
      yield* harnessRuntime.registerProviderConfig({
        harnessProviderId: input.harnessProviderId,
        baseProviderId: input.descriptor.baseProviderId,
        name: input.displayName ?? input.descriptor.label,
        packageName: input.descriptor.package,
        apiKey,
        baseUrl: input.config.baseUrl || undefined,
        explicitModelId: input.config.modelId || undefined,
        customModels: input.config.customModels,
        enabled: input.config.enabled,
      });
      if (input.onCredentialsChanged) {
        yield* input.onCredentialsChanged;
      }
    }),
    logout: Effect.gen(function* () {
      yield* credentials.remove.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "logout",
              detail: "Failed to remove stored API key.",
              cause,
            }),
        ),
      );
      yield* harnessRuntime.registerProviderConfig({
        harnessProviderId: input.harnessProviderId,
        baseProviderId: input.descriptor.baseProviderId,
        name: input.displayName ?? input.descriptor.label,
        packageName: input.descriptor.package,
        apiKey:
          typeof input.config.apiKey === "string"
            ? input.config.apiKey.trim() || undefined
            : undefined,
        baseUrl: input.config.baseUrl || undefined,
        explicitModelId: input.config.modelId || undefined,
        customModels: input.config.customModels,
        enabled: input.config.enabled,
      });
      if (input.onCredentialsChanged) {
        yield* input.onCredentialsChanged;
      }
      return "Signed out.";
    }),
  });
});
