import { EnvironmentId, ProjectId, ThreadId } from "@von/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  CHAT_LIST_FILTER_OPTIONS,
  CHAT_ROW_MENU_ACTIONS,
  DEFAULT_CHAT_LIST_FILTER_STATE,
  applyChatListFilterOption,
  chatThreadKey,
  collectChatScheduleMatches,
  filterAndSortChatThreads,
  isChatListFilterActive,
  isChatListFilterOptionChecked,
  resolveChatRowTitle,
  selectChatModeThreads,
  type ChatListProjectLike,
  type ChatListThreadLike,
} from "./chatList.logic";

const ENV_ID = EnvironmentId.make("env-1");
const DEFAULT_CHAT_ID = ProjectId.make("proj-default-chat");
const NOTEBOOK_A_ID = ProjectId.make("proj-notebook-a");
const NOTEBOOK_B_ID = ProjectId.make("proj-notebook-b");
const CODE_PROJECT_ID = ProjectId.make("proj-code");

const PROJECTS: readonly ChatListProjectLike[] = [
  { id: DEFAULT_CHAT_ID, environmentId: ENV_ID, kind: "chat", isDefaultChat: true },
  { id: NOTEBOOK_A_ID, environmentId: ENV_ID, kind: "chat" },
  { id: NOTEBOOK_B_ID, environmentId: ENV_ID, kind: "chat" },
  { id: CODE_PROJECT_ID, environmentId: ENV_ID, kind: "code" },
];

function makeThread(
  overrides: Omit<Partial<ChatListThreadLike>, "id"> & {
    readonly id: string;
    readonly title: string;
  },
): ChatListThreadLike {
  return {
    environmentId: ENV_ID,
    projectId: DEFAULT_CHAT_ID,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    ...overrides,
    id: ThreadId.make(overrides.id),
  };
}

