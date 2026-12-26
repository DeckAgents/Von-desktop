// @effect-diagnostics nodeBuiltinImport:off globalDate:off
// One-time, idempotent migration from legacy Von providerInstances/env into 9Router.
// Imports API-key providers and custom OpenAI-compatible nodes; never migrates OAuth tokens.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { ServerSettings } from "@von/contracts";

const VON_DRIVER_TO_9ROUTER_PROVIDER: Readonly<Record<string, string>> = {
  codex: "openai",
  claude: "anthropic",
  antigravity: "gemini",
  grok: "xai",
  opencode: "openrouter",
};

const VON_DRIVER_TO_9ROUTER_OAUTH_PROVIDER: Readonly<Record<string, string>> = {
  codex: "codex",
  claude: "claude",
  claudeAgent: "claude",
  antigravity: "antigravity",
  cursor: "cursor",
  grok: "grok-cli",
  kiro: "kiro",
  muse: "muse",
  opencode: "opencode",
};

const OAUTH_ONLY_DRIVERS = new Set([
  "codex",
  "claude",
  "claudeAgent",
  "antigravity",
  "cursor",
  "grok",
  "kiro",
  "muse",
  "pi",
  "fx",
]);

const ENV_KEY_SEED_TABLE: ReadonlyArray<{
  readonly envKey: string;
  readonly provider: string;
  readonly label: string;
  readonly baseUrlEnvKey?: string;
}> = [
  {
    envKey: "OPENAI_API_KEY",
    provider: "openai",
    label: "OpenAI (env)",
    baseUrlEnvKey: "OPENAI_BASE_URL",
  },
  {
    envKey: "ANTHROPIC_API_KEY",
    provider: "anthropic",
    label: "Anthropic (env)",
    baseUrlEnvKey: "ANTHROPIC_BASE_URL",
  },
  { envKey: "GEMINI_API_KEY", provider: "gemini", label: "Gemini (env)" },
  { envKey: "GOOGLE_API_KEY", provider: "gemini", label: "Gemini (env)" },
  { envKey: "OPENROUTER_API_KEY", provider: "openrouter", label: "OpenRouter (env)" },
  { envKey: "XAI_API_KEY", provider: "xai", label: "xAI (env)" },
  { envKey: "GROQ_API_KEY", provider: "groq", label: "Groq (env)" },
  { envKey: "DEEPSEEK_API_KEY", provider: "deepseek", label: "DeepSeek (env)" },
];

export interface NineRouterMigrationEntry {
  readonly kind: "provider" | "custom-node";
  readonly label: string;
  readonly provider: string;
  readonly apiKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly prefix?: string | undefined;
  readonly fingerprint: string;
}

export interface NineRouterReconnectHint {
  readonly instanceId: string;
  readonly driver: string;
  readonly provider: string;
  readonly displayName: string;
  readonly reason: string;
}

export interface NineRouterMigrationResult {
  readonly skipped: boolean;
  readonly imported: ReadonlyArray<string>;
  readonly nodesCreated: ReadonlyArray<string>;
  readonly skippedOAuth: ReadonlyArray<NineRouterReconnectHint>;
  readonly errors: ReadonlyArray<string>;
}

function extractPlainApiKey(config: Record<string, unknown>): string | undefined {
  for (const key of ["apiKey", "openaiApiKey", "anthropicApiKey", "geminiApiKey", "xaiApiKey"]) {
    const raw = config[key];
    if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  }
  return undefined;
}

function extractPlainBaseUrl(config: Record<string, unknown>): string | undefined {
  for (const key of ["baseUrl", "endpoint", "serverUrl"]) {
    const raw = config[key];
    if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  }
  return undefined;
}

function keyFingerprint(provider: string, apiKey: string, baseUrl: string): string {
  return NodeCrypto.createHash("sha256")
    .update(`${provider}|${apiKey}|${baseUrl}`)
    .digest("hex")
    .slice(0, 16);
}

function sanitizeNodePrefix(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return cleaned || "custom";
}

