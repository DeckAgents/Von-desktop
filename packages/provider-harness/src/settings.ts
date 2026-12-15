// Shared client settings form; keep schema code browser-safe.
import {
  CustomModelSetting,
  makeProviderSettingsSchema,
  secretSetting,
  SettingsSecretValue,
  TrimmedString,
} from "@deckcode/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { HarnessProviderDescriptor } from "./providers.ts";

export function makeHarnessProviderSettingsSchema(descriptor: HarnessProviderDescriptor) {
  return makeProviderSettingsSchema(
    {
      enabled: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
      apiKey: SettingsSecretValue.pipe(
        secretSetting,
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: "API Key",
          description:
            descriptor.env.length > 0
              ? `Stored securely on host (or set ${descriptor.env[0]} in environment).`
              : "Stored securely on host.",
          providerSettingsForm: {
            control: "password",
            placeholder: descriptor.apiKeyPlaceholder,
            clearWhenEmpty: "omit",
          },
        }),
      ),
      baseUrl: TrimmedString.pipe(
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: descriptor.requiresBaseUrl ? "Base URL" : "Base URL (Optional)",
          description: descriptor.requiresBaseUrl
            ? "OpenAI-compatible API endpoint (e.g., https://api.openai.com/v1)."
            : `Optional custom ${descriptor.label} API endpoint override.`,
          providerSettingsForm: {
            placeholder: descriptor.baseUrlPlaceholder,
            clearWhenEmpty: "omit",
          },
        }),
      ),
      modelId: TrimmedString.pipe(
        Schema.withDecodingDefault(Effect.succeed("")),
        Schema.annotateKey({
          title: "Model ID (Optional)",
          description: "Explicit model ID. If omitted, available catalog models are offered.",
          providerSettingsForm: {
            placeholder: descriptor.modelIdPlaceholder,
            clearWhenEmpty: "omit",
          },
        }),
      ),
      customModels: Schema.Array(CustomModelSetting).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
      ),
    },
    {
      order: descriptor.requiresBaseUrl
        ? ["baseUrl", "apiKey", "modelId"]
        : ["apiKey", "baseUrl", "modelId"],
    },
  );
}

export const HarnessProviderSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    apiKey: SettingsSecretValue.pipe(
      secretSetting,
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "API Key",
        description: "Stored securely on host.",
        providerSettingsForm: {
          control: "password",
          placeholder: "sk-...",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    baseUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Base URL",
        description: "Optional custom API endpoint.",
        providerSettingsForm: {
          placeholder: "https://api.example.com/v1",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    modelId: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Model ID (Optional)",
        description: "Explicit model ID.",
        providerSettingsForm: {
          placeholder: "e.g. model-id",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["apiKey", "baseUrl", "modelId"],
  },
);
export type HarnessProviderSettings = typeof HarnessProviderSettings.Type;