describe("chatList.logic", () => {
  it("exposes exactly three filter options and exactly two row menu actions", () => {
    expect(CHAT_LIST_FILTER_OPTIONS.map((option) => option.label)).toEqual([
      "Newest first",
      "Name A-Z",
      "Only ones with files or scheduled items",
    ]);
    expect(CHAT_ROW_MENU_ACTIONS.map((action) => action.label)).toEqual(["Rename", "Delete"]);
  });

  it("selects all live top-level chats across the default container and notebooks, excluding code and subagents", () => {
    const threads = [
      makeThread({ id: "t-default", title: "Online Storage Costs", projectId: DEFAULT_CHAT_ID }),
      makeThread({ id: "t-nb-a", title: "Trip planning", projectId: NOTEBOOK_A_ID }),
      makeThread({ id: "t-nb-b", title: "Health research", projectId: NOTEBOOK_B_ID }),
      makeThread({ id: "t-code", title: "Refactor router", projectId: CODE_PROJECT_ID }),
      makeThread({
        id: "t-archived",
        title: "Old chat",
        projectId: DEFAULT_CHAT_ID,
        archivedAt: "2026-01-05T00:00:00.000Z",
      }),
      makeThread({
        id: "t-subagent",
        title: "Helper",
        projectId: NOTEBOOK_A_ID,
        lineage: { relationshipToParent: "subagent" },
      }),
      makeThread({
        id: "t-side",
        title: "Side chat",
        projectId: NOTEBOOK_A_ID,
        lineage: { sideChat: true },
      }),
      makeThread({ id: "t-delegated", title: "Delegated", projectId: NOTEBOOK_A_ID }),
    ];

    const selected = selectChatModeThreads({
      threads,
      projects: PROJECTS,
      delegatedUnderParent: new Set([chatThreadKey(ENV_ID, ThreadId.make("t-delegated"))]),
    });

    expect(selected.map((thread) => thread.id)).toEqual(["t-default", "t-nb-a", "t-nb-b"]);
  });

  it("sorts newest first (updatedAt desc) by default and alphabetically for Name A-Z", () => {
    const threads = [
      makeThread({
        id: "t-1",
        title: "Trip planning",
        updatedAt: "2026-01-02T10:00:00.000Z",
      }),
      makeThread({
        id: "t-2",
        title: "health research",
        updatedAt: "2026-01-04T10:00:00.000Z",
      }),
      makeThread({
        id: "t-3",
        title: "Online Storage Costs",
        updatedAt: "2026-01-03T10:00:00.000Z",
      }),
    ];

    const newest = filterAndSortChatThreads({
      threads,
      filterState: DEFAULT_CHAT_LIST_FILTER_STATE,
      threadKeysWithFiles: new Set(),
      threadKeysWithSchedules: new Set(),
    });
    expect(newest.map((thread) => thread.id)).toEqual(["t-2", "t-3", "t-1"]);

    const nameState = applyChatListFilterOption(DEFAULT_CHAT_LIST_FILTER_STATE, "name");
    expect(isChatListFilterOptionChecked(nameState, "name")).toBe(true);
    expect(isChatListFilterOptionChecked(nameState, "newest")).toBe(false);
    expect(isChatListFilterActive(nameState)).toBe(true);

    const byName = filterAndSortChatThreads({
      threads,
      filterState: nameState,
      threadKeysWithFiles: new Set(),
      threadKeysWithSchedules: new Set(),
    });
    expect(byName.map((thread) => thread.id)).toEqual(["t-2", "t-3", "t-1"]);

    const backToNewest = applyChatListFilterOption(nameState, "newest");
    expect(isChatListFilterActive(backToNewest)).toBe(false);
  });

  it("filters to only chats with files or scheduled items and supports toggling back off", () => {
    const threads = [
      makeThread({
        id: "t-plain",
        title: "Weekend ideas",
        projectId: DEFAULT_CHAT_ID,
        updatedAt: "2026-01-05T00:00:00.000Z",
      }),
      makeThread({
        id: "t-file",
        title: "Budget sheet",
        projectId: DEFAULT_CHAT_ID,
        updatedAt: "2026-01-03T00:00:00.000Z",
      }),
      makeThread({
        id: "t-sched-direct",
        title: "Morning digest",
        projectId: DEFAULT_CHAT_ID,
        updatedAt: "2026-01-04T00:00:00.000Z",
      }),
      makeThread({
        id: "t-sched-notebook",
        title: "Itinerary notes",
        projectId: NOTEBOOK_A_ID,
        updatedAt: "2026-01-02T00:00:00.000Z",
      }),
    ];

    const scheduleMatches = collectChatScheduleMatches({
      projects: PROJECTS,
      tasksByEnvironment: [
        {
          environmentId: ENV_ID,
          tasks: [
            { projectId: DEFAULT_CHAT_ID, threadId: ThreadId.make("t-sched-direct") },
            { projectId: DEFAULT_CHAT_ID, threadId: null },
            { projectId: NOTEBOOK_A_ID, threadId: null },
          ],
        },
      ],
    });

    const filteredState = applyChatListFilterOption(
      DEFAULT_CHAT_LIST_FILTER_STATE,
      "files-or-scheduled",
    );
    expect(isChatListFilterOptionChecked(filteredState, "files-or-scheduled")).toBe(true);
    expect(isChatListFilterActive(filteredState)).toBe(true);

    const matched = filterAndSortChatThreads({
      threads,
      filterState: filteredState,
      threadKeysWithFiles: new Set([chatThreadKey(ENV_ID, ThreadId.make("t-file"))]),
      threadKeysWithSchedules: scheduleMatches.threadKeysWithSchedules,
      projectKeysWithSchedules: scheduleMatches.projectKeysWithSchedules,
    });
    expect(matched.map((thread) => thread.id)).toEqual([
      "t-sched-direct",
      "t-file",
      "t-sched-notebook",
    ]);

    const toggledOff = applyChatListFilterOption(filteredState, "files-or-scheduled");
    expect(isChatListFilterOptionChecked(toggledOff, "files-or-scheduled")).toBe(false);
    expect(isChatListFilterActive(toggledOff)).toBe(false);
  });

  it("falls back to Untitled chat when a thread title is blank", () => {
    expect(resolveChatRowTitle("   ")).toBe("Untitled chat");
    expect(resolveChatRowTitle(" Trip planning ")).toBe("Trip planning");
  });
});
