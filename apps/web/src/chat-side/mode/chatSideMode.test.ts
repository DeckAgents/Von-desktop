import { describe, expect, it } from "vite-plus/test";
import {
  CHAT_SIDE_MODE_STORAGE_KEY,
  DEFAULT_CHAT_SIDE_MODE,
  type ServerFeatureFlags,
} from "@von/contracts";

import {
  type ChatSideModeStorage,
  createChatSideModeStore,
  filterChatSideProjects,
  parseChatSideMode,
  resolveChatSideActionLabels,
  resolveChatSideAvailable,
  resolveChatSideModeKey,
} from "./chatSideMode";

function createStorage(initial: Readonly<Record<string, string>> = {}): ChatSideModeStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => {
      values.set(name, value);
    },
  };
}

describe("chat side mode", () => {
  it("defaults a fresh profile to Chat", () => {
    expect(DEFAULT_CHAT_SIDE_MODE).toBe("chat");
    const store = createChatSideModeStore(createStorage());
    expect(store.get()).toBe("chat");
    expect(parseChatSideMode(undefined)).toBe("chat");
    expect(parseChatSideMode("unexpected")).toBe("chat");
  });

  it("persists Code and restores it on reload", () => {
    const storage = createStorage();
    const first = createChatSideModeStore(storage);
    first.set("code");
    expect(storage.getItem(CHAT_SIDE_MODE_STORAGE_KEY)).toBe("code");
    expect(createChatSideModeStore(storage).get()).toBe("code");
  });

  it("moves the selection with arrow, Home and End keys", () => {
    expect(resolveChatSideModeKey("chat", "ArrowRight")).toBe("code");
    expect(resolveChatSideModeKey("chat", "ArrowDown")).toBe("code");
    expect(resolveChatSideModeKey("code", "ArrowLeft")).toBe("chat");
    expect(resolveChatSideModeKey("code", "ArrowUp")).toBe("chat");
    expect(resolveChatSideModeKey("code", "Home")).toBe("chat");
    expect(resolveChatSideModeKey("chat", "End")).toBe("code");
    expect(resolveChatSideModeKey("chat", "Enter")).toBeNull();
  });

  it("renames the sidebar actions in Chat mode and leaves Code mode alone", () => {
    expect(resolveChatSideActionLabels("chat")).toEqual({
      newThread: "New chat",
      newProject: "New notebook",
    });
    expect(resolveChatSideActionLabels("code")).toEqual({
      newThread: "New conversation",
      newProject: "New project",
    });
  });

  it("disables Chat when the server flag is off and defaults on while loading", () => {
    const flags = (
      chatSide?: boolean,
    ): Pick<{ featureFlags: ServerFeatureFlags }, "featureFlags"> => ({
      featureFlags: chatSide === undefined ? {} : { chatSide },
    });
    expect(resolveChatSideAvailable(null)).toBe(true);
    expect(resolveChatSideAvailable(undefined)).toBe(true);
    expect(resolveChatSideAvailable(flags(true))).toBe(true);
    expect(resolveChatSideAvailable(flags(false))).toBe(false);
    expect(resolveChatSideAvailable(flags())).toBe(false);
  });

  it("shows only notebooks in Chat mode and only code projects in Code mode", () => {
    const projects = [
      { id: "code-explicit", kind: "code" as const },
      { id: "legacy" },
      { id: "notebook", kind: "chat" as const },
    ];
    expect(filterChatSideProjects(projects, true).map((project) => project.id)).toEqual([
      "notebook",
    ]);
    expect(filterChatSideProjects(projects, false).map((project) => project.id)).toEqual([
      "code-explicit",
      "legacy",
    ]);
  });
});
