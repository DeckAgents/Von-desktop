import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@von/contracts";
import { createModelCapabilities } from "@von/shared/model";
import { describe, expect, it } from "vite-plus/test";

import {
  hasResolvedFreeOpenCodeModel,
  resolveFirstRunDecisionWithFreeEngine,
} from "../../chat-side/free-engine";
import {
  resolveFirstRunDecision,
  transitionFirstRunGateState,
} from "../../onboarding/firstRun.logic";

function makeFreeOpenCodeProvider(): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("opencode"),
    driver: ProviderDriverKind.make("opencode"),
    displayName: "OpenCode",
    enabled: true,
    installed: true,
    version: "2.2.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "opencode/big-pickle-free",
        name: "Big Pickle Free",
        isCustom: false,
        capabilities: createModelCapabilities({ optionDescriptors: [] }),
      },
    ],
    slashCommands: [],
    skills: [],
  };
}

describe("FirstRunGate free engine settlement", () => {
  const freshWorkspaceInput = {
    enabled: true,
    hydrated: true,
    completed: false,
    bootstrapped: true,
    authoritative: true,
    workspaceAuthoritative: true,
    workspaceProvenanceAuthoritative: true,
    catalogReady: true,
    serverConfigAvailable: true,
    workspaceFresh: true,
    projectCount: 0,
    threadCount: 0,
  } as const;

  it("settles directly on app when a free OpenCode model resolves on a fresh workspace", () => {
    const base = resolveFirstRunDecision(freshWorkspaceInput);
    expect(base.decision).toBe("wizard");

    const freeModelResolved = hasResolvedFreeOpenCodeModel([makeFreeOpenCodeProvider()]);
    expect(freeModelResolved).toBe(true);

    const settled = resolveFirstRunDecisionWithFreeEngine({
      decision: base.decision,
      persistCompletion: base.persistCompletion,
      freeModelResolved,
    });
    expect(settled).toEqual({ decision: "app", persistCompletion: true });

    const gate = transitionFirstRunGateState(
      { decision: "pending", stalled: false },
      { type: "evidence", decision: settled.decision },
    );
    expect(gate).toEqual({ decision: "app", stalled: false });
  });

  it("falls back to wizard when no free model resolves on a fresh workspace", () => {
    const base = resolveFirstRunDecision(freshWorkspaceInput);
    const settled = resolveFirstRunDecisionWithFreeEngine({
      decision: base.decision,
      persistCompletion: base.persistCompletion,
      freeModelResolved: hasResolvedFreeOpenCodeModel([]),
    });
    expect(settled).toEqual({ decision: "wizard", persistCompletion: false });
  });
});
