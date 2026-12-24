import type {
  ModelSelection,
  OrchestrationV2ProviderFailureClass,
  ProviderInstanceId,
  ServerProvider,
} from "@deckcode/contracts";

export interface FallbackModelOption {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly modelName: string;
  readonly providerName: string;
}

const LIMIT_OR_AUTH_MESSAGE_RE =
  /usage[_ ]limit|rate[_ ]limit|quota|too many requests|\b429\b|\b401\b|\b403\b|unauthorized|invalid[_ ]api[_ ]key|authentication|sign[- ]in required/i;

const LIMIT_OR_AUTH_CODE_RE =
  /usage_limit|rate_limit|quota|insufficient_quota|unauthorized|invalid_api_key|auth|429|401|403/i;

export function isProviderLimitOrAuthFailure(input: {
  readonly error: string | null;
  readonly errorClass?: OrchestrationV2ProviderFailureClass | null | undefined;
  readonly errorCode?: string | null | undefined;
}): boolean {
  if (!input.error) return false;
  if (input.errorClass === "usage_limit" || input.errorClass === "permission_error") {
    return true;
  }
  if (input.errorCode && LIMIT_OR_AUTH_CODE_RE.test(input.errorCode)) {
    return true;
  }
  return LIMIT_OR_AUTH_MESSAGE_RE.test(input.error);
}

export function findFallbackModelOption(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly currentSelection: ModelSelection | null;
}): FallbackModelOption | null {
  const currentInstanceId = input.currentSelection?.instanceId ?? null;
  for (const provider of input.providers) {
    if (!provider.enabled || provider.status !== "ready") continue;
    if (currentInstanceId !== null && provider.instanceId === currentInstanceId) continue;
    const candidateModel = provider.models[0];
    if (!candidateModel) continue;
    return {
      instanceId: provider.instanceId,
      model: candidateModel.slug,
      modelName: candidateModel.name,
      providerName: provider.displayName ?? provider.driver,
    };
  }
  return null;
}

export function resolveModelDisplayName(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selection: ModelSelection | null;
}): string | null {
  const selection = input.selection;
  if (!selection) return null;
  const provider = input.providers.find((p) => p.instanceId === selection.instanceId);
  const model = provider?.models.find((m) => m.slug === selection.model);
  return model?.name ?? selection.model;
}
