import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@von/contracts";
import { createModelCapabilities } from "@von/shared/model";
import { describe, expect, it } from "vite-plus/test";

import {
  ADD_KEY_ACTION_LABEL,
  CHANGE_MODEL_ACTION_LABEL,
  FREE_OPENCODE_DISPLAY_LABEL,
  PROVIDERS_SETTINGS_PATH,
  UNREACHABLE_PROVIDER_SENTENCE,
  computePerModeDefaultModelPatch,
  findFirstOpenCodeFreeModel,
  formatComposerOneLineModel,
  hasResolvedFreeOpenCodeModel,
  isOpenCodeFreeModel,
  isOpenCodeFreeModelSlug,
  resolveFirstRunDecisionWithFreeEngine,
  resolvePromptEngineChain,
} from "./freeEngine";

function makeProvider(input: {
  readonly instanceId: string;
  readonly driver: string;
  readonly displayName?: string;
  readonly enabled?: boolean;
  readonly installed?: boolean;
  readonly status?: ServerProvider["status"];
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly isLegacy?: boolean;
  }>;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.displayName ?? input.instanceId,
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: "2.2.0",
    status: input.status ?? "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: input.models.map((model) => ({
      slug: model.slug,
      name: model.name,
      isCustom: false,
      ...(model.isLegacy ? { isLegacy: true } : {}),
      capabilities: createModelCapabilities({ optionDescriptors: [] }),
    })),
    slashCommands: [],
    skills: [],
  };
}

describe("free engine model matching", () => {
  it("recognizes -free models only in OPENCODE gateways", () => {
    expect(isOpenCodeFreeModelSlug("opencode/big-pickle-free")).toBe(true);
    expect(isOpenCodeFreeModelSlug("opencode-go/swift-free")).toBe(true);
    expect(isOpenCodeFreeModelSlug("opencode/paid-model")).toBe(false);
    expect(isOpenCodeFreeModelSlug("anthropic/claude-free")).toBe(false);
    expect(isOpenCodeFreeModelSlug("bare-free")).toBe(false);

    expect(isOpenCodeFreeModel("opencode", "opencode/big-pickle-free")).toBe(true);
    expect(isOpenCodeFreeModel("codex", "opencode/big-pickle-free")).toBe(false);
  });

  it("prefers non-legacy free OpenCode models over legacy ones", () => {
    const provider = makeProvider({
      instanceId: "opencode",
      driver: "opencode",
      displayName: "OpenCode",
      models: [
        { slug: "opencode/old-free", name: "Old Free", isLegacy: true },
        { slug: "opencode/current-free", name: "Current Free" },
      ],
    });
    expect(findFirstOpenCodeFreeModel([provider])?.selection.model).toBe("opencode/current-free");
    expect(hasResolvedFreeOpenCodeModel([provider])).toBe(true);
  });
});

describe("prompt-time provider chain", () => {
  const openCodeFree = makeProvider({
    instanceId: "opencode",
    driver: "opencode",
    displayName: "OpenCode",
    models: [{ slug: "opencode/big-pickle-free", name: "Big Pickle Free" }],
  });
  const claude = makeProvider({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    displayName: "Claude",
    models: [{ slug: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" }],
  });
  const offlineOpenCode = makeProvider({
    instanceId: "opencode",
    driver: "opencode",
    displayName: "OpenCode",
    status: "error",
    installed: false,
    models: [],
  });

  it("follows strict order: 1. OpenCode free -> 2. configured provider -> 3. BYOK", () => {
    const first = resolvePromptEngineChain({
      providers: [claude, openCodeFree],
      settings: { defaultModelSelection: null },
    });
    expect(first.tier).toBe("free_opencode");
    expect(first.displayLabel).toBe(FREE_OPENCODE_DISPLAY_LABEL);
    expect(first.selection?.model).toBe("opencode/big-pickle-free");

    const second = resolvePromptEngineChain({
      providers: [offlineOpenCode, claude],
      settings: { defaultModelSelection: null },
    });
    expect(second.tier).toBe("configured_provider");
    expect(second.displayLabel).toBe("Claude / Claude Sonnet 4.5");
    expect(second.selection?.model).toBe("claude-sonnet-4-5");

    const third = resolvePromptEngineChain({
      providers: [offlineOpenCode],
      settings: { defaultModelSelection: null },
    });
    expect(third).toEqual({
      tier: "byok",
      selection: null,
      displayLabel: null,
      providerLabel: null,
      modelLabel: null,
    });
  });
});

describe("per-mode default separation", () => {
  const openCode = makeProvider({
    instanceId: "opencode",
    driver: "opencode",
    displayName: "OpenCode",
    models: [
      { slug: "opencode/big-pickle-free", name: "Big Pickle Free" },
      { slug: "opencode/pro-coder", name: "Pro Coder" },
    ],
  });
  const codex = makeProvider({
    instanceId: "codex",
    driver: "codex",
    displayName: "Codex",
    models: [{ slug: "gpt-5-codex", name: "GPT-5 Codex" }],
  });

  it("assigns free OpenCode to Chat and coding model to Code independently", () => {
    const patch = computePerModeDefaultModelPatch(
      {
        chatDefaultModelSelection: null,
        codeDefaultModelSelection: null,
        defaultModelSelection: null,
      },
      [openCode, codex],
    );
    expect(patch).toEqual({
      chatDefaultModelSelection: {
        instanceId: ProviderInstanceId.make("opencode"),
        model: "opencode/big-pickle-free",
      },
      codeDefaultModelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5-codex",
      },
    });
  });

  it("preserves an existing default for one mode while resolving only the missing mode", () => {
    const existingCode = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5-codex",
    };
    const patch = computePerModeDefaultModelPatch(
      {
        chatDefaultModelSelection: null,
        codeDefaultModelSelection: existingCode,
        defaultModelSelection: null,
      },
      [openCode, codex],
    );
    expect(patch).toEqual({
      chatDefaultModelSelection: {
        instanceId: ProviderInstanceId.make("opencode"),
        model: "opencode/big-pickle-free",
      },
    });
    expect(patch?.codeDefaultModelSelection).toBeUndefined();
  });

  it("returns null when both modes already have defaults or no provider is reachable", () => {
    expect(
      computePerModeDefaultModelPatch(
        {
          chatDefaultModelSelection: null,
          codeDefaultModelSelection: null,
          defaultModelSelection: null,
        },
        [],
      ),
    ).toBeNull();
  });
});

