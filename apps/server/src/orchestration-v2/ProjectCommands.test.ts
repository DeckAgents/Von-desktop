import { CommandId, DEFAULT_CHAT_CONTAINER_TITLE, EventId, ProjectId } from "@deckcode/contracts";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { planProjectCommand } from "./ProjectCommands.js";
import type { ProjectRow } from "./ProjectStore.js";

const NOW = DateTime.makeUnsafe("2026-01-01T00:00:00Z");

function createProject(
  kind: "chat" | "code" | undefined,
  options?: { readonly isDefaultChat?: boolean; readonly title?: string },
) {
  return planProjectCommand({
    command: {
      type: "project.create",
      commandId: CommandId.make("command-1"),
      projectId: ProjectId.make("project-1"),
      title: options?.title ?? "Notes",
      workspaceRoot: "/Users/example/Documents/Von/Notes",
      ...(kind === undefined ? {} : { kind }),
      ...(options?.isDefaultChat === undefined ? {} : { isDefaultChat: options.isDefaultChat }),
      ...(kind === "chat" ? { defaultThreadEnvMode: "local" as const } : {}),
    },
    state: { project: undefined, workspaceOwner: undefined },
    eventId: EventId.make("event-1"),
    now: NOW,
  });
}

function defaultChatRow(): ProjectRow {
  return {
    projectId: ProjectId.make("default-chat"),
    title: DEFAULT_CHAT_CONTAINER_TITLE,
    kind: "chat",
    isDefaultChat: true,
    hasCustomTitle: false,
    workspaceRoot: "/Users/example/Documents/Von/Chats",
    defaultModelSelection: null,
    defaultThreadEnvMode: "local",
    autoPull: false,
    faviconPath: null,
    projectIcon: null,
    scripts: [],
    trackedFolders: [],
    pinnedAt: null,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  };
}

describe("planProjectCommand project.create", () => {
  it("persists the notebook kind with its documents workspace root", () => {
    const planned = createProject("chat");
    expect(Result.isSuccess(planned)).toBe(true);
    if (!Result.isSuccess(planned)) return;
    expect(planned.success).toMatchObject({
      type: "project.created",
      payload: {
        projectId: "project-1",
        title: "Notes",
        kind: "chat",
        defaultThreadEnvMode: "local",
        workspaceRoot: "/Users/example/Documents/Von/Notes",
      },
    });
  });

  it("omits the kind for Code projects so existing rows stay unchanged", () => {
    const planned = createProject(undefined);
    expect(Result.isSuccess(planned)).toBe(true);
    if (!Result.isSuccess(planned)) return;
    expect(planned.success).toMatchObject({ type: "project.created" });
    expect((planned.success.payload as { readonly kind?: string }).kind).toBeUndefined();
    expect(
      (planned.success.payload as { readonly defaultThreadEnvMode?: string }).defaultThreadEnvMode,
    ).toBeUndefined();
  });

  it("persists isDefaultChat for the default Chats container", () => {
    const planned = createProject("chat", {
      isDefaultChat: true,
      title: DEFAULT_CHAT_CONTAINER_TITLE,
    });
    expect(Result.isSuccess(planned)).toBe(true);
    if (!Result.isSuccess(planned)) return;
    expect(planned.success).toMatchObject({
      type: "project.created",
      payload: {
        title: DEFAULT_CHAT_CONTAINER_TITLE,
        kind: "chat",
        isDefaultChat: true,
        defaultThreadEnvMode: "local",
      },
    });
  });
});

describe("planProjectCommand default chat container invariants", () => {
  it("rejects renaming the default Chats container", () => {
    const project = defaultChatRow();
    const planned = planProjectCommand({
      command: {
        type: "project.meta.update",
        commandId: CommandId.make("command-rename"),
        projectId: project.projectId,
        title: "My Renamed Chats",
      },
      state: { project, workspaceOwner: project },
      eventId: EventId.make("event-rename"),
      now: NOW,
    });
    expect(Result.isFailure(planned)).toBe(true);
    if (!Result.isFailure(planned)) return;
    expect(planned.failure._tag).toBe("ProjectCommandInvariantError");
  });

  it("rejects archiving the default Chats container", () => {
    const project = defaultChatRow();
    const planned = planProjectCommand({
      command: {
        type: "project.meta.update",
        commandId: CommandId.make("command-archive"),
        projectId: project.projectId,
        archived: true,
      },
      state: { project, workspaceOwner: project },
      eventId: EventId.make("event-archive"),
      now: NOW,
    });
    expect(Result.isFailure(planned)).toBe(true);
    if (!Result.isFailure(planned)) return;
    expect(planned.failure._tag).toBe("ProjectCommandInvariantError");
  });

  it("rejects deleting the default Chats container", () => {
    const project = defaultChatRow();
    const planned = planProjectCommand({
      command: {
        type: "project.delete",
        commandId: CommandId.make("command-delete"),
        projectId: project.projectId,
      },
      state: { project, workspaceOwner: project },
      eventId: EventId.make("event-delete"),
      now: NOW,
    });
    expect(Result.isFailure(planned)).toBe(true);
    if (!Result.isFailure(planned)) return;
    expect(planned.failure._tag).toBe("ProjectCommandInvariantError");
  });

  it("allows non-destructive metadata updates on the default Chats container", () => {
    const project = defaultChatRow();
    const planned = planProjectCommand({
      command: {
        type: "project.meta.update",
        commandId: CommandId.make("command-update"),
        projectId: project.projectId,
        title: DEFAULT_CHAT_CONTAINER_TITLE,
      },
      state: { project, workspaceOwner: project },
      eventId: EventId.make("event-update"),
      now: NOW,
    });
    expect(Result.isSuccess(planned)).toBe(true);
  });
});