export function collectSeedEntriesFromSettings(
  settings: ServerSettings,
  env: Record<string, string | undefined> = process.env,
): {
  readonly entries: ReadonlyArray<NineRouterMigrationEntry>;
  readonly skippedOAuth: ReadonlyArray<NineRouterReconnectHint>;
} {
  const entriesByProvider = new Map<string, NineRouterMigrationEntry>();
  const seenFingerprints = new Set<string>();
  const skippedOAuth: NineRouterReconnectHint[] = [];

  for (const [instanceId, instance] of Object.entries(settings.providerInstances)) {
    const cfg =
      instance.config && typeof instance.config === "object"
        ? (instance.config as Record<string, unknown>)
        : undefined;
    const apiKey = cfg ? extractPlainApiKey(cfg) : undefined;
    const baseUrl = cfg ? extractPlainBaseUrl(cfg) : undefined;
    const driver = String(instance.driver);
    const mapped = VON_DRIVER_TO_9ROUTER_PROVIDER[driver];

    if (driver === "openaiCompatible" && baseUrl) {
      const prefix = sanitizeNodePrefix(instance.displayName ?? instanceId);
      const fingerprint = keyFingerprint(`custom:${prefix}`, apiKey ?? "", baseUrl);
      if (seenFingerprints.has(fingerprint)) continue;
      seenFingerprints.add(fingerprint);
      entriesByProvider.set(`custom:${prefix}`, {
        kind: "custom-node",
        label: instance.displayName ?? instanceId,
        provider: "openai-compatible",
        prefix,
        baseUrl,
        ...(apiKey ? { apiKey } : {}),
        fingerprint,
      });
      continue;
    }

    if (!apiKey) {
      // OAuth/subscription instances are never silently migrated; surface them as "sign in again".
      if (OAUTH_ONLY_DRIVERS.has(driver) && instance.enabled !== false) {
        const oauthProvider = VON_DRIVER_TO_9ROUTER_OAUTH_PROVIDER[driver] ?? driver;
        if (!skippedOAuth.some((h) => h.provider === oauthProvider)) {
          skippedOAuth.push({
            instanceId,
            driver,
            provider: oauthProvider,
            displayName: instance.displayName ?? instanceId,
            reason: "Sign in again to connect this account to the built-in router.",
          });
        }
      }
      continue;
    }

    if (!mapped) continue;
    const fingerprint = keyFingerprint(mapped, apiKey, baseUrl ?? "");
    if (seenFingerprints.has(fingerprint)) continue;
    seenFingerprints.add(fingerprint);
    // Single-connection policy: latest entry for a provider wins.
    entriesByProvider.set(mapped, {
      kind: "provider",
      label: instance.displayName ?? `${instanceId} (migrated)`,
      provider: mapped,
      apiKey,
      ...(baseUrl ? { baseUrl } : {}),
      fingerprint,
    });
  }

  for (const row of ENV_KEY_SEED_TABLE) {
    const apiKey = env[row.envKey]?.trim();
    if (!apiKey) continue;
    const baseUrl = row.baseUrlEnvKey ? env[row.baseUrlEnvKey]?.trim() || undefined : undefined;
    const fingerprint = keyFingerprint(row.provider, apiKey, baseUrl ?? "");
    if (seenFingerprints.has(fingerprint)) continue;
    seenFingerprints.add(fingerprint);
    // Do not overwrite an explicit providerInstance entry with an env variable.
    if (!entriesByProvider.has(row.provider)) {
      entriesByProvider.set(row.provider, {
        kind: "provider",
        label: row.label,
        provider: row.provider,
        apiKey,
        ...(baseUrl ? { baseUrl } : {}),
        fingerprint,
      });
    }
  }

  return { entries: [...entriesByProvider.values()], skippedOAuth };
}

