import {
  DEFAULT_CHAT_CONTAINER_FOLDER,
  DEFAULT_CHAT_CONTAINER_TITLE,
  DOCUMENTS_DIRECTORY_NAME,
  type EnvironmentId,
  type NotebookKind,
  type ProjectId,
} from "@deckcode/contracts";

export interface ChatContainerProjectLike {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly kind?: NotebookKind | undefined;
  readonly isDefaultChat?: boolean | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly archivedAt?: string | null | undefined;
  readonly updatedAt?: string | undefined;
  readonly createdAt?: string | undefined;
}

const DEFAULT_CHAT_WORKSPACE_SUFFIX =
  `/${DOCUMENTS_DIRECTORY_NAME}/${DEFAULT_CHAT_CONTAINER_FOLDER}`.toLowerCase();

function normalizePathForSuffixMatch(workspaceRoot: string | undefined): string {
  if (!workspaceRoot) return "";
  return workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

/** True when a project is the profile's single default chat container (`Chats`). */
export function isDefaultChatContainer(
  project: Pick<ChatContainerProjectLike, "isDefaultChat"> | null | undefined,
): boolean {
  return project?.isDefaultChat === true;
}

/**
 * Matches an explicitly flagged default chat container, or a fallback `Chats` container
 * created under `Documents/Von/Chats` before the dedicated default-container RPC lands.
 */
export function isDefaultChatContainerOrFallback(
  project:
    | Pick<ChatContainerProjectLike, "kind" | "isDefaultChat" | "title" | "workspaceRoot">
    | null
    | undefined,
): boolean {
  if (!project) return false;
  if (project.isDefaultChat === true) return true;
  if (project.kind !== "chat") return false;
  if (project.title !== DEFAULT_CHAT_CONTAINER_TITLE) return false;
  return normalizePathForSuffixMatch(project.workspaceRoot).endsWith(DEFAULT_CHAT_WORKSPACE_SUFFIX);
}

/**
 * Named notebooks only: active `kind === "chat"` projects excluding the default chat container.
 * The default container is never listed as a notebook in pickers or lists.
 */
export function filterListedNotebooks<T extends ChatContainerProjectLike>(
  projects: readonly T[],
): readonly T[] {
  return projects.filter(
    (project) =>
      project.kind === "chat" && project.archivedAt == null && !isDefaultChatContainer(project),
  );
}

/** Finds an active default chat container, preferring an explicit `isDefaultChat` match. */
export function findDefaultChatContainer<T extends ChatContainerProjectLike>(
  projects: readonly T[],
  environmentId?: EnvironmentId | null,
): T | null {
  const active = projects.filter(
    (project) =>
      project.archivedAt == null &&
      (environmentId == null || project.environmentId === environmentId),
  );
  const explicit = active.find((project) => isDefaultChatContainer(project));
  if (explicit) return explicit;
  return active.find((project) => isDefaultChatContainerOrFallback(project)) ?? null;
}

/**
 * Resolves where a new chat should open when triggered from a chat header, tray, capture, or /new:
 * 1) The current active notebook or chat container, when viewing one.
 * 2) Otherwise the existing default chat container (preferring the target environment).
 * 3) Otherwise `null`, signaling the caller to lazily ensure/create the default chat container.
 */
export function resolveNewChatTargetProject<T extends ChatContainerProjectLike>(input: {
  readonly currentProject: T | null | undefined;
  readonly projects: readonly T[];
  readonly environmentId?: EnvironmentId | null;
}): T | null {
  const { currentProject, projects, environmentId } = input;
  if (
    currentProject != null &&
    currentProject.kind === "chat" &&
    currentProject.archivedAt == null
  ) {
    return currentProject;
  }
  const preferred = findDefaultChatContainer(projects, environmentId);
  if (preferred !== null) return preferred;
  if (environmentId != null) {
    return findDefaultChatContainer(projects);
  }
  return null;
}

/**
 * Resolves the initial chat container when landing on `/` in Chat mode.
 * Returns the most recently active chat container (notebook or default container),
 * or `null` on a fresh profile so the caller can lazily ensure the default container.
 */
export function resolveChatIndexTargetProject<T extends ChatContainerProjectLike>(
  projects: readonly T[],
  latestActivityByProjectKey: ReadonlyMap<string, number>,
): T | null {
  const activeChatProjects = projects.filter(
    (project) => project.kind === "chat" && project.archivedAt == null,
  );
  if (activeChatProjects.length === 0) return null;
  return (
    activeChatProjects.toSorted((left, right) => {
      const leftKey = `${left.environmentId}:${left.id}`;
      const rightKey = `${right.environmentId}:${right.id}`;
      const leftTime =
        latestActivityByProjectKey.get(leftKey) ??
        Date.parse(left.updatedAt ?? left.createdAt ?? "") ??
        0;
      const rightTime =
        latestActivityByProjectKey.get(rightKey) ??
        Date.parse(right.updatedAt ?? right.createdAt ?? "") ??
        0;
      const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
      const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
      if (safeRight !== safeLeft) return safeRight - safeLeft;
      // Tie-break toward the default chat container so fresh profiles land there consistently.
      if (isDefaultChatContainer(left) !== isDefaultChatContainer(right)) {
        return isDefaultChatContainer(left) ? -1 : 1;
      }
      return left.id.localeCompare(right.id);
    })[0] ?? null
  );
}
