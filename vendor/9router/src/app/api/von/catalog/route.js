import { NextResponse } from "next/server";
import REGISTRY from "open-sse/providers/registry/index.js";
import { RISK_NOTICE } from "@/shared/constants/providersDisplay.js";
import { getDefaultModel } from "open-sse/config/providerModels.js";
import { getWebLoginConfig } from "open-sse/services/webLoginConfig.js";

export const dynamic = "force-dynamic";

const CUSTOM_NODE_TYPES = [
  {
    type: "openai-compatible",
    label: "OpenAI-Compatible Endpoint",
    prefix: "openai-compatible-",
    defaultBaseUrl: "https://api.openai.com/v1",
    apiTypes: ["chat", "responses"],
    fields: ["name", "prefix", "apiType", "baseUrl", "apiKey"],
  },
  {
    type: "anthropic-compatible",
    label: "Anthropic-Compatible Endpoint",
    prefix: "anthropic-compatible-",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    apiTypes: ["messages"],
    fields: ["name", "prefix", "baseUrl", "apiKey"],
  },
  {
    type: "custom-embedding",
    label: "Custom Embedding Endpoint",
    prefix: "custom-embedding-",
    defaultBaseUrl: "https://api.openai.com/v1",
    apiTypes: ["embeddings"],
    fields: ["name", "prefix", "baseUrl", "apiKey"],
  },
];

function deriveAuthModes(entry) {
  if (Array.isArray(entry.authModes) && entry.authModes.length > 0) {
    return [...entry.authModes];
  }
  if (entry.noAuth || entry.authType === "none") return ["none"];
  if (entry.category === "webCookie" || entry.authType === "cookie") return ["cookie"];
  if (entry.category === "oauth" || entry.hasOAuth || entry.authType === "oauth") return ["oauth"];
  return ["apikey"];
}

function serializeProvider(entry) {
  const display = { ...(entry.display || {}) };
  const riskNotice =
    display.deprecationNotice === "RISK_NOTICE"
      ? RISK_NOTICE
      : typeof display.deprecationNotice === "string"
        ? display.deprecationNotice
        : null;
  const authModes = deriveAuthModes(entry);
  const serviceKinds =
    Array.isArray(entry.serviceKinds) && entry.serviceKinds.length > 0
      ? entry.serviceKinds
      : ["llm"];

  let defaultModel = null;
  try {
    defaultModel = getDefaultModel(entry.id) || null;
  } catch {
    defaultModel = null;
  }

  return {
    id: entry.id,
    alias: entry.uiAlias || entry.alias || entry.id,
    name: display.name || entry.id,
    icon: display.icon || null,
    color: display.color || null,
    textIcon: display.textIcon || null,
    description: display.description || null,
    website: display.website || null,
    category: entry.category || "apikey",
    priority: entry.priority ?? entry.mediaPriority ?? 999,
    hidden: entry.hidden === true,
    hasFree: entry.hasFree === true,
    noAuth: entry.noAuth === true || entry.authType === "none",
    passthroughModels: entry.passthroughModels === true,
    authModes,
    authType: entry.authType || authModes[0] || "apikey",
    authHint: entry.authHint || null,
    hasOAuth: entry.hasOAuth === true || authModes.includes("oauth"),
    apiKeyOptionalWith: entry.apiKeyOptionalWith || null,
    credentialForm: entry.credentialForm || null,
    hasProviderSpecificData: entry.hasProviderSpecificData === true,
    riskNotice,
    regions: Array.isArray(entry.regions) ? entry.regions : null,
    defaultRegion: entry.defaultRegion || null,
    serviceKinds,
    supportsWebSearch: Boolean(entry.searchConfig || serviceKinds.includes("webSearch")),
    supportsWebFetch: Boolean(entry.fetchConfig || serviceKinds.includes("webFetch")),
    supportsImage: Boolean(entry.imageConfig || serviceKinds.includes("image")),
    supportsVideo: Boolean(entry.videoConfig || serviceKinds.includes("video")),
    supportsAudio: Boolean(entry.ttsConfig || entry.sttConfig || serviceKinds.includes("tts") || serviceKinds.includes("stt")),
    defaultBaseUrl: entry.transport?.baseUrl || null,
    defaultModel,
    models: Array.isArray(entry.models)
      ? entry.models.map((m) => ({
          id: m.id,
          name: m.name || m.id,
          kind: m.kind || m.type || "llm",
        }))
      : [],
    hasModelsFetcher: Boolean(entry.modelsFetcher),
    supportsWebLogin: Boolean(getWebLoginConfig(entry.id)),
  };
}

/**
 * GET /api/von/catalog - Authenticated full provider registry metadata for Von.
 */
export async function GET() {
  const providers = REGISTRY.map(serializeProvider).sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.name.localeCompare(b.name);
  });

  return NextResponse.json({
    providers,
    customNodeTypes: CUSTOM_NODE_TYPES,
    counts: {
      total: providers.length,
      visible: providers.filter((p) => !p.hidden).length,
      llm: providers.filter((p) => p.serviceKinds.includes("llm")).length,
    },
  });
}
