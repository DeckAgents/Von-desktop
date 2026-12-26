// @effect-diagnostics nodeBuiltinImport:off
// Projects connected 9Router providers and their live LLM models onto Von's
// ServerProvider contract so the existing model picker, chat view, mentions, and
// tooltips work seamlessly when `nativeAiLoopEnabled === true`.

import {
  isNineRouterInstanceId,
  NINE_ROUTER_INSTANCE_PREFIX,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
} from "@von/contracts";
import { createModelCapabilities } from "@von/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { NineRouterCatalogProvider } from "./NineRouterCatalog.ts";
import type { NineRouterServiceShape } from "./NineRouterService.ts";

export { isNineRouterInstanceId, NINE_ROUTER_INSTANCE_PREFIX };

export function nineRouterInstanceIdForProvider(providerId: string): ProviderInstanceId {
  const sanitized = providerId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return ProviderInstanceId.make(`${NINE_ROUTER_INSTANCE_PREFIX}${sanitized || "provider"}`);
}

function validHexAccent(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : undefined;
}

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
};

const WORD_CASING: Readonly<Record<string, string>> = {
  gpt: "GPT",
  oss: "OSS",
  llm: "LLM",
  vlm: "VLM",
  vl: "VL",
  api: "API",
  it: "IT",
  qa: "QA",
  swe: "SWE",
  xl: "XL",
  xhigh: "XHigh",
  o1: "o1",
  o3: "o3",
  o4: "o4",
  r1: "R1",
  r2: "R2",
  v1: "v1",
  v2: "v2",
  v3: "v3",
  v4: "v4",
  deepseek: "DeepSeek",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  qwen: "Qwen",
  mistral: "Mistral",
  devstral: "Devstral",
  codestral: "Codestral",
  minimax: "MiniMax",
  grok: "Grok",
};

const VARIANT_WORDS = new Set([
  "pro",
  "flash",
  "mini",
  "max",
  "lite",
  "nano",
  "ultra",
  "plus",
  "fast",
  "turbo",
  "preview",
  "latest",
  "thinking",
  "reasoning",
  "build",
  "code",
  "image",
  "vision",
  "audio",
  "live",
  "custom",
  "tools",
  "exp",
  "experimental",
  "chat",
  "tiered",
]);

const TRAILING_EFFORT_SUFFIX_RE = /-(none|minimal|low|medium|high|xhigh|max)$/i;
const TRAILING_EFFORT_PAREN_RE = /\s*\((?:none|minimal|low|medium|high|xhigh|max)\)\s*$/i;
const VERSION_TOKEN_RE = /^v?\d+(?:\.\d+)*[a-z]?$/i;

function formatEffortLabel(level: string): string {
  return EFFORT_LABELS[level.toLowerCase()] ?? level.charAt(0).toUpperCase() + level.slice(1);
}

function extractEffortSuffix(displayPart: string): {
  readonly base: string;
  readonly effort: string | undefined;
} {
  const match = TRAILING_EFFORT_SUFFIX_RE.exec(displayPart);
  if (!match || !match[1]) return { base: displayPart, effort: undefined };
  const base = displayPart.slice(0, match.index);
  if (!base) return { base: displayPart, effort: undefined };
  return { base, effort: match[1].toLowerCase() };
}

function humanizeToken(token: string): string {
  const lower = token.toLowerCase();
  if (WORD_CASING[lower]) return WORD_CASING[lower];
  if (VERSION_TOKEN_RE.test(token)) return token;
  if (/^\d+[bmk]$/i.test(token)) return token.toUpperCase();
  return token.charAt(0).toUpperCase() + token.slice(1);
}

function humanizeModelSlug(displayPart: string): string {
  const { base, effort } = extractEffortSuffix(displayPart);
  const rawTokens = base.split(/[-_]+/).filter((t) => t.length > 0);
  const words = rawTokens.map(humanizeToken);
  const joined = words
    .join(" ")
    .replace(/\bGPT (\d+(?:\.\d+)*)\b/g, "GPT-$1")
    .trim();
  const baseLabel = joined || displayPart;
  return effort ? `${baseLabel} (${formatEffortLabel(effort)})` : baseLabel;
}

