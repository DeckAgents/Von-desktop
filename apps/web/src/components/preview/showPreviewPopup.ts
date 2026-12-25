import type { ScopedThreadRef } from "@von/contracts";

import {
  browserMiniPlayerSource,
  usePreviewMiniPlayerStore,
} from "~/stores/previewMiniPlayerStore";
import { whenPreviewTabKnown } from "~/stores/previewStateStore";
import { useRightPanelStore } from "~/stores/rightPanelStore";

export function showPreviewPopup(
  threadRef: ScopedThreadRef,
  popupTabId: string,
  from: "panel" | "floating",
): void {
  whenPreviewTabKnown(threadRef, popupTabId, () => {
    if (from === "floating") {
      usePreviewMiniPlayerStore.getState().open(threadRef, browserMiniPlayerSource(popupTabId));
    } else {
      useRightPanelStore.getState().openBrowser(threadRef, popupTabId);
    }
  });
}
