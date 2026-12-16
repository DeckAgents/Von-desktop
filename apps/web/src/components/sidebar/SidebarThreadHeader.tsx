import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { FileTextIcon, FolderPlusIcon, PlugIcon, SquarePenIcon } from "lucide-react";

import { resolveChatSideActionLabels } from "../../chat-side/mode/chatSideMode";
import { useChatSideMode } from "../../chat-side/mode/useChatSideMode";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "../ui/sidebar";

export interface SidebarThreadHeaderProps {
  onNewConversation: () => void;
  onNewProject: () => void;
  newProjectPending?: boolean;
  onNewNotebook?: () => void;
  newNotebookPending?: boolean;
}

export function SidebarThreadHeader({
  onNewConversation,
  onNewProject,
  newProjectPending = false,
  onNewNotebook,
  newNotebookPending = false,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const { mode } = useChatSideMode();
  const chatMode = mode === "chat";
  const actionLabels = resolveChatSideActionLabels(mode);

  const navigateTopRow = (to: "/customize" | "/artifacts") => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to });
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton type="button" onClick={onNewConversation}>
          <SquarePenIcon />
          <span>{gt(actionLabels.newThread)}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          disabled={chatMode ? newNotebookPending : newProjectPending}
          onClick={chatMode ? onNewNotebook : onNewProject}
        >
          <FolderPlusIcon />
          <span>{gt(actionLabels.newProject)}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          isActive={pathname === "/customize"}
          onClick={() => navigateTopRow("/customize")}
        >
          <PlugIcon className="rotate-45" />
          <span>{gt("Plugins")}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          isActive={pathname === "/artifacts"}
          onClick={() => navigateTopRow("/artifacts")}
        >
          <FileTextIcon />
          <span>{gt("Artifacts")}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
