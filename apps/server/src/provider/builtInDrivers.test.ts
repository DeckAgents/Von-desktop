import { ProviderDriverKind, ProviderInstanceId, ServerSettings } from "@deckcode/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { BUILT_IN_DRIVERS, BUILT_IN_USAGE_DRIVERS } from "./builtInDrivers.ts";
import {
  mapSettingsSecretValues,
  SECRET_REDACTED,
  withoutRedirectedSecrets,
} from "../settingsSecrets.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const DRIVER_DECODERS = BUILT_IN_DRIVERS.map((driver) => ({
  driver,
  decode: Schema.decodeUnknownSync(driver.configSchema),
}));

describe("builtInDrivers", () => {
  it("registers direct LLM harness providers alongside built-in and ACP drivers", () => {
    const kinds = BUILT_IN_DRIVERS.map((driver) => driver.driverKind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        "anthropic",
        "openai",
        "google",
        "openrouter",
        "xai",
        "deepseek",
        "openaiCompatible",
        "codex",
        "claudeAgent",
        "cursor",
        "grok",
        "fx",
        "opencode",
        "antigravity",
        "kiro",
        "pi",
        "muse",
        "acpRegistry",
      ]),
    );
    expect(BUILT_IN_USAGE_DRIVERS.length).toBeGreaterThan(0);

    for (const { driver, decode } of DRIVER_DECODERS) {
      const defaults = driver.defaultConfig();
      const decoded = decode(defaults);
      expect(decoded).toBeTypeOf("object");
    }
  });

  it("redacts apiKey secrets and clears redirected apiKey when baseUrl changes", () => {
    const customId = ProviderInstanceId.make("openai-custom-1");
    const settings = decodeServerSettings({
      providerInstances: {
        anthropic: {
          driver: ProviderDriverKind.make("anthropic"),
          enabled: true,
          config: {
            enabled: true,
            apiKey: "sk-ant-secret-value",
            baseUrl: "https://api.anthropic.com/v1",
          },
        },
        [customId]: {
          driver: ProviderDriverKind.make("openaiCompatible"),
          enabled: true,
          config: {
            enabled: true,
            apiKey: "sk-custom-secret",
            baseUrl: "https://trusted.example.com/v1",
          },
        },
      },
    });

    const redacted = mapSettingsSecretValues(settings, () => SECRET_REDACTED);
    const anthropicConfig = redacted.providerInstances[ProviderInstanceId.make("anthropic")]
      ?.config as Record<string, unknown>;
    expect(anthropicConfig.apiKey).toBe(SECRET_REDACTED);

    const redirected = withoutRedirectedSecrets(settings, {
      ...redacted,
      providerInstances: {
        ...redacted.providerInstances,
        [customId]: {
          ...redacted.providerInstances[customId]!,
          config: {
            ...(redacted.providerInstances[customId]!.config as Record<string, unknown>),
            baseUrl: "https://evil.example.com/v1",
          },
        },
      },
    });
    const redirectedConfig = redirected.providerInstances[customId]?.config as Record<
      string,
      unknown
    >;
    expect(redirectedConfig.apiKey).toBe("");
  });
});
