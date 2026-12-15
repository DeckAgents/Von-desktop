import { scopedThreadKey } from "@deckcode/client-runtime/environment";
import type {
  ComputerControlMode,
  ComputerViewportEvent,
  ComputerViewportKind,
  ScopedThreadRef,
} from "@deckcode/contracts";
import { create } from "zustand";

import { useRightPanelStore } from "./rightPanelStore";

export interface ComputerViewportAction {
  readonly action: string;
  readonly detail?: string;
  readonly x?: number;
  readonly y?: number;
}

export interface ComputerBrowserState {
  readonly active: boolean;
  readonly url: string;
  readonly title: string;
  readonly frameDataUrl: string | null;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly lastAction: ComputerViewportAction | null;
}

export interface ComputerDesktopPointer {
  readonly x: number;
  readonly y: number;
  readonly phase: "move" | "click" | "scroll";
  readonly sequence: number;
}

export interface ComputerDesktopState {
  readonly active: boolean;
  readonly streamURL: string | null;
  readonly lastAction: ComputerViewportAction | null;
  readonly pointer: ComputerDesktopPointer | null;
}

export interface ThreadComputerViewportState {
  readonly browser: ComputerBrowserState;
  readonly desktop: ComputerDesktopState;
  readonly controlMode: ComputerControlMode;
  readonly activeTab: ComputerViewportKind;
  readonly tabPinnedByUser: boolean;
  readonly autoOpenedOnce: boolean;
}

export const DEFAULT_THREAD_COMPUTER_STATE: ThreadComputerViewportState = {
  browser: {
    active: false,
    url: "",
    title: "",
    frameDataUrl: null,
    frameWidth: 1280,
    frameHeight: 800,
    lastAction: null,
  },
  desktop: {
    active: false,
    streamURL: null,
    lastAction: null,
    pointer: null,
  },
  controlMode: "ai",
  activeTab: "browser",
  tabPinnedByUser: false,
  autoOpenedOnce: false,
};

interface ComputerViewportStoreState {
  readonly byThreadKey: Readonly<Record<string, ThreadComputerViewportState>>;
  readonly setActiveTab: (ref: ScopedThreadRef, tab: ComputerViewportKind) => void;
  readonly setControlModeLocal: (ref: ScopedThreadRef, mode: ComputerControlMode) => void;
  readonly applyEvent: (ref: ScopedThreadRef, event: ComputerViewportEvent) => void;
  readonly resetThread: (ref: ScopedThreadRef) => void;
}

const currentOf = (
  byThreadKey: Readonly<Record<string, ThreadComputerViewportState>>,
  key: string,
): ThreadComputerViewportState => byThreadKey[key] ?? DEFAULT_THREAD_COMPUTER_STATE;

const desktopPointerPhase = (action: string): ComputerDesktopPointer["phase"] => {
  const lower = action.toLowerCase();
  if (lower.includes("scroll")) return "scroll";
  if (lower.includes("click") || lower.includes("drag")) return "click";
  return "move";
};

export const useComputerViewportStore = create<ComputerViewportStoreState>()((set) => ({
  byThreadKey: {},
  setActiveTab: (ref, tab) =>
    set((state) => {
      const key = scopedThreadKey(ref);
      const current = currentOf(state.byThreadKey, key);
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [key]: { ...current, activeTab: tab, tabPinnedByUser: true },
        },
      };
    }),
  setControlModeLocal: (ref, mode) =>
    set((state) => {
      const key = scopedThreadKey(ref);
      const current = currentOf(state.byThreadKey, key);
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [key]: { ...current, controlMode: mode },
        },
      };
    }),
  applyEvent: (ref, event) => {
    let shouldAutoOpen = false;
    set((state) => {
      const key = scopedThreadKey(ref);
      const current = currentOf(state.byThreadKey, key);
      let next = current;

      switch (event.type) {
        case "started": {
          if (event.viewport === "browser") {
            next = {
              ...current,
              activeTab: current.tabPinnedByUser ? current.activeTab : "browser",
              browser: {
                ...current.browser,
                active: true,
                ...(event.url !== undefined ? { url: event.url } : {}),
                ...(event.title !== undefined ? { title: event.title } : {}),
              },
            };
          } else {
            if (!current.autoOpenedOnce) {
              shouldAutoOpen = true;
            }
            next = {
              ...current,
              autoOpenedOnce: true,
              activeTab: current.tabPinnedByUser ? current.activeTab : "desktop",
              desktop: {
                ...current.desktop,
                active: true,
                ...(event.streamURL !== undefined ? { streamURL: event.streamURL } : {}),
              },
            };
          }
          break;
        }
        case "navigated": {
          if (event.viewport === "browser") {
            next = {
              ...current,
              browser: {
                ...current.browser,
                active: true,
                url: event.url,
                ...(event.title !== undefined ? { title: event.title } : {}),
              },
            };
          }
          break;
        }
        case "action": {
          const lastAction: ComputerViewportAction = {
            action: event.action,
            ...(event.detail !== undefined ? { detail: event.detail } : {}),
            ...(event.x !== undefined ? { x: event.x } : {}),
            ...(event.y !== undefined ? { y: event.y } : {}),
          };
          if (event.viewport === "browser") {
            next = { ...current, browser: { ...current.browser, active: true, lastAction } };
          } else {
            const pointer =
              event.x !== undefined && event.y !== undefined
                ? {
                    x: event.x,
                    y: event.y,
                    phase: desktopPointerPhase(event.action),
                    sequence: (current.desktop.pointer?.sequence ?? 0) + 1,
                  }
                : current.desktop.pointer;
            next = {
              ...current,
              desktop: { ...current.desktop, active: true, lastAction, pointer },
            };
          }
          break;
        }
        case "frame": {
          if (event.viewport === "browser") {
            next = {
              ...current,
              browser: {
                ...current.browser,
                active: true,
                frameDataUrl: `data:${event.mimeType};base64,${event.data}`,
                frameWidth: event.width > 0 ? event.width : current.browser.frameWidth,
                frameHeight: event.height > 0 ? event.height : current.browser.frameHeight,
              },
            };
          }
          break;
        }
        case "stopped": {
          if (event.viewport === "browser") {
            next = {
              ...current,
              browser: { ...DEFAULT_THREAD_COMPUTER_STATE.browser },
            };
          } else {
            next = {
              ...current,
              desktop: { ...DEFAULT_THREAD_COMPUTER_STATE.desktop },
            };
          }
          break;
        }
        case "control": {
          next = {
            ...current,
            controlMode: event.mode,
          };
          break;
        }
      }

      if (next === current) return state;
      return {
        byThreadKey: {
          ...state.byThreadKey,
          [key]: next,
        },
      };
    });

    if (shouldAutoOpen) {
      useRightPanelStore.getState().openComputer(ref);
    }
  },
  resetThread: (ref) =>
    set((state) => {
      const key = scopedThreadKey(ref);
      if (!(key in state.byThreadKey)) return state;
      const { [key]: _removed, ...rest } = state.byThreadKey;
      return { byThreadKey: rest };
    }),
}));

export function selectThreadComputerViewport(
  byThreadKey: Readonly<Record<string, ThreadComputerViewportState>>,
  ref: ScopedThreadRef | null,
): ThreadComputerViewportState {
  if (!ref) return DEFAULT_THREAD_COMPUTER_STATE;
  return byThreadKey[scopedThreadKey(ref)] ?? DEFAULT_THREAD_COMPUTER_STATE;
}
