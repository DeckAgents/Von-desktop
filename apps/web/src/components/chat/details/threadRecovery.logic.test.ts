import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  findFallbackModelOption,
  isProviderLimitOrAuthFailure,
  resolveModelDisplayName,
} from "./threadRecovery.logic";

function makeProvider(
  overrides: Partial<Omit<ServerProvider, "instanceId" | "driver" | "models">> & {
    instanceId: string;
    driver?: string;
    models?: ReadonlyArray<{ slug: string; name: string }>;
  },
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(overrides.instanceId),
    driver: (overrides.driver ?? "codex") as ProviderDriverKind,
    displayName: overrides.displayName ?? overrides.instanceId,
    enabled: overrides.enabled ?? true,
    status: overrides.status ?? "ready",
    models: (overrides.models ?? [{ slug: "model-a", name: "Model A" }]).map((m) => ({
      ...m,
      isCustom: false,
      capabilities: null,
    })),
  } as unknown as ServerProvider;
}

describe("threadRecovery.logic", () => {
  it("detects rate-limit, quota, and auth failures", () => {
    expect(
      isProviderLimitOrAuthFailure({ error: "Rate limit exceeded", errorClass: "usage_limit" }),
    ).toBe(true);
    expect(
      isProviderLimitOrAuthFailure({
        error: "HTTP 401 Unauthorized",
        errorClass: "provider_error",
      }),
    ).toBe(true);
    expect(
      isProviderLimitOrAuthFailure({ error: "Connection dropped", errorClass: "transport_error" }),
    ).toBe(false);
  });

  it("finds an alternative ready provider model and returns null when none exists", () => {
    const p1 = makeProvider({
      instanceId: "openai-1",
      driver: "codex",
      displayName: "OpenAI",
      models: [{ slug: "gpt-5", name: "GPT-5" }],
    });
    const p2 = makeProvider({
      instanceId: "claude-1",
      driver: "claudeAgent",
      displayName: "Claude",
      models: [{ slug: "claude-sonnet", name: "Claude Sonnet" }],
    });
    const current = { instanceId: p1.instanceId, model: "gpt-5" } as ModelSelection;

    expect(findFallbackModelOption({ providers: [p1, p2], currentSelection: current })).toEqual({
      instanceId: p2.instanceId,
      model: "claude-sonnet",
      modelName: "Claude Sonnet",
      providerName: "Claude",
    });

    expect(findFallbackModelOption({ providers: [p1], currentSelection: current })).toBeNull();
    expect(resolveModelDisplayName({ providers: [p1, p2], selection: current })).toBe("GPT-5");
  });
});
