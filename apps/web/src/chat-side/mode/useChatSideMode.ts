import { useSyncExternalStore } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { ChatSideMode } from "@von/contracts";

import { primaryServerConfigAtom } from "../../state/server";
import { chatSideModeStore, resolveChatSideAvailable } from "./chatSideMode";

export function useChatSideMode() {
  const config = useAtomValue(primaryServerConfigAtom);
  const preferredMode = useSyncExternalStore(
    chatSideModeStore.subscribe,
    chatSideModeStore.get,
    chatSideModeStore.get,
  );
  const available = resolveChatSideAvailable(config);
  const mode: ChatSideMode = available ? preferredMode : "code";
  const setMode = (next: ChatSideMode) => {
    chatSideModeStore.set(next);
  };
  return { available, mode, preferredMode, setMode };
}