describe("composer one-line label and offline failure copy", () => {
  it("shows Free (OpenCode) with Change action for OpenCode free models", () => {
    expect(
      formatComposerOneLineModel({
        driver: "opencode",
        providerLabel: "OpenCode",
        modelSlug: "opencode/big-pickle-free",
        modelLabel: "Big Pickle Free",
        reachable: true,
      }),
    ).toEqual({
      label: FREE_OPENCODE_DISPLAY_LABEL,
      isFreeOpenCode: true,
      actionLabel: CHANGE_MODEL_ACTION_LABEL,
    });
  });

  it("shows provider / model with Change action for non-free selections", () => {
    expect(
      formatComposerOneLineModel({
        driver: "claudeAgent",
        providerLabel: "Claude",
        modelSlug: "claude-sonnet-4-5",
        modelLabel: "Claude Sonnet 4.5",
        reachable: true,
      }),
    ).toEqual({
      label: "Claude / Claude Sonnet 4.5",
      isFreeOpenCode: false,
      actionLabel: CHANGE_MODEL_ACTION_LABEL,
    });
  });

  it("shows calm unreachable state with Add a key action and no generic error phrasing", () => {
    expect(
      formatComposerOneLineModel({
        driver: null,
        providerLabel: null,
        modelSlug: null,
        modelLabel: null,
        reachable: false,
      }),
    ).toEqual({
      label: null,
      isFreeOpenCode: false,
      actionLabel: ADD_KEY_ACTION_LABEL,
    });
    expect(UNREACHABLE_PROVIDER_SENTENCE.toLowerCase()).not.toContain("something went wrong");
    expect(UNREACHABLE_PROVIDER_SENTENCE).not.toContain("Error:");
    expect(ADD_KEY_ACTION_LABEL).toBe("Add a key");
    expect(PROVIDERS_SETTINGS_PATH).toBe("/settings/providers");
  });
});

describe("first-run gate with free engine", () => {
  it("settles on app when a free model resolves on a fresh workspace", () => {
    expect(
      resolveFirstRunDecisionWithFreeEngine({
        decision: "wizard",
        persistCompletion: false,
        freeModelResolved: true,
      }),
    ).toEqual({ decision: "app", persistCompletion: true });
  });

  it("keeps wizard when no free model resolved on a fresh workspace", () => {
    expect(
      resolveFirstRunDecisionWithFreeEngine({
        decision: "wizard",
        persistCompletion: false,
        freeModelResolved: false,
      }),
    ).toEqual({ decision: "wizard", persistCompletion: false });
  });

  it("does not alter pending or app decisions", () => {
    expect(
      resolveFirstRunDecisionWithFreeEngine({
        decision: "pending",
        persistCompletion: false,
        freeModelResolved: true,
      }),
    ).toEqual({ decision: "pending", persistCompletion: false });
  });
});
