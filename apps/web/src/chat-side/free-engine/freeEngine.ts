import {
  isProviderAvailable,
  type ModelSelection,
  type ProviderDriverKind,
  type ServerProvider,
  type ServerSettings,
} from "@von/contracts";

import type { FirstRunDecision } from "../../onboarding/firstRun.logic";

/** OpenCode gateways that expose keyless `-free` models. */
export const OPENCODE_FREE_GATEWAYS: ReadonlySet<string> = new Set(["opencode", "opencode-go"]);

export const FREE_OPENCODE_DISPLAY_LABEL = "Free (OpenCode)";
export const CHANGE_MODEL_ACTION_LABEL = "Change";
export const UNREACHABLE_PROVIDER_SENTENCE = "No AI provider is reachable right now.";
export const ADD_KEY_ACTION_LABEL = "Add a key";
export const PROVIDERS_SETTINGS_PATH = "/settings/providers" as const;

const CODING_PROVIDER_PRIORITY: ReadonlyArray<string> = [
  "claudeAgent",
  "codex",
  "cursor",
  "antigravity",
  "grok",
  "pi",
  "muse",
  "kiro",
  "openaiCompatible",
  "opencode",
];

/** Returns true when `slug` is `<gateway>/<model>-free` inside an OPENCODE gateway. */
export function isOpenCodeFreeModelSlug(slug: string): boolean {
  const slashIndex = slug.indexOf("/");
  if (slashIndex <= 0) return false;
  const gateway = slug.slice(0, slashIndex).trim();
  const modelId = slug.slice(slashIndex + 1).trim();
  return OPENCODE_FREE_GATEWAYS.has(gateway) && modelId.endsWith("-free");
}

export function isOpenCodeFreeModel(
  driver: ProviderDriverKind | string | null | undefined,
  modelSlug: string | null | undefined,
): boolean {
  if (driver !== "opencode" || !modelSlug) return false;
  return isOpenCodeFreeModelSlug(modelSlug);
}

function isReachableProvider(provider: ServerProvider): boolean {
  return provider.enabled && isProviderAvailable(provider) && provider.models.length > 0;
}

export interface ResolvedFreeOpenCodeModel {
  readonly selection: ModelSelection;
  readonly modelName: string;
  readonly providerLabel: string;
}

/** Resolves the first available OpenCode `-free` model (preferring non-legacy models). */
export function findFirstOpenCodeFreeModel(
  providers: ReadonlyArray<ServerProvider>,
): ResolvedFreeOpenCodeModel | null {
  let legacyCandidate: ResolvedFreeOpenCodeModel | null = null;
  for (const provider of providers) {
    if (provider.driver !== "opencode" || !isReachableProvider(provider)) continue;
    for (const model of provider.models) {
      if (!isOpenCodeFreeModelSlug(model.slug)) continue;
      const candidate: ResolvedFreeOpenCodeModel = {
        selection: { instanceId: provider.instanceId, model: model.slug },
        modelName: model.name,
        providerLabel: provider.displayName ?? provider.driver,
      };
      if (!model.isLegacy) return candidate;
      if (legacyCandidate === null) legacyCandidate = candidate;
    }
  }
  return legacyCandidate;
}

export function hasResolvedFreeOpenCodeModel(providers: ReadonlyArray<ServerProvider>): boolean {
  return findFirstOpenCodeFreeModel(providers) !== null;
}

function findSelectionInProviders(
  selection: ModelSelection | null | undefined,
  providers: ReadonlyArray<ServerProvider>,
): { readonly provider: ServerProvider; readonly modelName: string } | null {
  if (!selection) return null;
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  if (!provider || !isReachableProvider(provider)) return null;
  const model = provider.models.find((candidate) => candidate.slug === selection.model);
  if (!model) return null;
  return { provider, modelName: model.name };
}

/** Finds the user's configured available provider (explicit default or first non-free model). */
export function findConfiguredProviderModel(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "defaultModelSelection">,
): {
  readonly selection: ModelSelection;
  readonly providerLabel: string;
  readonly modelName: string;
} | null {
  const explicit = findSelectionInProviders(settings.defaultModelSelection, providers);
  if (explicit !== null) {
    return {
      selection: settings.defaultModelSelection!,
      providerLabel: explicit.provider.displayName ?? explicit.provider.driver,
      modelName: explicit.modelName,
    };
  }
  for (const provider of providers) {
    if (!isReachableProvider(provider)) continue;
    const preferred =
      provider.models.find(
        (model) =>
          !model.isLegacy &&
          !(provider.driver === "opencode" && isOpenCodeFreeModelSlug(model.slug)),
      ) ??
      provider.models.find(
        (model) => !(provider.driver === "opencode" && isOpenCodeFreeModelSlug(model.slug)),
      );
    if (preferred) {
      return {
        selection: { instanceId: provider.instanceId, model: preferred.slug },
        providerLabel: provider.displayName ?? provider.driver,
        modelName: preferred.name,
      };
    }
  }
  return null;
}

/** Resolves a coding model for Code mode without sharing Chat's default. */
export function findCodingDefaultModel(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "defaultModelSelection">,
): ModelSelection | null {
  const explicit = findSelectionInProviders(settings.defaultModelSelection, providers);
  if (explicit !== null) {
    return settings.defaultModelSelection;
  }
  const reachable = providers.filter(isReachableProvider);
  const rank = (driver: string) => {
    const index = CODING_PROVIDER_PRIORITY.indexOf(driver);
    return index === -1 ? CODING_PROVIDER_PRIORITY.length : index;
  };
  const sorted = reachable.toSorted((left, right) => rank(left.driver) - rank(right.driver));
  for (const provider of sorted) {
    const preferred =
      provider.models.find(
        (model) =>
          !model.isLegacy &&
          !(provider.driver === "opencode" && isOpenCodeFreeModelSlug(model.slug)),
      ) ??
      provider.models.find((model) => !model.isLegacy) ??
      provider.models[0];
    if (preferred) {
      return { instanceId: provider.instanceId, model: preferred.slug };
    }
  }
  return null;
}

