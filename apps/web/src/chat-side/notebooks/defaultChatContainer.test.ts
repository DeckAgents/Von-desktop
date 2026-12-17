import { EnvironmentId, ProjectId } from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type ChatContainerProjectLike,
  filterListedNotebooks,
  findDefaultChatContainer,
  isDefaultChatContainer,
  isDefaultChatContainerOrFallback,
  resolveChatIndexTargetProject,
  resolveNewChatTargetProject,
} from "./defaultChatContainer";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");

function makeProject(
  overrides: Omit<Partial<ChatContainerProjectLike>, "id"> & { readonly id: string },
): ChatContainerProjectLike {
  return {
    environmentId: ENV_A,
    title: "Project",
    kind: "code",
    archivedAt: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
    id: ProjectId.make(overrides.id),
  };
}

describe("defaultChatContainer", () => {
  it("excludes the default chat container from listed notebooks", () => {
    const projects = [
      makeProject({ id: "code-1", title: "Von", kind: "code" }),
      makeProject({
        id: "default-chat",
        title: "Chats",
        kind: "chat",
        isDefaultChat: true,
        workspaceRoot: "/Users/me/Documents/Von/Chats",
      }),
      makeProject({
        id: "nb-1",
        title: "Trip planning",
        kind: "chat",
        workspaceRoot: "/Users/me/Documents/Von/Trip planning",
      }),
      makeProject({
        id: "nb-archived",
        title: "Old notes",
        kind: "chat",
        archivedAt: "2026-01-02T00:00:00.000Z",
      }),
    ];

    expect(isDefaultChatContainer(projects[1])).toBe(true);
    expect(isDefaultChatContainer(projects[2])).toBe(false);
    expect(filterListedNotebooks(projects).map((p) => p.id)).toEqual(["nb-1"]);
  });

  it("matches explicit default container first and Windows/POSIX fallback path second", () => {
    const fallbackWin = makeProject({
      id: "fallback",
      title: "Chats",
      kind: "chat",
      workspaceRoot: "C:\\Users\\me\\Documents\\Von\\Chats\\",
    });
    const explicit = makeProject({
      id: "explicit",
      title: "Chats",
      kind: "chat",
      isDefaultChat: true,
      workspaceRoot: "/Users/me/Documents/Von/Chats",
    });
    const unrelatedNotebookNamedChats = makeProject({
      id: "named-chats",
      title: "Chats",
      kind: "chat",
      workspaceRoot: "/Users/me/Documents/Von/Chats (2)",
    });

    expect(isDefaultChatContainerOrFallback(fallbackWin)).toBe(true);
    expect(isDefaultChatContainerOrFallback(unrelatedNotebookNamedChats)).toBe(false);
    expect(findDefaultChatContainer([fallbackWin, explicit], ENV_A)?.id).toBe("explicit");
    expect(findDefaultChatContainer([fallbackWin, unrelatedNotebookNamedChats], ENV_A)?.id).toBe(
      "fallback",
    );
  });

  it("opens new chats in the current notebook, else the default container, else null", () => {
    const codeProject = makeProject({ id: "code-1", title: "Repo", kind: "code" });
    const defaultChat = makeProject({
      id: "default-chat",
      title: "Chats",
      kind: "chat",
      isDefaultChat: true,
    });
    const notebook = makeProject({
      id: "nb-1",
      title: "Health research",
      kind: "chat",
    });

    expect(
      resolveNewChatTargetProject({
        currentProject: notebook,
        projects: [codeProject, defaultChat, notebook],
        environmentId: ENV_A,
      })?.id,
    ).toBe("nb-1");

    expect(
      resolveNewChatTargetProject({
        currentProject: codeProject,
        projects: [codeProject, defaultChat, notebook],
        environmentId: ENV_A,
      })?.id,
    ).toBe("default-chat");

    expect(
      resolveNewChatTargetProject({
        currentProject: null,
        projects: [codeProject, notebook],
        environmentId: ENV_A,
      }),
    ).toBeNull();
  });

  it("prefers the target environment when finding a default chat container", () => {
    const envADefault = makeProject({
      id: "def-a",
      environmentId: ENV_A,
      title: "Chats",
      kind: "chat",
      isDefaultChat: true,
    });
    const envBDefault = makeProject({
      id: "def-b",
      environmentId: ENV_B,
      title: "Chats",
      kind: "chat",
      isDefaultChat: true,
    });

    expect(
      resolveNewChatTargetProject({
        currentProject: null,
        projects: [envADefault, envBDefault],
        environmentId: ENV_B,
      })?.id,
    ).toBe("def-b");
  });

  it("picks the most recently active chat container on chat index landing or null on fresh profile", () => {
    const codeProject = makeProject({ id: "code-1", kind: "code" });
    expect(resolveChatIndexTargetProject([codeProject], new Map())).toBeNull();

    const defaultChat = makeProject({
      id: "default-chat",
      title: "Chats",
      kind: "chat",
      isDefaultChat: true,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const notebook = makeProject({
      id: "nb-1",
      title: "Trip planning",
      kind: "chat",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    const activity = new Map<string, number>([
      [`${ENV_A}:default-chat`, Date.parse("2026-01-05T00:00:00.000Z")],
      [`${ENV_A}:nb-1`, Date.parse("2026-01-03T00:00:00.000Z")],
    ]);
    expect(resolveChatIndexTargetProject([codeProject, defaultChat, notebook], activity)?.id).toBe(
      "default-chat",
    );
  });
});