export function readMigrationMarker(dataDir: string): {
  readonly migratedAt?: string;
  readonly imported?: ReadonlyArray<string>;
  readonly nodesCreated?: ReadonlyArray<string>;
  readonly skippedOAuth?: ReadonlyArray<NineRouterReconnectHint>;
  readonly errors?: ReadonlyArray<string>;
} | null {
  const markerPath = NodePath.join(dataDir, "von-migrated.json");
  if (!NodeFS.existsSync(markerPath)) return null;
  try {
    const raw = JSON.parse(NodeFS.readFileSync(markerPath, "utf8")) as {
      migratedAt?: string;
      imported?: ReadonlyArray<string>;
      nodesCreated?: ReadonlyArray<string>;
      skippedOAuth?: ReadonlyArray<NineRouterReconnectHint>;
      errors?: ReadonlyArray<string>;
    };
    if (!Array.isArray(raw.skippedOAuth)) return raw;
    // Normalize legacy markers that mapped OAuth drivers to API-key ids (e.g. antigravity -> gemini)
    // and deduplicate by provider since 9Router uses one connection per provider.
    const seenProviders = new Set<string>();
    const normalizedHints: NineRouterReconnectHint[] = [];
    for (const hint of raw.skippedOAuth) {
      const provider = VON_DRIVER_TO_9ROUTER_OAUTH_PROVIDER[hint.driver] ?? hint.provider;
      if (seenProviders.has(provider)) continue;
      seenProviders.add(provider);
      normalizedHints.push(provider === hint.provider ? hint : { ...hint, provider });
    }
    return { ...raw, skippedOAuth: normalizedHints };
  } catch {
    return null;
  }
}

export async function runOneTimeMigration(input: {
  readonly dataDir: string;
  readonly settings: ServerSettings;
  readonly env?: Record<string, string | undefined>;
  readonly createNode: (payload: {
    readonly name: string;
    readonly prefix: string;
    readonly apiType: "chat" | "responses";
    readonly baseUrl: string;
    readonly type: "openai-compatible";
  }) => Promise<{ readonly node?: { readonly id?: string } }>;
  readonly createConnection: (payload: {
    readonly provider: string;
    readonly apiKey?: string;
    readonly name: string;
    readonly allowOverwrite: true;
    readonly providerSpecificData?: Record<string, unknown>;
  }) => Promise<unknown>;
}): Promise<NineRouterMigrationResult> {
  const markerPath = NodePath.join(input.dataDir, "von-migrated.json");
  const existingMarker = readMigrationMarker(input.dataDir);
  if (existingMarker) {
    return {
      skipped: true,
      imported: [],
      nodesCreated: [],
      skippedOAuth: existingMarker.skippedOAuth ?? [],
      errors: [],
    };
  }

  const { entries, skippedOAuth } = collectSeedEntriesFromSettings(input.settings, input.env);
  const imported: string[] = [];
  const nodesCreated: string[] = [];
  const errors: string[] = [];

  for (const entry of entries) {
    try {
      if (entry.kind === "custom-node" && entry.baseUrl) {
        const nodeRes = await input.createNode({
          name: entry.label,
          prefix: entry.prefix ?? "custom",
          apiType: "chat",
          baseUrl: entry.baseUrl,
          type: "openai-compatible",
        });
        const nodeId = nodeRes?.node?.id;
        nodesCreated.push(entry.label);
        if (nodeId) {
          await input.createConnection({
            provider: nodeId,
            apiKey: entry.apiKey ?? "local",
            name: entry.label,
            allowOverwrite: true,
          });
          imported.push(entry.label);
        }
      } else {
        await input.createConnection({
          provider: entry.provider,
          ...(entry.apiKey ? { apiKey: entry.apiKey } : {}),
          name: entry.label,
          allowOverwrite: true,
          ...(entry.baseUrl ? { providerSpecificData: { baseUrl: entry.baseUrl } } : {}),
        });
        imported.push(entry.label);
      }
    } catch (err) {
      errors.push(`${entry.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  try {
    NodeFS.mkdirSync(input.dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${markerPath}.tmp`;
    NodeFS.writeFileSync(
      tmp,
      JSON.stringify(
        {
          migratedAt: new Date().toISOString(),
          imported,
          nodesCreated,
          skippedOAuth,
          errors,
        },
        null,
        2,
      ),
      "utf8",
    );
    NodeFS.renameSync(tmp, markerPath);
  } catch {
    /* best effort marker write */
  }

  return { skipped: false, imported, nodesCreated, skippedOAuth, errors };
}
