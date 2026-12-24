import { ProviderInstanceId, type ModelSelection } from "@von/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveEffectiveProjectDefaultModelSelection,
  resolveModeDefaultModelSelection,
  resolveModelSelectionForProjectKind,
} from "./modeModelRouting.ts";

const makeSelection = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});

describe("modeModelRouting", () => {
  const threadModel = makeSelection("claude-1", "claude-opus-4-5");
  const projectModel = makeSelection("codex-1", "gpt-5.3-codex");
  const chatDefault = makeSelection("opencode-1", "zen-free");
  const codeDefault = makeSelection("claude-1", "claude-sonnet-4-5");
  const sharedDefault = makeSelection("codex-1", "gpt-5-mini");

  it("uses chatDefaultModelSelection for chat and codeDefaultModelSelection for code", () => {
    const settings = {
      defaultModelSelection: sharedDefault,
      chatDefaultModelSelection: chatDefault,
      codeDefaultModelSelection: codeDefault,
    };

    expect(resolveModeDefaultModelSelection(settings, "chat")).toEqual(chatDefault);
    expect(resolveModeDefaultModelSelection(settings, "code")).toEqual(codeDefault);
    expect(resolveModeDefaultModelSelection(settings, undefined)).toEqual(codeDefault);
    expect(resolveModeDefaultModelSelection(settings, null)).toEqual(codeDefault);
  });

  it("falls back to defaultModelSelection when the mode-specific default is null or absent", () => {
    expect(
      resolveModeDefaultModelSelection(
        {
          defaultModelSelection: sharedDefault,
          chatDefaultModelSelection: null,
          codeDefaultModelSelection: codeDefault,
        },
        "chat",
      ),
    ).toEqual(sharedDefault);

    expect(
      resolveModeDefaultModelSelection(
        {
          defaultModelSelection: sharedDefault,
          chatDefaultModelSelection: chatDefault,
          codeDefaultModelSelection: null,
        },
        "code",
      ),
    ).toEqual(sharedDefault);

    expect(
      resolveModeDefaultModelSelection(
        {
          defaultModelSelection: null,
          chatDefaultModelSelection: null,
          codeDefaultModelSelection: null,
        },
        "chat",
      ),
    ).toBeNull();
  });

  it("enforces precedence: thread > project override > mode default > shared default", () => {
    const settings = {
      defaultModelSelection: sharedDefault,
      chatDefaultModelSelection: chatDefault,
      codeDefaultModelSelection: codeDefault,
    };

    // 1. Explicit thread selection wins over everything.
    expect(
      resolveModelSelectionForProjectKind({
        projectKind: "chat",
        threadModelSelection: threadModel,
        projectOverrideModelSelection: projectModel,
        settings,
      }),
    ).toEqual(threadModel);

    // 2. Explicit project override wins over mode default and shared default.
    expect(
      resolveModelSelectionForProjectKind({
        projectKind: "chat",
        threadModelSelection: null,
        projectOverrideModelSelection: projectModel,
        settings,
      }),
    ).toEqual(projectModel);

    // 3. Mode default wins over shared default when thread & project override are absent.
    expect(
      resolveModelSelectionForProjectKind({
        projectKind: "chat",
        threadModelSelection: null,
        projectOverrideModelSelection: null,
        settings,
      }),
    ).toEqual(chatDefault);

    expect(
      resolveModelSelectionForProjectKind({
        projectKind: "code",
        threadModelSelection: undefined,
        projectOverrideModelSelection: undefined,
        settings,
      }),
    ).toEqual(codeDefault);

    // 4. Shared default applies when mode default is null.
    expect(
      resolveModelSelectionForProjectKind({
        projectKind: "chat",
        threadModelSelection: null,
        projectOverrideModelSelection: null,
        settings: {
          defaultModelSelection: sharedDefault,
          chatDefaultModelSelection: null,
          codeDefaultModelSelection: codeDefault,
        },
      }),
    ).toEqual(sharedDefault);
  });

  it("respects resolveProjectSettings source to distinguish project overrides from environment defaults", () => {
    const environmentResolved = {
      settings: {
        defaultModelSelection: sharedDefault,
        chatDefaultModelSelection: chatDefault,
        codeDefaultModelSelection: codeDefault,
      },
      sources: { defaultModelSelection: "environment" as const },
    };
    expect(
      resolveEffectiveProjectDefaultModelSelection({
        projectKind: "chat",
        resolvedSettings: environmentResolved,
      }),
    ).toEqual(chatDefault);
    expect(
      resolveEffectiveProjectDefaultModelSelection({
        projectKind: "code",
        resolvedSettings: environmentResolved,
      }),
    ).toEqual(codeDefault);

    const projectOverridden = {
      settings: {
        defaultModelSelection: projectModel,
        chatDefaultModelSelection: chatDefault,
        codeDefaultModelSelection: codeDefault,
      },
      sources: { defaultModelSelection: "project" as const },
    };
    expect(
      resolveEffectiveProjectDefaultModelSelection({
        projectKind: "chat",
        resolvedSettings: projectOverridden,
      }),
    ).toEqual(projectModel);
    expect(
      resolveEffectiveProjectDefaultModelSelection({
        projectKind: "code",
        resolvedSettings: projectOverridden,
      }),
    ).toEqual(projectModel);
  });
});
