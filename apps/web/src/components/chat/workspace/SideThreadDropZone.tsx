import { scopedThreadKey } from "@deckcode/client-runtime/environment";
import type { ScopedThreadRef } from "@deckcode/contracts";
import { useGT } from "gt-react";
import { PanelRightOpenIcon } from "lucide-react";
import { useRef } from "react";

import { useRightPanelStore } from "../../../stores/rightPanelStore";
import { cn } from "../../../lib/utils";
import { toastManager } from "../../ui/toast";
import {
  threadContextDropTargetProps,
  useThreadContextDragGhost,
  useThreadContextDrop,
} from "./threadContextDrag";

/**
 * Right-edge drop zone shown while a chat is dragged out of the sidebar or command palette.
 * Dropping onto it opens the dragged chat(s) beside the current chat in the right panel.
 */
export function SideThreadDropZone(props: {
  readonly activeThreadRef: ScopedThreadRef;
  readonly rightPanelOpen: boolean;
}) {
  const ghost = useThreadContextDragGhost();
  if (ghost === null) return null;
  return (
    <SideThreadDropZoneActive
      activeThreadRef={props.activeThreadRef}
      rightPanelOpen={props.rightPanelOpen}
    />
  );
}

function SideThreadDropZoneActive(props: {
  readonly activeThreadRef: ScopedThreadRef;
  readonly rightPanelOpen: boolean;
}) {
  const { activeThreadRef, rightPanelOpen } = props;
  const gt = useGT();
  const dropZoneRef = useRef<HTMLDivElement>(null);

  useThreadContextDrop(
    dropZoneRef,
    activeThreadRef.environmentId,
    `${scopedThreadKey(activeThreadRef)}:side-drop`,
    (refs, isActive) => {
      if (!isActive() || refs.length === 0) return;
      let opened = 0;
      let differentEnvironment = 0;
      const store = useRightPanelStore.getState();
      for (const ref of refs) {
        if (ref.environmentId !== activeThreadRef.environmentId) {
          differentEnvironment += 1;
          continue;
        }
        if (ref.threadId === activeThreadRef.threadId) {
          continue;
        }
        store.openThread(activeThreadRef, ref.threadId);
        opened += 1;
      }
      if (opened === 0 && differentEnvironment > 0) {
        toastManager.add({
          type: "info",
          title: gt("Cannot open chat beside this one"),
          description: gt("Only chats from the same environment can be opened side by side."),
        });
      }
    },
  );

  return (
    <div
      ref={dropZoneRef}
      data-testid="side-thread-drop-zone"
      {...threadContextDropTargetProps()}
      className={cn(
        "group pointer-events-auto absolute inset-y-2 right-2 z-40 flex items-center justify-center rounded-xl border border-dashed border-primary/35 bg-background/55 backdrop-blur-xs transition-all duration-150",
        "data-[thread-context-over=true]:border-primary data-[thread-context-over=true]:bg-primary/10 data-[thread-context-over=true]:shadow-lg",
        rightPanelOpen ? "w-[min(45vw,28rem)]" : "w-36 sm:w-44",
      )}
    >
      <div className="pointer-events-none flex flex-col items-center gap-2 px-3 text-center text-xs font-medium text-muted-foreground transition-colors group-data-[thread-context-over=true]:text-primary">
        <span className="flex size-9 items-center justify-center rounded-full border border-border/70 bg-background/85 shadow-xs transition-transform group-data-[thread-context-over=true]:scale-105 group-data-[thread-context-over=true]:border-primary/50">
          <PanelRightOpenIcon className="size-4" />
        </span>
        <span>{rightPanelOpen ? gt("Drop to open tab") : gt("Drop to open beside")}</span>
      </div>
    </div>
  );
}
