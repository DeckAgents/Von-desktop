import type { EnvironmentId, NotebookKind, ProjectId, ThreadId } from "@von/contracts";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";

export type ChatListSort = "newest" | "name";
export type ChatListFilterOptionId = "newest" | "name" | "files-or-scheduled";

export interface ChatListFilterOption {
  readonly id: ChatListFilterOptionId;
  readonly label: string;
}

/**
 * The flat Chats filter menu has exactly three options:
 * 1) Newest first
 * 2) Name A-Z
 * 3) Only ones with files or scheduled items
 */
export const CHAT_LIST_FILTER_OPTIONS = [
  { id: "newest", label: msg("Newest first") },
  { id: "name", label: msg("Name A-Z") },
  { id: "files-or-scheduled", label: msg("Only ones with files or scheduled items") },
] as const satisfies readonly [ChatListFilterOption, ChatListFilterOption, ChatListFilterOption];

export type ChatRowMenuActionId = "rename" | "delete";

export interface ChatRowMenuAction {
  readonly id: ChatRowMenuActionId;
  readonly label: string;
  readonly destructive?: true;
}

/** Row hover ellipsis menu has Rename and Delete only. Move to notebook is out of scope for v2. */
export const CHAT_ROW_MENU_ACTIONS = [
  { id: "rename", label: msg("Rename") },
  { id: "delete", label: msg("Delete"), destructive: true },
] as const satisfies readonly [ChatRowMenuAction, ChatRowMenuAction];

export interface ChatListFilterState {
  readonly sort: ChatListSort;
  readonly onlyWithFilesOrSchedules: boolean;
}

export const DEFAULT_CHAT_LIST_FILTER_STATE: ChatListFilterState = {
  sort: "newest",
  onlyWithFilesOrSchedules: false,
};

export function applyChatListFilterOption(
  state: ChatListFilterState,
  option: ChatListFilterOptionId,
): ChatListFilterState {
  switch (option) {
    case "newest":
      return { ...state, sort: "newest" };
    case "name":
      return { ...state, sort: "name" };
    case "files-or-scheduled":
      return { ...state, onlyWithFilesOrSchedules: !state.onlyWithFilesOrSchedules };
  }
}

export function isChatListFilterOptionChecked(
  state: ChatListFilterState,
  option: ChatListFilterOptionId,
): boolean {
  switch (option) {
    case "newest":
      return state.sort === "newest";
    case "name":
      return state.sort === "name";
    case "files-or-scheduled":
      return state.onlyWithFilesOrSchedules;
  }
}

export function isChatListFilterActive(state: ChatListFilterState): boolean {
  return state.sort !== "newest" || state.onlyWithFilesOrSchedules;
}

export interface ChatListProjectLike {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly kind?: NotebookKind | undefined;
  readonly isDefaultChat?: boolean | undefined;
}

export interface ChatListThreadLike {
  readonly id: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly deletedAt?: string | null | undefined;
  readonly lineage?:
    | {
        readonly relationshipToParent?: string | null | undefined;
        readonly sideChat?: boolean | undefined;
      }
    | undefined;
}

export interface ChatScheduledTaskLike {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
}

export function chatProjectKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return `${environmentId}:${projectId}`;
}