export type PromptEngineChainResolution =
  | {
      readonly tier: "free_opencode";
      readonly selection: ModelSelection;
      readonly displayLabel: string;
      readonly providerLabel: string;
      readonly modelLabel: string;
    }
  | {
      readonly tier: "configured_provider";
      readonly selection: ModelSelection;
      readonly displayLabel: string;
      readonly providerLabel: string;
      readonly modelLabel: string;
    }
  | {
      readonly tier: "byok";
      readonly selection: null;
      readonly displayLabel: null;
      readonly providerLabel: null;
      readonly modelLabel: null;
    };

/**
 * Ordered prompt-time chain:
 * 1. OpenCode free model (`-free` in an OPENCODE gateway)
 * 2. User's configured provider, if any
 * 3. Bring your own key (unreachable)
 */
export function resolvePromptEngineChain(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "defaultModelSelection">;
}): PromptEngineChainResolution {
  const freeModel = findFirstOpenCodeFreeModel(input.providers);
  if (freeModel !== null) {
    return {
      tier: "free_opencode",
      selection: freeModel.selection,
      displayLabel: FREE_OPENCODE_DISPLAY_LABEL,
      providerLabel: freeModel.providerLabel,
      modelLabel: freeModel.modelName,
    };
  }
  const configured = findConfiguredProviderModel(input.providers, input.settings);
  if (configured !== null) {
    return {
      tier: "configured_provider",
      selection: configured.selection,
      displayLabel: `${configured.providerLabel} / ${configured.modelName}`,
      providerLabel: configured.providerLabel,
      modelLabel: configured.modelName,
    };
  }
  return {
    tier: "byok",
    selection: null,
    displayLabel: null,
    providerLabel: null,
    modelLabel: null,
  };
}

export interface PerModeDefaultModelPatch {
  readonly chatDefaultModelSelection?: ModelSelection;
  readonly codeDefaultModelSelection?: ModelSelection;
}

/**
 * Computes a minimal settings patch to populate missing per-mode defaults independently.
 * Chat receives the first free OpenCode model; Code receives a coding model. Existing values
 * are preserved and the two modes never share a write.
 */
export function computePerModeDefaultModelPatch(
  settings: Pick<
    ServerSettings,
    "chatDefaultModelSelection" | "codeDefaultModelSelection" | "defaultModelSelection"
  >,
  providers: ReadonlyArray<ServerProvider>,
): PerModeDefaultModelPatch | null {
  const chatDefault =
    settings.chatDefaultModelSelection === null
      ? (findFirstOpenCodeFreeModel(providers)?.selection ?? undefined)
      : undefined;
  const codeDefault =
    settings.codeDefaultModelSelection === null
      ? (findCodingDefaultModel(providers, settings) ?? undefined)
      : undefined;

  if (chatDefault === undefined && codeDefault === undefined) {
    return null;
  }

  return {
    ...(chatDefault !== undefined ? { chatDefaultModelSelection: chatDefault } : {}),
    ...(codeDefault !== undefined ? { codeDefaultModelSelection: codeDefault } : {}),
  };
}

export interface ComposerOneLineModelDisplay {
  readonly label: string | null;
  readonly isFreeOpenCode: boolean;
  readonly actionLabel: string;
}

/** Formats the one-line composer picker label: "Free (OpenCode)" or "<Provider> / <Model>". */
export function formatComposerOneLineModel(input: {
  readonly driver: ProviderDriverKind | string | null | undefined;
  readonly providerLabel: string | null | undefined;
  readonly modelSlug: string | null | undefined;
  readonly modelLabel: string | null | undefined;
  readonly reachable: boolean;
}): ComposerOneLineModelDisplay {
  if (!input.reachable) {
    return {
      label: null,
      isFreeOpenCode: false,
      actionLabel: ADD_KEY_ACTION_LABEL,
    };
  }
  if (isOpenCodeFreeModel(input.driver, input.modelSlug)) {
    return {
      label: FREE_OPENCODE_DISPLAY_LABEL,
      isFreeOpenCode: true,
      actionLabel: CHANGE_MODEL_ACTION_LABEL,
    };
  }
  const provider = input.providerLabel?.trim() ?? "";
  const model = input.modelLabel?.trim() || input.modelSlug?.trim() || "";
  const label =
    provider.length > 0 && model.length > 0
      ? `${provider} / ${model}`
      : model.length > 0
        ? model
        : provider.length > 0
          ? provider
          : null;
  return {
    label,
    isFreeOpenCode: false,
    actionLabel: CHANGE_MODEL_ACTION_LABEL,
  };
}

/**
 * When a free OpenCode model resolves on a fresh profile, the first-run gate settles on "app"
 * so the user lands directly in Chat with a ready composer instead of being forced into /welcome.
 */
export function resolveFirstRunDecisionWithFreeEngine(input: {
  readonly decision: FirstRunDecision;
  readonly persistCompletion: boolean;
  readonly freeModelResolved: boolean;
}): {
  readonly decision: FirstRunDecision;
  readonly persistCompletion: boolean;
} {
  if (input.decision === "wizard" && input.freeModelResolved) {
    return { decision: "app", persistCompletion: true };
  }
  return { decision: input.decision, persistCompletion: input.persistCompletion };
}