function formatModelShortName(fullName: string): string {
  let short = fullName.replace(TRAILING_EFFORT_PAREN_RE, "").trim();
  // Strip leading family prefix (and Gemini generation number when followed by a codename such as Helium/Hydrogen).
  const geminiMatch = /^Gemini\s+(?:(\d+(?:\.\d+)*)\s+)?(.+)$/i.exec(short);
  if (geminiMatch && geminiMatch[2]) {
    const version = geminiMatch[1];
    const rest = geminiMatch[2].trim();
    const firstWord = rest.split(/[\s-]+/)[0]?.toLowerCase() ?? "";
    if (
      version &&
      firstWord &&
      !VARIANT_WORDS.has(firstWord) &&
      !VERSION_TOKEN_RE.test(firstWord)
    ) {
      short = rest;
    } else if (version) {
      short = `${version} ${rest}`;
    } else {
      short = rest;
    }
  } else {
    short = short.replace(/^(?:Claude|Muse)\s+/i, "").trim();
  }
  const finalShort = short || fullName;
  return finalShort.length > 48 ? `${finalShort.slice(0, 45)}...` : finalShort;
}

function ensureTieredQualifier(name: string, displayPart: string): string {
  if (!/(?:^|-)tiered(?:$|-)/i.test(displayPart) || /\btiered\b/i.test(name)) {
    return name;
  }
  const effortMatch = TRAILING_EFFORT_PAREN_RE.exec(name);
  if (effortMatch) {
    return `${name.slice(0, effortMatch.index).trim()} Tiered ${effortMatch[0].trim()}`;
  }
  return `${name} Tiered`;
}

function buildProviderModel(
  raw: {
    readonly id: string;
    readonly owned_by: string;
    readonly thinking_levels?: ReadonlyArray<string>;
  },
  defaultModel: string | null,
  catalogModelNames: ReadonlyMap<string, string>,
): ServerProviderModel {
  const slug = raw.id;
  const slash = slug.indexOf("/");
  const displayPart = slash >= 0 ? slug.slice(slash + 1) : slug;
  const { effort: slugEffort } = extractEffortSuffix(displayPart);
  const catalogName = catalogModelNames.get(displayPart);
  const rawFullName =
    catalogName && catalogName.trim().length > 0 && catalogName.trim() !== displayPart
      ? catalogName.trim()
      : humanizeModelSlug(displayPart);
  const name = ensureTieredQualifier(rawFullName, displayPart);
  const shortName = formatModelShortName(name);
  const thinkingLevels = raw.thinking_levels;
  const hasSlugEffort =
    slugEffort !== undefined &&
    Array.isArray(thinkingLevels) &&
    thinkingLevels.some((lvl) => lvl.toLowerCase() === slugEffort);
  const capabilities = createModelCapabilities({
    optionDescriptors:
      Array.isArray(thinkingLevels) && thinkingLevels.length > 0
        ? [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              role: "reasoning",
              ...(hasSlugEffort ? { currentValue: slugEffort } : {}),
              options: thinkingLevels.map((lvl) => ({
                id: lvl,
                label: formatEffortLabel(lvl),
                ...(hasSlugEffort && lvl.toLowerCase() === slugEffort ? { isDefault: true } : {}),
              })),
            },
          ]
        : [],
  });

  return {
    slug,
    name: name || slug,
    shortName,
    isCustom: false,
    ...(defaultModel && (displayPart === defaultModel || slug === defaultModel)
      ? { isDefault: true }
      : {}),
    capabilities,
  };
}

