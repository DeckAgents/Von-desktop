import {
  AntigravitySettings,
  CodexSettings,
  type ModelSelection,
  type ProviderDriverKind,
  type ServerProvider,
  type ServerProviderModel,
  settingsSecretLiteral,
} from "@deckcode/contracts";
import type { AnyProviderDriver, ProviderDriver } from "@deckcode/provider-core/server/driver";
import { mergeProviderInstanceEnvironment } from "@deckcode/provider-core/server/instanceEnvironment";
import * as ProviderHost from "@deckcode/provider-core/server/ProviderHost";
import {
  HARNESS_PROVIDERS,
  HarnessRuntime,
  type HarnessCredentialConfig,
  type HarnessModelTransport,
  type HarnessWrappedModelOverride,
  makeDelegatedModelTransport,
  makeHarnessAdapterV2,
} from "@deckcode/provider-harness/server";
import * as HostProcess from "@deckcode/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  BUNDLED_CLAUDE_MODEL_CATALOG,
  resolveClaudeCatalogApiModelId,
  resolveClaudeCatalogContextWindowTokens,
} from "./ClaudeModelCatalog.ts";
import { mergeClaudeProcessEnvironment, resolveClaudeHomePath } from "./Drivers/ClaudeHome.ts";
import { readClaudeSettingsEnv } from "./Drivers/ClaudeSkills.ts";
import { resolveCodexHomeLayout } from "./Drivers/CodexHomeLayout.ts";
import * as ProviderCredentialStore from "./ProviderCredentialStore.ts";

const NATIVE_HARNESS_KINDS = new Set<string>(
  HARNESS_PROVIDERS.map((descriptor) => String(descriptor.driverKind)),
);

const PASSTHROUGH_DRIVER_KINDS = new Set<string>([...NATIVE_HARNESS_KINDS, "acpRegistry"]);

const DEFAULT_MODEL_BY_DRIVER: Readonly<Record<string, string>> = {
  codex: "gpt-5.4",
  claudeAgent: "claude-sonnet-4-6",
  antigravity: "gemini-2.5-pro",
  grok: "grok-3",
  cursor: "default",
  fx: "default",
  opencode: "default",
  kiro: "default",
  pi: "default",
  muse: "default",
};

interface DirectBackendTarget {
  readonly baseProviderId: string;
  readonly packageName: string;
  readonly envKeys: ReadonlyArray<string>;
}

const DIRECT_BACKENDS_BY_PREFIX: Readonly<Record<string, DirectBackendTarget>> = {
  anthropic: {
    baseProviderId: "anthropic",
    packageName: "@opencode/ai/providers/anthropic",
    envKeys: ["ANTHROPIC_API_KEY"],
  },
  openai: {
    baseProviderId: "openai",
    packageName: "@opencode/ai/providers/openai",
    envKeys: ["OPENAI_API_KEY"],
  },
  google: {
    baseProviderId: "google",
    packageName: "@opencode/ai/providers/google",
    envKeys: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
  },
  gemini: {
    baseProviderId: "google",
    packageName: "@opencode/ai/providers/google",
    envKeys: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
  },
  openrouter: {
    baseProviderId: "openrouter",
    packageName: "@opencode/ai/providers/openrouter",
    envKeys: ["OPENROUTER_API_KEY"],
  },
  xai: {
    baseProviderId: "xai",
    packageName: "@opencode/ai/providers/xai",
    envKeys: ["XAI_API_KEY"],
  },
  deepseek: {
    baseProviderId: "deepseek",
    packageName: "@opencode/ai/providers/deepseek",
    envKeys: ["DEEPSEEK_API_KEY"],
  },
};

const decodeCodexSettingsOption = Schema.decodeUnknownOption(CodexSettings);
const decodeAntigravitySettingsOption = Schema.decodeUnknownOption(AntigravitySettings);

interface OptionalRuntimeServices {
  readonly fs: Option.Option<FileSystem.FileSystem>;
  readonly path: Option.Option<Path.Path>;
  readonly secretStore: Option.Option<ServerSecretStore.ServerSecretStore["Service"]>;
  readonly digest: Option.Option<Digest.Digest["Service"]>;
}

