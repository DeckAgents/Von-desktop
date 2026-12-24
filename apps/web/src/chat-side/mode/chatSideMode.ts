import {
  CHAT_SIDE_MODE_STORAGE_KEY,
  type ChatSideMode,
  type ServerConfig,
  type ServerFeatureFlags,
  DEFAULT_CHAT_SIDE_MODE,
} from "@von/contracts";
import { hasFeatureFlag } from "@von/client-runtime/state/server";

export interface ChatSideModeStorage {
  getItem: (name: string) => string | null;
  setItem: (name: string, value: string) => void;
}

export const CHAT_SIDE_MODES = ["chat", "code"] as const satisfies ReadonlyArray<ChatSideMode>;

export const chatSideModeLabel = (mode: ChatSideMode): "Chat" | "Code" =>
  mode === "chat" ? "Chat" : "Code";

/** The sidebar actions a mode offers; Code keeps its original wording exactly. */
export function resolveChatSideActionLabels(mode: ChatSideMode): {
  readonly newThread: string;
  readonly newProject: string;
} {
  return mode === "chat"
    ? { newThread: "New chat", newProject: "New notebook" }
    : { newThread: "New conversation", newProject: "New project" };
}

export function parseChatSideMode(value: string | null | undefined): ChatSideMode {
  return value === "chat" || value === "code" ? value : DEFAULT_CHAT_SIDE_MODE;
}

/** A stored value survives reloads; a fresh profile starts on Chat. */
function readMode(storage: ChatSideModeStorage): ChatSideMode {
  try {
    return parseChatSideMode(storage.getItem(CHAT_SIDE_MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_CHAT_SIDE_MODE;
  }
}

function writeMode(storage: ChatSideModeStorage, mode: ChatSideMode): void {
  try {
    storage.setItem(CHAT_SIDE_MODE_STORAGE_KEY, mode);
  } catch {
    // A blocked or full storage must not break switching; the in-memory mode still applies.
  }
}

export interface ChatSideModeStore {
  readonly get: () => ChatSideMode;
  readonly set: (mode: ChatSideMode) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createChatSideModeStore(storage: ChatSideModeStorage): ChatSideModeStore {
  let mode = readMode(storage);
  const listeners = new Set<() => void>();
  return {
    get: () => mode,
    set: (next) => {
      if (next === mode) return;
      mode = next;
      writeMode(storage, next);
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function createMemoryStorage(): ChatSideModeStorage {
  const store = new Map<string, string>();
  return {
    getItem: (name) => store.get(name) ?? null,
    setItem: (name, value) => {
      store.set(name, value);
    },
  };
}

function browserStorage(): ChatSideModeStorage {
  if (typeof window === "undefined") return createMemoryStorage();
  try {
    return window.localStorage;
  } catch {
    return createMemoryStorage();
  }
}

export const chatSideModeStore = createChatSideModeStore(browserStorage());

/** A notebook is a project with kind "chat"; every other project belongs to Code mode. */
export function filterChatSideProjects<T extends { readonly kind?: "chat" | "code" | undefined }>(
  projects: readonly T[],
  showNotebooks: boolean,
): readonly T[] {
  return projects.filter((project) =>
    showNotebooks ? project.kind === "chat" : project.kind !== "chat",
  );
}

/**
 * The Chat | Code switch is available whenever the server does not explicitly
 * disable it. A config that has not loaded yet reads as available so the switch
 * does not flicker on its first render.
 */
export function resolveChatSideAvailable(
  config: Pick<ServerConfig, "featureFlags"> | null | undefined,
): boolean {
  if (config === null || config === undefined) return true;
  return hasFeatureFlag(config, "chatSide" satisfies keyof ServerFeatureFlags);
}

/** Arrow keys move between the two segments; Home/End jump to an end. */
export function resolveChatSideModeKey(mode: ChatSideMode, key: string): ChatSideMode | null {
  if (key === "Home") return "chat";
  if (key === "End") return "code";
  if (key === "ArrowLeft" || key === "ArrowUp") return mode === "chat" ? "code" : "chat";
  if (key === "ArrowRight" || key === "ArrowDown") return mode === "code" ? "chat" : "code";
  return null;
}
