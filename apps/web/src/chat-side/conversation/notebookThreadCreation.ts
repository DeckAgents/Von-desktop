import type {
  ModelSelection,
  NotebookKind,
  ProviderInteractionMode,
  ProjectId,
  RuntimeMode,
  ThreadId,
} from "@von/contracts";
import type { ProjectSettingSource } from "@von/shared/projectSettings";

export interface ConversationModeModelSettings {
  readonly defaultModelSelection: ModelSelection | null;
  readonly chatDefaultModelSelection?: ModelSelection | null | undefined;
  readonly codeDefaultModelSelection?: ModelSelection | null | undefined;
}

/**
 * Resolves the mode-specific default model (`chatDefaultModelSelection` for `"chat"`,
 * `codeDefaultModelSelection` for `"code"` or absent), falling back to `defaultModelSelection`.
 */
export function resolveModeDefaultModelSelection(
  settings: ConversationModeModelSettings,
  projectKind: NotebookKind | null | undefined,
): ModelSelection | null {
  const modeDefault =
    projectKind === "chat"
      ? settings.chatDefaultModelSelection
      : settings.codeDefaultModelSelection;
  return modeDefault ?? settings.defaultModelSelection ?? null;
}

/**
 * Resolves a conversation's model with strict precedence:
 * explicit thread selection > project override > mode default > shared default.
 */
export function resolveConversationModelSelection(input: {
  readonly projectKind: NotebookKind | null | undefined;
  readonly threadModelSelection?: ModelSelection | null | undefined;
  readonly projectOverrideModelSelection?: ModelSelection | null | undefined;
  readonly settings: ConversationModeModelSettings;
}): ModelSelection | null {
  return (
    input.threadModelSelection ??
    input.projectOverrideModelSelection ??
    resolveModeDefaultModelSelection(input.settings, input.projectKind)
  );
}

/**
 * Resolves the effective default model for a project from `resolveProjectSettings(...)`,
 * honoring an explicit project override while routing environment defaults by project kind.
 */
export function resolveEffectiveConversationDefaultModelSelection(input: {
  readonly projectKind: NotebookKind | null | undefined;
  readonly resolvedSettings: {
    readonly settings: ConversationModeModelSettings;
    readonly sources: { readonly defaultModelSelection: ProjectSettingSource };
  };
}): ModelSelection | null {
  const projectOverride =
    input.resolvedSettings.sources.defaultModelSelection === "project"
      ? input.resolvedSettings.settings.defaultModelSelection
      : null;
  return resolveConversationModelSelection({
    projectKind: input.projectKind,
    projectOverrideModelSelection: projectOverride,
    settings: input.resolvedSettings.settings,
  });
}

/**
 * A notebook thread is created as an ordinary project conversation with no checkout: no branch,
 * no worktree path and therefore no workspace preparation. Its model resolves with precedence:
 * explicit selection > project override > mode default > fallback.
 */
export interface NotebookThreadCreationInput {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly selectedModelSelection: ModelSelection | null | undefined;
  readonly projectDefaultModelSelection: ModelSelection | null | undefined;
  readonly modeDefaultModelSelection?: ModelSelection | null | undefined;
  readonly fallbackModelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}

export interface NotebookThreadCreationPayload {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly branch: null;
  readonly worktreePath: null;
}

export function buildNotebookThreadCreation(
  input: NotebookThreadCreationInput,
): NotebookThreadCreationPayload {
  return {
    threadId: input.threadId,
    projectId: input.projectId,
    title: input.title,
    modelSelection:
      input.selectedModelSelection ??
      input.projectDefaultModelSelection ??
      input.modeDefaultModelSelection ??
      input.fallbackModelSelection,
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
    branch: null,
    worktreePath: null,
  };
}
