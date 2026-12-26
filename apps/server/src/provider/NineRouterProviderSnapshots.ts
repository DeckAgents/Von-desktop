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

const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const PREFERRED_DEFAULT_EFFORTS = ["medium", "high", "low", "xhigh", "minimal", "max", "none"];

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
  llama: "Llama",
  gemma: "Gemma",
  glm: "GLM",
  kimi: "Kimi",
  phi: "Phi",
  nova: "Nova",
  codex: "Codex",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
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

const TIERED_EFFORT_SUFFIX_RE = /^(.+?)-tiered-(none|minimal|low|medium|high|xhigh|max)$/i;
const TRAILING_EFFORT_SUFFIX_RE = /^(.+?)-(none|minimal|low|medium|high|xhigh|max)$/i;
const TRAILING_EFFORT_PAREN_RE = /\s*\((?:none|minimal|low|medium|high|xhigh|max)\)\s*$/i;
const TRAILING_DATE_SUFFIX_RE = /-(?:20\d{2}-\d{2}-\d{2}|20\d{6}|20\d{4})$/;
const VERSION_TOKEN_RE = /^v?\d+(?:\.\d+)*[a-z]?$/i;

// Maps `${instanceId}::${canonicalOrAliasSlug}` -> `{ effortLevel: actualUpstreamSlug }`
// so picking "Helium" + effort "High" routes to `ag/gemini-helium-high`.
const effortSlugRoutes = new Map<string, Readonly<Record<string, string>>>();
const hydratedEffortInstances = new Set<string>();

export interface NineRouterEffortRoute {
  readonly model: string;
  readonly usedSlugVariant: boolean;
  readonly cacheHit: boolean;
}

export function resolveNineRouterEffortRoute(
  instanceId: string | ProviderInstanceId,
  modelSlug: string,
  effort: string | undefined,
): NineRouterEffortRoute {
  if (!effort) {
    return { model: modelSlug, usedSlugVariant: false, cacheHit: true };
  }
  const key = `${String(instanceId)}::${modelSlug}`;
  const routes = effortSlugRoutes.get(key);
  if (routes) {
    const routed = routes[effort.toLowerCase()];
    return routed
      ? { model: routed, usedSlugVariant: true, cacheHit: true }
      : { model: modelSlug, usedSlugVariant: false, cacheHit: true };
  }
  return {
    model: modelSlug,
    usedSlugVariant: false,
    cacheHit: hydratedEffortInstances.has(String(instanceId)),
  };
}

export function resolveNineRouterEffortModel(
  instanceId: string | ProviderInstanceId,
  modelSlug: string,
  effort: string | undefined,
): string {
  return resolveNineRouterEffortRoute(instanceId, modelSlug, effort).model;
}

export function hydrateNineRouterEffortRoutes(
  instanceId: ProviderInstanceId,
  models: ReadonlyArray<{ readonly id: string; readonly owned_by?: string }>,
): void {
  const keyPrefix = `${String(instanceId)}::`;
  for (const existingKey of effortSlugRoutes.keys()) {
    if (existingKey.startsWith(keyPrefix)) effortSlugRoutes.delete(existingKey);
  }
  const groups = new Map<
    string,
    Array<{ readonly id: string; readonly effort: string | undefined; readonly isTiered: boolean }>
  >();
  for (const raw of models) {
    const slash = raw.id.indexOf("/");
    const displayPart = slash >= 0 ? raw.id.slice(slash + 1) : raw.id;
    const { familyKey, effort, isTiered } = parseModelVariant(displayPart);
    const normKey = familyKey.toLowerCase();
    let list = groups.get(normKey);
    if (!list) {
      list = [];
      groups.set(normKey, list);
    }
    list.push({ id: raw.id, effort, isTiered });
  }
  for (const members of groups.values()) {
    if (!members.some((m) => m.effort !== undefined)) continue;
    const effortToSlug: Record<string, string> = {};
    const effortIsTiered: Record<string, boolean> = {};
    for (const member of members) {
      if (!member.effort) continue;
      if (
        effortToSlug[member.effort] === undefined ||
        (effortIsTiered[member.effort] === true && !member.isTiered)
      ) {
        effortToSlug[member.effort] = member.id;
        effortIsTiered[member.effort] = member.isTiered;
      }
    }
    for (const member of members) {
      effortSlugRoutes.set(`${keyPrefix}${member.id}`, effortToSlug);
    }
  }
  hydratedEffortInstances.add(String(instanceId));
}

function formatEffortLabel(level: string): string {
  return EFFORT_LABELS[level.toLowerCase()] ?? level.charAt(0).toUpperCase() + level.slice(1);
}

