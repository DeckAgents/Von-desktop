import type { DesktopTrayRecentItem, EnvironmentId, ThreadId } from "@von/contracts";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { chatSideModeStore } from "../../chat-side/mode/chatSideMode";
import { useProjects, useVisibleThreadShells } from "../../state/entities";

export function DesktopTrayCoordinator() {
  const router = useRouter();
  const projects = useProjects();
  const threads = useVisibleThreadShells();

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- subscribes to desktop tray menu commands while mounted
  useEffect(() => {
    const onTrayCommand = window.desktopBridge?.onTrayCommand;
    if (!onTrayCommand) return;
    return onTrayCommand((command) => {
      if (command.type === "new-chat") {
        chatSideModeStore.set("chat");
        void router.navigate({ to: "/" });
        return;
      }
      if (command.type === "new-conversation") {
        chatSideModeStore.set("code");
        void router.navigate({ to: "/" });
        return;
      }
      chatSideModeStore.set(command.mode);
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: command.environmentId as EnvironmentId,
          threadId: command.threadId as ThreadId,
        },
      });
    });
  }, [router]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- syncs recent threads to the native OS tray menu
  useEffect(() => {
    const setTrayRecentItems = window.desktopBridge?.setTrayRecentItems;
    if (!setTrayRecentItems) return;
    const projectKindByKey = new Map(
      projects.map((project) => [`${project.environmentId}:${project.id}`, project.kind]),
    );
    const recentItems: DesktopTrayRecentItem[] = [...threads]
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, 5)
      .map((thread) => {
        const kind = projectKindByKey.get(`${thread.environmentId}:${thread.projectId}`);
        return {
          title: thread.title,
          mode: kind === "chat" ? "chat" : "code",
          environmentId: thread.environmentId,
          threadId: thread.id,
        };
      });
    void setTrayRecentItems(recentItems).catch(() => undefined);
  }, [projects, threads]);

  return null;
}