export const buildNineRouterProviderSnapshots = Effect.fn("NineRouterProviderSnapshots.build")(
  function* (nineRouter: NineRouterServiceShape, options?: { readonly refreshModels?: boolean }) {
    const refreshModels = options?.refreshModels === true;
    const [provRes, catalogRes, modelsRes, nodesRes] = yield* Effect.all([
      nineRouter.listProviders(false).pipe(Effect.orElseSucceed(() => ({ connections: [] }))),
      nineRouter.getCatalog(false).pipe(
        Effect.orElseSucceed(() => ({
          providers: [],
          customNodeTypes: [],
          counts: { total: 0, visible: 0, llm: 0 },
        })),
      ),
      nineRouter.listModels({ kind: "llm", refresh: refreshModels }).pipe(
        Effect.orElseSucceed(() => ({
          object: "list" as const,
          data: [],
          models: [],
          groups: [],
        })),
      ),
      nineRouter.listNodes().pipe(Effect.orElseSucceed(() => ({ nodes: [] }))),
    ]);

    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const connections = Array.isArray(provRes["connections"])
      ? (provRes["connections"] as ReadonlyArray<Record<string, unknown>>)
      : [];
    const nodes = Array.isArray(nodesRes["nodes"])
      ? (nodesRes["nodes"] as ReadonlyArray<Record<string, unknown>>)
      : [];

    const catalogById = new Map<string, NineRouterCatalogProvider>();
    for (const entry of catalogRes.providers) {
      catalogById.set(entry.id, entry);
    }
    const nodeById = new Map<string, Record<string, unknown>>();
    for (const node of nodes) {
      if (typeof node["id"] === "string") nodeById.set(node["id"], node);
    }

    const seenProviders = new Set<string>();
    const snapshots: ServerProvider[] = [];

    for (const conn of connections) {
      const providerId = typeof conn["provider"] === "string" ? conn["provider"] : "";
      if (!providerId || seenProviders.has(providerId)) continue;
      if (conn["isActive"] === false) continue;
      seenProviders.add(providerId);

      const cat = catalogById.get(providerId);
      const node = nodeById.get(providerId);
      const psd =
        conn["providerSpecificData"] && typeof conn["providerSpecificData"] === "object"
          ? (conn["providerSpecificData"] as Record<string, unknown>)
          : {};
      const prefix =
        (typeof node?.["prefix"] === "string" && node["prefix"]) ||
        (typeof psd["prefix"] === "string" && psd["prefix"]) ||
        cat?.alias ||
        providerId;

      const catalogModelNames = new Map<string, string>();
      for (const cm of cat?.models ?? []) {
        if (cm.id && cm.name) catalogModelNames.set(cm.id, cm.name);
      }
      const matchingModels = modelsRes.models.filter(
        (m) => m.owned_by === prefix || m.owned_by === cat?.alias || m.owned_by === providerId,
      );
      const mappedModels = matchingModels.map((m) =>
        buildProviderModel(m, cat?.defaultModel ?? null, catalogModelNames),
      );
      const testStatus = typeof conn["testStatus"] === "string" ? conn["testStatus"] : "unknown";
      const status = testStatus === "error" || testStatus === "unavailable" ? "warning" : "ready";
      const displayName =
        cat?.name ||
        (typeof node?.["name"] === "string" && node["name"]) ||
        (typeof conn["displayName"] === "string" && conn["displayName"]) ||
        (typeof conn["name"] === "string" && conn["name"]) ||
        providerId;
      const accentColor = validHexAccent(cat?.color);
      const lastError =
        typeof conn["lastError"] === "string" && conn["lastError"].trim().length > 0
          ? conn["lastError"].trim()
          : undefined;
      const email =
        typeof conn["email"] === "string" && conn["email"].trim().length > 0
          ? conn["email"].trim()
          : undefined;

      snapshots.push({
        instanceId: nineRouterInstanceIdForProvider(providerId),
        driver: ProviderDriverKind.make("openaiCompatible"),
        displayName,
        ...(accentColor ? { accentColor } : {}),
        showInteractionModeToggle: true,
        reportsContextWindow: true,
        supportedRuntimeModes: ["approval-required", "auto", "auto-accept-edits", "full-access"],
        supportsConversationRollback: true,
        supportsTextGeneration: true,
        enabled: true,
        installed: true,
        version: null,
        status,
        auth: {
          status: "authenticated",
          type: typeof conn["authType"] === "string" ? conn["authType"] : "apikey",
          label: email || displayName,
          ...(email ? { email } : {}),
        },
        checkedAt,
        ...(lastError ? { message: lastError } : {}),
        models: mappedModels,
        slashCommands: [],
        skills: [],
      });
    }

    return snapshots;
  },
);