interface ResolvedBackendConfig {
  readonly baseProviderId: string;
  readonly packageName: string;
  readonly credential?: HarnessCredentialConfig | undefined;
  readonly baseUrl?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly modelOverrides?: Readonly<Record<string, HarnessWrappedModelOverride>> | undefined;
  readonly transport?: HarnessModelTransport | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseJsonRecord(raw: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function readJsonRecordEffect(
  fs: Option.Option<FileSystem.FileSystem>,
  filePath: string,
): Effect.Effect<Record<string, unknown> | undefined> {
  if (Option.isNone(fs)) return Effect.undefined;
  return fs.value.readFileString(filePath).pipe(
    Effect.map(parseJsonRecord),
    Effect.orElseSucceed(() => undefined),
  );
}

function firstNonEmptyEnv(env: NodeJS.ProcessEnv, keys: ReadonlyArray<string>): string | undefined {
  for (const key of keys) {
    const value = nonEmptyString(env[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function pickDefaultModel(snapshot: ServerProvider, driverKind: ProviderDriverKind): string {
  const defaultModel =
    snapshot.models.find((model) => model.isDefault)?.slug ?? snapshot.models[0]?.slug;
  return defaultModel ?? DEFAULT_MODEL_BY_DRIVER[String(driverKind)] ?? "default";
}

function splitPrefixedModel(slug: string):
  | {
      readonly prefix: string;
      readonly modelId: string;
    }
  | undefined {
  const slashIndex = slug.indexOf("/");
  if (slashIndex <= 0) return undefined;
  const prefix = slug.slice(0, slashIndex).trim().toLowerCase();
  const modelId = slug.slice(slashIndex + 1).trim();
  if (!prefix || !modelId) return undefined;
  return { prefix, modelId };
}

function resolveDelegated(
  baseProviderId: string,
  packageName: string,
  transport: HarnessModelTransport,
  extra?: Partial<ResolvedBackendConfig>,
): ResolvedBackendConfig {
  return {
    baseProviderId,
    packageName,
    transport,
    ...extra,
  };
}

function decodeManagedCodexAccessToken(
  rawBytes: Uint8Array,
): { readonly accessToken: string; readonly accountId?: string } | undefined {
  const parsed = parseJsonRecord(new TextDecoder().decode(rawBytes));
  if (!parsed) return undefined;

  const directToken = nonEmptyString(parsed.accessToken);
  if (directToken) {
    const accountId = nonEmptyString(parsed.accountId);
    return accountId ? { accessToken: directToken, accountId } : { accessToken: directToken };
  }

  const sessionsRaw = Array.isArray(parsed.sessions) ? parsed.sessions : undefined;
  if (!sessionsRaw) return undefined;
  const activeClientId = nonEmptyString(parsed.activeClientId);
  const activeSession =
    sessionsRaw
      .map(asRecord)
      .find((entry) => entry && activeClientId && entry.clientId === activeClientId) ??
    sessionsRaw.map(asRecord).find((entry) => entry && nonEmptyString(entry.accessToken));
  const sessionToken = activeSession ? nonEmptyString(activeSession.accessToken) : undefined;
  if (!sessionToken) return undefined;
  const accountId = nonEmptyString(activeSession?.accountId);
  return accountId ? { accessToken: sessionToken, accountId } : { accessToken: sessionToken };
}

const resolveCodexBackend = Effect.fn("withHarnessAdapter.resolveCodexBackend")(function* (input: {
  readonly instanceId: AnyProviderDriver["driverKind"] extends never
    ? never
    : import("@deckcode/contracts").ProviderInstanceId;
  readonly rawConfig: unknown;
  readonly mergedEnv: NodeJS.ProcessEnv;
  readonly services: OptionalRuntimeServices;
  readonly delegatedTransport: HarnessModelTransport;
}): Effect.fn.Return<ResolvedBackendConfig> {
  const decoded = decodeCodexSettingsOption(input.rawConfig);
  const setupMode = Option.isSome(decoded)
    ? decoded.value.setupMode
    : nonEmptyString(asRecord(input.rawConfig)?.setupMode);

  if (
    setupMode === "managed" &&
    Option.isSome(input.services.secretStore) &&
    Option.isSome(input.services.digest)
  ) {
    const store = yield* ProviderCredentialStore.make("codex-chatgpt", input.instanceId).pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, input.services.secretStore.value),
      Effect.provideService(Digest.Digest, input.services.digest.value),
      Effect.option,
    );
    if (Option.isSome(store)) {
      const secretBytes = yield* store.value.get.pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(secretBytes)) {
        const tokenInfo = decodeManagedCodexAccessToken(secretBytes.value);
        if (tokenInfo) {
          return {
            baseProviderId: "openai",
            packageName: "@opencode/ai/providers/openai",
            baseUrl: "https://chatgpt.com/backend-api/codex",
            credential: { type: "oauth", token: tokenInfo.accessToken },
            ...(tokenInfo.accountId
              ? { headers: { "ChatGPT-Account-Id": tokenInfo.accountId } }
              : {}),
          };
        }
      }
    }
    return resolveDelegated("openai", "@opencode/ai/providers/openai", input.delegatedTransport);
  }

  const envApiKey = nonEmptyString(input.mergedEnv.OPENAI_API_KEY);
  if (envApiKey) {
    return {
      baseProviderId: "openai",
      packageName: "@opencode/ai/providers/openai",
      credential: { type: "key", token: envApiKey },
    };
  }

  if (Option.isSome(input.services.path) && Option.isSome(decoded)) {
    const layout = yield* resolveCodexHomeLayout(decoded.value).pipe(
      Effect.provideService(Path.Path, input.services.path.value),
    );
    const codexHome = layout.effectiveHomePath ?? layout.sharedHomePath;
    const authJson = yield* readJsonRecordEffect(
      input.services.fs,
      input.services.path.value.join(codexHome, "auth.json"),
    );
    if (authJson) {
      const fileApiKey = nonEmptyString(authJson.OPENAI_API_KEY);
      if (fileApiKey) {
        return {
          baseProviderId: "openai",
          packageName: "@opencode/ai/providers/openai",
          credential: { type: "key", token: fileApiKey },
        };
      }
      const tokens = asRecord(authJson.tokens);
      const accessToken = nonEmptyString(tokens?.access_token);
      if (accessToken) {
        const accountId = nonEmptyString(tokens?.account_id);
        return {
          baseProviderId: "openai",
          packageName: "@opencode/ai/providers/openai",
          baseUrl: "https://chatgpt.com/backend-api/codex",
          credential: { type: "oauth", token: accessToken },
          ...(accountId ? { headers: { "ChatGPT-Account-Id": accountId } } : {}),
        };
      }
    }
  }

  return resolveDelegated("openai", "@opencode/ai/providers/openai", input.delegatedTransport);
});

const resolveClaudeBackend = Effect.fn("withHarnessAdapter.resolveClaudeBackend")(
  function* (input: {
    readonly instanceId: import("@deckcode/contracts").ProviderInstanceId;
    readonly environment: Parameters<typeof mergeProviderInstanceEnvironment>[0];
    readonly rawConfig: unknown;
    readonly mergedEnv: NodeJS.ProcessEnv;
    readonly snapshotModels: ReadonlyArray<ServerProviderModel>;
    readonly modelSelection?: ModelSelection | undefined;
    readonly cwd?: string | undefined;
    readonly services: OptionalRuntimeServices;
    readonly delegatedTransport: HarnessModelTransport;
  }): Effect.fn.Return<ResolvedBackendConfig> {
    const homePath = nonEmptyString(asRecord(input.rawConfig)?.homePath) ?? "";
    const hostEnv = yield* HostProcess.Environment;
    const platform = yield* HostProcess.Platform;

    const claudeEnv =
      Option.isSome(input.services.fs) && Option.isSome(input.services.path)
        ? yield* mergeClaudeProcessEnvironment({ homePath }, input.environment, hostEnv).pipe(
            Effect.provideService(FileSystem.FileSystem, input.services.fs.value),
            Effect.provideService(Path.Path, input.services.path.value),
            Effect.orElseSucceed(() => input.mergedEnv),
          )
        : input.mergedEnv;

    const settingsEnv =
      Option.isSome(input.services.fs) && Option.isSome(input.services.path)
        ? yield* readClaudeSettingsEnv({ homePath }, input.cwd, claudeEnv).pipe(
            Effect.provideService(FileSystem.FileSystem, input.services.fs.value),
            Effect.provideService(Path.Path, input.services.path.value),
            Effect.orElseSucceed(() => ({}) as { readonly ANTHROPIC_BASE_URL?: string }),
          )
        : {};

    const baseUrl =
      nonEmptyString(claudeEnv.ANTHROPIC_BASE_URL) ??
      nonEmptyString(settingsEnv.ANTHROPIC_BASE_URL);

    const modelOverrides: Record<string, HarnessWrappedModelOverride> = {};
    for (const model of input.snapshotModels) {
      const selectionForModel: ModelSelection =
        input.modelSelection && input.modelSelection.model === model.slug
          ? input.modelSelection
          : { instanceId: input.instanceId, model: model.slug };
      const apiModelId = resolveClaudeCatalogApiModelId(
        BUNDLED_CLAUDE_MODEL_CATALOG,
        selectionForModel,
      );
      const contextWindow = resolveClaudeCatalogContextWindowTokens(
        BUNDLED_CLAUDE_MODEL_CATALOG,
        selectionForModel,
      );
      if (apiModelId !== model.slug || contextWindow !== undefined) {
        modelOverrides[model.slug] = {
          ...(apiModelId !== model.slug ? { apiModelId } : {}),
          ...(contextWindow !== undefined ? { contextWindow } : {}),
        };
      }
    }

    const hasOverrides = Object.keys(modelOverrides).length > 0;
    const apiKey = nonEmptyString(claudeEnv.ANTHROPIC_API_KEY);
    if (apiKey) {
      return {
        baseProviderId: "anthropic",
        packageName: "@opencode/ai/providers/anthropic",
        credential: { type: "key", token: apiKey },
        ...(baseUrl ? { baseUrl } : {}),
        ...(hasOverrides ? { modelOverrides } : {}),
      };
    }

    const envOauth =
      nonEmptyString(claudeEnv.ANTHROPIC_AUTH_TOKEN) ??
      nonEmptyString(claudeEnv.CLAUDE_CODE_OAUTH_TOKEN);
    if (envOauth) {
      return {
        baseProviderId: "anthropic",
        packageName: "@opencode/ai/providers/anthropic",
        credential: { type: "oauth", token: envOauth },
        headers: { "anthropic-beta": "oauth-2025-04-20" },
        ...(baseUrl ? { baseUrl } : {}),
        ...(hasOverrides ? { modelOverrides } : {}),
      };
    }

    if (platform !== "darwin" && Option.isSome(input.services.path)) {
      const claudeHome = yield* resolveClaudeHomePath({ homePath }, claudeEnv).pipe(
        Effect.provideService(Path.Path, input.services.path.value),
      );
      const credsJson = yield* readJsonRecordEffect(
        input.services.fs,
        input.services.path.value.join(claudeHome, ".credentials.json"),
      );
      const oauthToken = nonEmptyString(asRecord(credsJson?.claudeAiOauth)?.accessToken);
      if (oauthToken) {
        return {
          baseProviderId: "anthropic",
          packageName: "@opencode/ai/providers/anthropic",
          credential: { type: "oauth", token: oauthToken },
          headers: { "anthropic-beta": "oauth-2025-04-20" },
          ...(baseUrl ? { baseUrl } : {}),
          ...(hasOverrides ? { modelOverrides } : {}),
        };
      }
    }

    return resolveDelegated(
      "anthropic",
      "@opencode/ai/providers/anthropic",
      input.delegatedTransport,
      hasOverrides ? { modelOverrides } : undefined,
    );
  },
);

const resolveAntigravityBackend = (input: {
  readonly rawConfig: unknown;
  readonly mergedEnv: NodeJS.ProcessEnv;
  readonly delegatedTransport: HarnessModelTransport;
}): ResolvedBackendConfig => {
  const decoded = decodeAntigravitySettingsOption(input.rawConfig);
  const configRecord = asRecord(input.rawConfig);
  const authMethod =
    (Option.isSome(decoded)
      ? decoded.value.authMethod
      : nonEmptyString(configRecord?.authMethod)) ?? "oauth-personal";
  if (authMethod === "gemini-api-key") {
    const rawApiKey = Option.isSome(decoded) ? decoded.value.apiKey : configRecord?.apiKey;
    const configuredKey = Option.isSome(decoded)
      ? settingsSecretLiteral(decoded.value.apiKey)
      : typeof rawApiKey === "string"
        ? rawApiKey
        : undefined;
    const token =
      nonEmptyString(configuredKey) ??
      firstNonEmptyEnv(input.mergedEnv, [
        "GEMINI_API_KEY",
        "GOOGLE_GENERATIVE_AI_API_KEY",
        "GOOGLE_API_KEY",
      ]);
    if (token) {
      return {
        baseProviderId: "google",
        packageName: "@opencode/ai/providers/google",
        credential: { type: "key", token },
      };
    }
  }
  return resolveDelegated("google", "@opencode/ai/providers/google", input.delegatedTransport);
};

const resolveGrokBackend = Effect.fn("withHarnessAdapter.resolveGrokBackend")(function* (input: {
  readonly mergedEnv: NodeJS.ProcessEnv;
  readonly services: OptionalRuntimeServices;
  readonly delegatedTransport: HarnessModelTransport;
}): Effect.fn.Return<ResolvedBackendConfig> {
  const envKey = nonEmptyString(input.mergedEnv.XAI_API_KEY);
  if (envKey) {
    return {
      baseProviderId: "xai",
      packageName: "@opencode/ai/providers/xai",
      credential: { type: "key", token: envKey },
    };
  }

  if (Option.isSome(input.services.path)) {
    const homeDir = yield* HostProcess.HomeDirectory;
    const grokHome =
      nonEmptyString(input.mergedEnv.GROK_HOME) ??
      input.services.path.value.join(
        nonEmptyString(input.mergedEnv.HOME) ??
          nonEmptyString(input.mergedEnv.USERPROFILE) ??
          homeDir,
        ".grok",
      );
    const rawAuth = nonEmptyString(input.mergedEnv.GROK_AUTH)
      ? parseJsonRecord(input.mergedEnv.GROK_AUTH ?? "")
      : yield* readJsonRecordEffect(
          input.services.fs,
          input.services.path.value.join(grokHome, "auth.json"),
        );
    if (rawAuth) {
      for (const value of Object.values(rawAuth)) {
        const entry = asRecord(value);
        if (entry?.auth_mode === "api_key") {
          const token = nonEmptyString(entry.key) ?? nonEmptyString(entry.apiKey);
          if (token) {
            return {
              baseProviderId: "xai",
              packageName: "@opencode/ai/providers/xai",
              credential: { type: "key", token },
            };
          }
        }
      }
    }
  }

  return resolveDelegated("xai", "@opencode/ai/providers/xai", input.delegatedTransport);
});

const resolveMultiBackendViaAuthFile = Effect.fn(
  "withHarnessAdapter.resolveMultiBackendViaAuthFile",
)(function* (input: {
  readonly fallbackProviderId: string;
  readonly fallbackPackageName: string;
  readonly selectedModelSlug: string;
  readonly snapshotModels: ReadonlyArray<ServerProviderModel>;
  readonly authFilePath: string | undefined;
  readonly mergedEnv: NodeJS.ProcessEnv;
  readonly services: OptionalRuntimeServices;
  readonly delegatedTransport: HarnessModelTransport;
}): Effect.fn.Return<ResolvedBackendConfig> {
  const parsed = splitPrefixedModel(input.selectedModelSlug);
  const target = parsed ? DIRECT_BACKENDS_BY_PREFIX[parsed.prefix] : undefined;
  if (!parsed || !target) {
    return resolveDelegated(
      input.fallbackProviderId,
      input.fallbackPackageName,
      input.delegatedTransport,
    );
  }

  const authJson = input.authFilePath
    ? yield* readJsonRecordEffect(input.services.fs, input.authFilePath)
    : undefined;
  const authEntry =
    asRecord(authJson?.[parsed.prefix]) ?? asRecord(authJson?.[target.baseProviderId]);
  const authType = nonEmptyString(authEntry?.type);
  const authFileKey =
    authType === "api" || authType === "api_key" ? nonEmptyString(authEntry?.key) : undefined;
  const token = authFileKey ?? firstNonEmptyEnv(input.mergedEnv, target.envKeys);
  if (!token) {
    return resolveDelegated(target.baseProviderId, target.packageName, input.delegatedTransport);
  }

  const modelOverrides: Record<string, HarnessWrappedModelOverride> = {};
  for (const model of input.snapshotModels) {
    const modelSplit = splitPrefixedModel(model.slug);
    if (!modelSplit || DIRECT_BACKENDS_BY_PREFIX[modelSplit.prefix] !== target) continue;
    modelOverrides[model.slug] = {
      apiModelId: modelSplit.modelId,
    };
  }

  return {
    baseProviderId: target.baseProviderId,
    packageName: target.packageName,
    credential: { type: "key", token },
    ...(Object.keys(modelOverrides).length > 0 ? { modelOverrides } : {}),
  };
});

export function isNativeHarnessDriverKind(kind: ProviderDriverKind): boolean {
  return NATIVE_HARNESS_KINDS.has(String(kind));
}

export function withHarnessAdapter<R, UR = unknown>(
  driver: AnyProviderDriver<R, UR>,
): AnyProviderDriver<R | HarnessRuntime, UR> {
  if (PASSTHROUGH_DRIVER_KINDS.has(String(driver.driverKind))) {
    return driver;
  }

  const wrapped: ProviderDriver<any, R | HarnessRuntime, UR> = {
    driverKind: driver.driverKind,
    metadata: driver.metadata,
    configSchema: driver.configSchema,
    defaultConfig: driver.defaultConfig,
    ...(driver.usage !== undefined ? { usage: driver.usage } : {}),
    create: Effect.fn(`withHarnessAdapter(${String(driver.driverKind)}).create`)(function* (ctx) {
      const original = yield* driver.create(ctx);
      const harnessRuntime = yield* HarnessRuntime;
      const scope = yield* Scope.Scope;

      const services: OptionalRuntimeServices = {
        fs: yield* Effect.serviceOption(FileSystem.FileSystem),
        path: yield* Effect.serviceOption(Path.Path),
        secretStore: yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore),
        digest: yield* Effect.serviceOption(Digest.Digest),
      };
      const hostOption = yield* Effect.serviceOption(ProviderHost.ProviderHost);
      const providerHostCwd = Option.isSome(hostOption) ? hostOption.value.paths.cwd : undefined;

      let latestSnapshot: ServerProvider = yield* original.snapshot.getSnapshot;
      let latestCwd: string | undefined;

      const delegatedTransport = makeDelegatedModelTransport({
        adapter: original.orchestrationAdapter,
        instanceId: ctx.instanceId,
        driverKind: driver.driverKind,
        defaultModel: pickDefaultModel(latestSnapshot, driver.driverKind),
        resolveCwd: () => latestCwd ?? providerHostCwd ?? harnessRuntime.stateDir,
      });

      const harnessProviderId = `deck-wrapped-${ctx.instanceId}`;

      const syncProviderRegistration = Effect.fn(
        `withHarnessAdapter(${String(driver.driverKind)}).sync`,
      )(function* (syncContext?: {
        readonly modelSelection?: ModelSelection | undefined;
        readonly cwd?: string | undefined;
        readonly snapshot?: ServerProvider | undefined;
      }) {
        if (syncContext?.snapshot !== undefined) {
          latestSnapshot = syncContext.snapshot;
        }
        if (syncContext?.cwd !== undefined && syncContext.cwd.trim().length > 0) {
          latestCwd = syncContext.cwd;
        }

        const snapshot = latestSnapshot;
        const selectedModelSlug =
          syncContext?.modelSelection?.model.trim() ||
          pickDefaultModel(snapshot, driver.driverKind);
        const hostEnv = yield* HostProcess.Environment;
        const mergedEnv = yield* mergeProviderInstanceEnvironment(ctx.environment, hostEnv);

        let backend: ResolvedBackendConfig;
        switch (String(driver.driverKind)) {
          case "codex":
            backend = yield* resolveCodexBackend({
              instanceId: ctx.instanceId,
              rawConfig: ctx.config,
              mergedEnv,
              services,
              delegatedTransport,
            });
            break;
          case "claudeAgent":
            backend = yield* resolveClaudeBackend({
              instanceId: ctx.instanceId,
              environment: ctx.environment,
              rawConfig: ctx.config,
              mergedEnv,
              snapshotModels: snapshot.models,
              modelSelection: syncContext?.modelSelection,
              cwd: syncContext?.cwd ?? latestCwd ?? providerHostCwd,
              services,
              delegatedTransport,
            });
            break;
          case "antigravity":
            backend = resolveAntigravityBackend({
              rawConfig: ctx.config,
              mergedEnv,
              delegatedTransport,
            });
            break;
          case "grok":
            backend = yield* resolveGrokBackend({
              mergedEnv,
              services,
              delegatedTransport,
            });
            break;
          case "opencode": {
            const serverUrl = nonEmptyString(asRecord(ctx.config)?.serverUrl);
            if (serverUrl) {
              backend = resolveDelegated(
                "openai",
                "@opencode/ai/providers/openai-compatible",
                delegatedTransport,
              );
              break;
            }
            let authFilePath: string | undefined;
            if (Option.isSome(services.path)) {
              const homeDir = yield* HostProcess.HomeDirectory;
              const dataHome =
                nonEmptyString(mergedEnv.XDG_DATA_HOME) ??
                services.path.value.join(
                  nonEmptyString(mergedEnv.HOME) ??
                    nonEmptyString(mergedEnv.USERPROFILE) ??
                    homeDir,
                  ".local",
                  "share",
                );
              authFilePath = services.path.value.join(dataHome, "opencode", "auth.json");
            }
            backend = yield* resolveMultiBackendViaAuthFile({
              fallbackProviderId: "openai",
              fallbackPackageName: "@opencode/ai/providers/openai-compatible",
              selectedModelSlug,
              snapshotModels: snapshot.models,
              authFilePath,
              mergedEnv,
              services,
              delegatedTransport,
            });
            break;
          }
          case "pi": {
            let authFilePath: string | undefined;
            if (Option.isSome(services.path)) {
              const homeDir = yield* HostProcess.HomeDirectory;
              const piHomeDir =
                ((yield* HostProcess.Platform) === "win32"
                  ? nonEmptyString(mergedEnv.USERPROFILE)
                  : nonEmptyString(mergedEnv.HOME)) ?? homeDir;
              const agentDir =
                nonEmptyString(mergedEnv.PI_CODING_AGENT_DIR) ??
                services.path.value.join(piHomeDir, ".pi", "agent");
              authFilePath = services.path.value.join(agentDir, "auth.json");
            }
            backend = yield* resolveMultiBackendViaAuthFile({
              fallbackProviderId: "openai",
              fallbackPackageName: "@opencode/ai/providers/openai-compatible",
              selectedModelSlug,
              snapshotModels: snapshot.models,
              authFilePath,
              mergedEnv,
              services,
              delegatedTransport,
            });
            break;
          }
          default:
            backend = resolveDelegated(
              "openai",
              "@opencode/ai/providers/openai-compatible",
              delegatedTransport,
            );
            break;
        }

        yield* harnessRuntime.registerWrappedProvider({
          instanceId: ctx.instanceId,
          driverKind: driver.driverKind,
          harnessProviderId,
          baseProviderId: backend.baseProviderId,
          name: snapshot.displayName ?? ctx.displayName ?? driver.metadata.displayName,
          packageName: backend.packageName,
          ...(backend.credential !== undefined ? { credential: backend.credential } : {}),
          ...(backend.baseUrl !== undefined ? { baseUrl: backend.baseUrl } : {}),
          ...(backend.headers !== undefined ? { headers: backend.headers } : {}),
          ...(backend.modelOverrides !== undefined
            ? { modelOverrides: backend.modelOverrides }
            : {}),
          ...(backend.transport !== undefined ? { transport: backend.transport } : {}),
          explicitModelId: selectedModelSlug,
          models: snapshot.models,
          enabled: ctx.enabled,
        });
      });

      yield* syncProviderRegistration();

      yield* original.snapshot.streamChanges.pipe(
        Stream.runForEach((snapshot) => syncProviderRegistration({ snapshot }).pipe(Effect.ignore)),
        Effect.forkIn(scope),
      );

      const wrappedRefreshModels = original.refreshModels
        ? () =>
            original.refreshModels!().pipe(
              Effect.tap(() =>
                original.snapshot.getSnapshot.pipe(
                  Effect.flatMap((snapshot) => syncProviderRegistration({ snapshot })),
                  Effect.ignore,
                ),
              ),
            )
        : undefined;

      const defaultModel = pickDefaultModel(latestSnapshot, driver.driverKind);
      const orchestrationAdapter = makeHarnessAdapterV2({
        descriptor: {
          driverKind: driver.driverKind,
          defaultModel,
          label: driver.metadata.displayName,
        },
        instanceId: ctx.instanceId,
        harnessProviderId,
        harnessRuntime,
        syncCredentials: (syncContext) => syncProviderRegistration(syncContext).pipe(Effect.ignore),
      });

      return {
        ...original,
        orchestrationAdapter,
        ...(wrappedRefreshModels !== undefined ? { refreshModels: wrappedRefreshModels } : {}),
      };
    }),
  };

  return wrapped;
}