function parseModelVariant(displayPart: string): {
  readonly familyKey: string;
  readonly effort: string | undefined;
  readonly isTiered: boolean;
} {
  const tieredMatch = TIERED_EFFORT_SUFFIX_RE.exec(displayPart);
  if (tieredMatch && tieredMatch[1] && tieredMatch[2]) {
    return {
      familyKey: tieredMatch[1],
      effort: tieredMatch[2].toLowerCase(),
      isTiered: true,
    };
  }
  const effortMatch = TRAILING_EFFORT_SUFFIX_RE.exec(displayPart);
  if (effortMatch && effortMatch[1] && effortMatch[2]) {
    return {
      familyKey: effortMatch[1],
      effort: effortMatch[2].toLowerCase(),
      isTiered: false,
    };
  }
  return { familyKey: displayPart, effort: undefined, isTiered: false };
}

function humanizeToken(token: string): string {
  const lower = token.toLowerCase();
  if (WORD_CASING[lower]) return WORD_CASING[lower];
  if (/^\d+[bmk]$/i.test(token)) return token.toUpperCase();
  if (VERSION_TOKEN_RE.test(token)) return token;
  return token.charAt(0).toUpperCase() + token.slice(1);
}

function humanizeModelFamily(familyKey: string): string {
  // For multi-segment slugs like "openrouter/anthropic/claude-sonnet-4.5:free",
  // strip inner vendor prefixes and normalize ":free" / ":extended" tags.
  let cleaned = familyKey.replace(/-tiered$/i, "");
  const innerSlash = cleaned.lastIndexOf("/");
  if (innerSlash >= 0) cleaned = cleaned.slice(innerSlash + 1);
  let tagSuffix = "";
  const colonIdx = cleaned.indexOf(":");
  if (colonIdx > 0) {
    const tag = cleaned.slice(colonIdx + 1).trim();
    cleaned = cleaned.slice(0, colonIdx);
    if (tag) tagSuffix = ` ${humanizeToken(tag)}`;
  }
  cleaned = cleaned.replace(TRAILING_DATE_SUFFIX_RE, "");
  // Merge Anthropic-style hyphenated versions like "claude-sonnet-4-5" -> "claude-sonnet-4.5".
  cleaned = cleaned.replace(/^(claude-(?:opus|sonnet|haiku)-)(\d+)-(\d+)$/i, "$1$2.$3");
  cleaned = cleaned.replace(/^(claude-)(\d+)-(\d+)(-(?:opus|sonnet|haiku))$/i, "$1$2.$3$4");
  const rawTokens = cleaned.split(/[-_]+/).filter((t) => t.length > 0);
  const words = rawTokens.map(humanizeToken);
  const joined = `${words
    .join(" ")
    .replace(/\bGPT (\d+(?:\.\d+)*)\b/g, "GPT-$1")
    .trim()}${tagSuffix}`.trim();
  return joined || familyKey;
}

