// @effect-diagnostics nodeBuiltinImport:off
// Projects connected 9Router providers and their live LLM models onto Von's
// ServerProvider contract so the existing model picker, chat view, mentions, and
// tooltips work seamlessly when `nativeAiLoopEnabled === true`.

import {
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

export const NINE_ROUTER_INSTANCE_PREFIX = "nr-";

export function isNineRouterInstanceId(instanceId: string | ProviderInstanceId): boolean {
  return String(instanceId).startsWith(NINE_ROUTER_INSTANCE_PREFIX);
}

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

function buildProviderModel(
  raw: {
    readonly id: string;
    readonly owned_by: string;
    readonly thinking_levels?: ReadonlyArray<string>;
  },
  defaultModel: string | null,
): ServerProviderModel {
  const slug = raw.id;
  const slash = slug.indexOf("/");
  const displayPart = slash >= 0 ? slug.slice(slash + 1) : slug;
  const shortName = displayPart.length > 48 ? `${displayPart.slice(0, 45)}...` : displayPart;
  const thinkingLevels = raw.thinking_levels;
  const capabilities = createModelCapabilities({
    optionDescriptors:
      Array.isArray(thinkingLevels) && thinkingLevels.length > 0
        ? [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: thinkingLevels.map((lvl) => ({ id: lvl, label: lvl })),
            },
          ]
        : [],
  });

  return {
    slug,
    name: displayPart || slug,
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

      const matchingModels = modelsRes.models.filter(
        (m) => m.owned_by === prefix || m.owned_by === cat?.alias || m.owned_by === providerId,
      );
      const mappedModels = matchingModels.map((m) =>
        buildProviderModel(m, cat?.defaultModel ?? null),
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
