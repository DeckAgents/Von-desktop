import type { ModelSelection, NotebookKind } from "@von/contracts";
import type { ProjectSettingSource } from "@von/shared/projectSettings";

import { normalizeProjectKind } from "./chatPersona.ts";

export interface ModeModelRoutingSettings {
  readonly defaultModelSelection: ModelSelection | null;
  readonly chatDefaultModelSelection?: ModelSelection | null | undefined;
  readonly codeDefaultModelSelection?: ModelSelection | null | undefined;
}

export interface ModeModelRoutingInput {
  readonly projectKind: NotebookKind | null | undefined;
  readonly threadModelSelection?: ModelSelection | null | undefined;
  readonly projectOverrideModelSelection?: ModelSelection | null | undefined;
  readonly settings: ModeModelRoutingSettings;
}

/**
 * Resolves the server-level default model for a project kind:
 * - `"chat"` -> `chatDefaultModelSelection ?? defaultModelSelection`
 * - `"code"` (or absent) -> `codeDefaultModelSelection ?? defaultModelSelection`
 */
export function resolveModeDefaultModelSelection(
  settings: ModeModelRoutingSettings,
  projectKind: NotebookKind | null | undefined,
): ModelSelection | null {
  const modeDefault =
    normalizeProjectKind(projectKind) === "chat"
      ? settings.chatDefaultModelSelection
      : settings.codeDefaultModelSelection;
  return modeDefault ?? settings.defaultModelSelection ?? null;
}

/** Precedence: explicit thread > project override > mode default > shared default. */
export function resolveModelSelectionForProjectKind(
  input: ModeModelRoutingInput,
): ModelSelection | null {
  return (
    input.threadModelSelection ??
    input.projectOverrideModelSelection ??
    resolveModeDefaultModelSelection(input.settings, input.projectKind)
  );
}

/**
 * Resolves the effective project default model from `resolveProjectSettings(...)`.
 * An explicit project override (`sources.defaultModelSelection === "project"`) wins over
 * mode defaults; environment-level defaults route through `chatDefaultModelSelection` or
 * `codeDefaultModelSelection` before falling back to `defaultModelSelection`.
 */
export function resolveEffectiveProjectDefaultModelSelection(input: {
  readonly projectKind: NotebookKind | null | undefined;
  readonly resolvedSettings: {
    readonly settings: ModeModelRoutingSettings;
    readonly sources: { readonly defaultModelSelection: ProjectSettingSource };
  };
}): ModelSelection | null {
  const projectOverride =
    input.resolvedSettings.sources.defaultModelSelection === "project"
      ? input.resolvedSettings.settings.defaultModelSelection
      : null;
  return resolveModelSelectionForProjectKind({
    projectKind: input.projectKind,
    projectOverrideModelSelection: projectOverride,
    settings: input.resolvedSettings.settings,
  });
}