function formatModelShortName(fullName: string): string {
  let short = fullName.replace(TRAILING_EFFORT_PAREN_RE, "").trim();
  // Strip leading family prefix (and Gemini generation digits before codenames like Helium/Hydrogen).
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

interface RawRouterModel {
  readonly id: string;
  readonly owned_by: string;
  readonly thinking_levels?: ReadonlyArray<string>;
}

function sortEffortLevels(levels: Iterable<string>): ReadonlyArray<string> {
  const unique = [...new Set([...levels].map((l) => l.toLowerCase()))];
  return unique.sort((a, b) => {
    const ia = EFFORT_ORDER.indexOf(a as (typeof EFFORT_ORDER)[number]);
    const ib = EFFORT_ORDER.indexOf(b as (typeof EFFORT_ORDER)[number]);
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  });
}

function buildGroupedProviderModels(
  instanceId: ProviderInstanceId,
  models: ReadonlyArray<RawRouterModel>,
  defaultModel: string | null,
): ReadonlyArray<ServerProviderModel> {
  // Clear prior routes for this instance so refreshes stay exact.
  const keyPrefix = `${String(instanceId)}::`;
  for (const existingKey of effortSlugRoutes.keys()) {
    if (existingKey.startsWith(keyPrefix)) effortSlugRoutes.delete(existingKey);
  }
  hydratedEffortInstances.add(String(instanceId));

  // Deduplicate exact duplicate raw model ids before grouping.
  const seenIds = new Set<string>();
  const uniqueModels: RawRouterModel[] = [];
  for (const raw of models) {
    if (seenIds.has(raw.id)) continue;
    seenIds.add(raw.id);
    uniqueModels.push(raw);
  }

  interface FamilyGroup {
    readonly familyKey: string;
    readonly members: Array<{
      readonly raw: RawRouterModel;
      readonly displayPart: string;
      readonly effort: string | undefined;
      readonly isTiered: boolean;
    }>;
  }

  const groups = new Map<string, FamilyGroup>();
  for (const raw of uniqueModels) {
    const slash = raw.id.indexOf("/");
    const displayPart = slash >= 0 ? raw.id.slice(slash + 1) : raw.id;
    const { familyKey, effort, isTiered } = parseModelVariant(displayPart);
    const normKey = familyKey.toLowerCase();
    let group = groups.get(normKey);
    if (!group) {
      group = { familyKey, members: [] };
      groups.set(normKey, group);
    }
    group.members.push({ raw, displayPart, effort, isTiered });
  }

  const results: ServerProviderModel[] = [];
  for (const group of groups.values()) {
    const hasEffortVariants = group.members.some((m) => m.effort !== undefined);
    const displayName = formatModelShortName(humanizeModelFamily(group.familyKey));

    if (!hasEffortVariants) {
      for (const member of group.members) {
        const thinkingLevels = member.raw.thinking_levels;
        const capabilities = createModelCapabilities({
          optionDescriptors:
            Array.isArray(thinkingLevels) && thinkingLevels.length > 0
              ? [
                  {
                    id: "effort",
                    label: "Reasoning",
                    type: "select",
                    role: "reasoning",
                    options: thinkingLevels.map((lvl) => ({
                      id: lvl,
                      label: formatEffortLabel(lvl),
                    })),
                  },
                ]
              : [],
        });
        results.push({
          slug: member.raw.id,
          name: displayName || member.displayPart || member.raw.id,
          shortName: displayName || member.displayPart || member.raw.id,
          isCustom: false,
          ...(defaultModel &&
          (member.displayPart === defaultModel || member.raw.id === defaultModel)
            ? { isDefault: true }
            : {}),
          capabilities,
        });
      }
      continue;
    }

    // Consolidate all effort variants (preferring non-tiered over tiered duplicates) into ONE model entry.
    const effortToSlug: Record<string, string> = {};
    const effortIsTiered: Record<string, boolean> = {};
    for (const member of group.members) {
      if (!member.effort) continue;
      if (
        effortToSlug[member.effort] === undefined ||
        (effortIsTiered[member.effort] === true && !member.isTiered)
      ) {
        effortToSlug[member.effort] = member.raw.id;
        effortIsTiered[member.effort] = member.isTiered;
      }
    }
    const availableEfforts = sortEffortLevels(Object.keys(effortToSlug));
    const defaultEffort =
      PREFERRED_DEFAULT_EFFORTS.find((lvl) => effortToSlug[lvl] !== undefined) ??
      availableEfforts[0];
    const canonicalSlug =
      (defaultEffort ? effortToSlug[defaultEffort] : undefined) ?? group.members[0]!.raw.id;
    const aliases = group.members
      .map((m) => m.raw.id)
      .filter((id, idx, arr) => id !== canonicalSlug && arr.indexOf(id) === idx);
    const matchesDefault =
      defaultModel !== null &&
      group.members.some((m) => m.displayPart === defaultModel || m.raw.id === defaultModel);

    effortSlugRoutes.set(`${keyPrefix}${canonicalSlug}`, effortToSlug);
    for (const alias of aliases) {
      effortSlugRoutes.set(`${keyPrefix}${alias}`, effortToSlug);
    }

    const capabilities = createModelCapabilities({
      optionDescriptors:
        availableEfforts.length > 0
          ? [
              {
                id: "effort",
                label: "Reasoning",
                type: "select",
                role: "reasoning",
                ...(defaultEffort ? { currentValue: defaultEffort } : {}),
                options: availableEfforts.map((lvl) => ({
                  id: lvl,
                  label: formatEffortLabel(lvl),
                  ...(defaultEffort === lvl ? { isDefault: true } : {}),
                })),
              },
            ]
          : [],
    });

    results.push({
      slug: canonicalSlug,
      name: displayName || group.familyKey,
      shortName: displayName || group.familyKey,
      ...(aliases.length > 0 ? { aliases } : {}),
      isCustom: false,
      ...(matchesDefault ? { isDefault: true } : {}),
      capabilities,
    });
  }

  return results;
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

      const instanceId = nineRouterInstanceIdForProvider(providerId);
      const matchingModels = modelsRes.models.filter(
        (m) => m.owned_by === prefix || m.owned_by === cat?.alias || m.owned_by === providerId,
      );
      const mappedModels = buildGroupedProviderModels(
        instanceId,
        matchingModels,
        cat?.defaultModel ?? null,
      );
      const testStatus = typeof conn["testStatus"] === "string" ? conn["testStatus"] : "unknown";
      const status = testStatus === "error" || testStatus === "unavailable" ? "warning" : "ready";
      const displayName =
        cat?.name ||
        (typeof node?.["name"] === "string" && node["name"]) ||
        (typeof conn["displayName"] === "string" && conn["displayName"]) ||
        (typeof conn["name"] === "string" && conn["name"]) ||
        providerId;
      const lastError =
        typeof conn["lastError"] === "string" && conn["lastError"].trim().length > 0
          ? conn["lastError"].trim()
          : undefined;
      const email =
        typeof conn["email"] === "string" && conn["email"].trim().length > 0
          ? conn["email"].trim()
          : undefined;

      snapshots.push({
        instanceId,
        driver: ProviderDriverKind.make("openaiCompatible"),
        displayName,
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