export function chatThreadKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}:${threadId}`;
}

/**
 * Selects all live, top-level Chat-mode conversations across the default chat container
 * and any notebooks. Code-mode threads, archived/deleted threads, subagents, side chats,
 * and delegated child threads are excluded.
 */
export function selectChatModeThreads<T extends ChatListThreadLike>(input: {
  readonly threads: readonly T[];
  readonly projects: readonly ChatListProjectLike[];
  readonly delegatedUnderParent?: ReadonlySet<string> | undefined;
  readonly getThreadKey?: ((thread: T) => string) | undefined;
}): readonly T[] {
  const chatProjectKeys = new Set<string>();
  for (const project of input.projects) {
    if (project.kind === "chat") {
      chatProjectKeys.add(chatProjectKey(project.environmentId, project.id));
    }
  }
  const getKey =
    input.getThreadKey ?? ((thread: T) => chatThreadKey(thread.environmentId, thread.id));
  return input.threads.filter((thread) => {
    if (thread.archivedAt !== null) return false;
    if (thread.deletedAt != null) return false;
    if (thread.lineage?.relationshipToParent === "subagent") return false;
    if (thread.lineage?.sideChat === true) return false;
    if (input.delegatedUnderParent?.has(getKey(thread))) return false;
    return chatProjectKeys.has(chatProjectKey(thread.environmentId, thread.projectId));
  });
}

/**
 * Collects thread keys and non-default notebook project keys that have scheduled tasks.
 * Tasks bound to a specific thread match that thread; tasks targeting a named notebook match
 * chats in that notebook; tasks targeting the default Chats container without a bound thread
 * do not mark every unrelated loose chat.
 */
export function collectChatScheduleMatches(input: {
  readonly tasksByEnvironment: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly tasks: ReadonlyArray<ChatScheduledTaskLike>;
  }>;
  readonly projects: readonly ChatListProjectLike[];
}): {
  readonly threadKeysWithSchedules: ReadonlySet<string>;
  readonly projectKeysWithSchedules: ReadonlySet<string>;
} {
  const namedNotebookKeys = new Set<string>();
  for (const project of input.projects) {
    if (project.kind === "chat" && project.isDefaultChat !== true) {
      namedNotebookKeys.add(chatProjectKey(project.environmentId, project.id));
    }
  }
  const threadKeysWithSchedules = new Set<string>();
  const projectKeysWithSchedules = new Set<string>();
  for (const entry of input.tasksByEnvironment) {
    for (const task of entry.tasks) {
      if (task.threadId !== null) {
        threadKeysWithSchedules.add(chatThreadKey(entry.environmentId, task.threadId));
      }
      const key = chatProjectKey(entry.environmentId, task.projectId);
      if (namedNotebookKeys.has(key)) {
        projectKeysWithSchedules.add(key);
      }
    }
  }
  return { threadKeysWithSchedules, projectKeysWithSchedules };
}

function parseTimestampMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function resolveChatRowTitle(title: string): string {
  const trimmed = title.trim();
  return trimmed.length > 0 ? trimmed : m(msg("Untitled chat"));
}

/**
 * Filters and sorts Chat-mode conversations for the flat Chats list.
 * Default sort is newest first (`updatedAt desc`).
 */
export function filterAndSortChatThreads<T extends ChatListThreadLike>(input: {
  readonly threads: readonly T[];
  readonly filterState: ChatListFilterState;
  readonly threadKeysWithFiles: ReadonlySet<string>;
  readonly threadKeysWithSchedules: ReadonlySet<string>;
  readonly projectKeysWithSchedules?: ReadonlySet<string> | undefined;
  readonly getThreadKey?: ((thread: T) => string) | undefined;
}): readonly T[] {
  const getKey =
    input.getThreadKey ?? ((thread: T) => chatThreadKey(thread.environmentId, thread.id));
  const filtered = input.filterState.onlyWithFilesOrSchedules
    ? input.threads.filter((thread) => {
        const key = getKey(thread);
        if (input.threadKeysWithFiles.has(key) || input.threadKeysWithSchedules.has(key)) {
          return true;
        }
        if (input.projectKeysWithSchedules !== undefined) {
          return input.projectKeysWithSchedules.has(
            chatProjectKey(thread.environmentId, thread.projectId),
          );
        }
        return false;
      })
    : input.threads;

  return filtered.toSorted((left, right) => {
    if (input.filterState.sort === "name") {
      const nameDiff = resolveChatRowTitle(left.title).localeCompare(
        resolveChatRowTitle(right.title),
        undefined,
        { sensitivity: "base", numeric: true },
      );
      if (nameDiff !== 0) return nameDiff;
    }
    const updatedDiff = parseTimestampMs(right.updatedAt) - parseTimestampMs(left.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    const createdDiff = parseTimestampMs(right.createdAt) - parseTimestampMs(left.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return left.id.localeCompare(right.id);
  });
}
