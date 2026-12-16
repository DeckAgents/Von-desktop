import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  FileTextIcon,
  FolderPlusIcon,
  InboxIcon,
  PlugIcon,
  SquarePenIcon,
} from "lucide-react";

import { resolveChatSideActionLabels } from "../../chat-side/mode/chatSideMode";
import { useChatSideMode } from "../../chat-side/mode/useChatSideMode";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { reviewInboxList } from "../review/reviewInboxState";
import { Badge } from "../ui/badge";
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
  const messages = useMessages();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const { mode } = useChatSideMode();
  const chatMode = mode === "chat";
  const actionLabels = resolveChatSideActionLabels(mode);
  const primaryEnvironment = usePrimaryEnvironment();
  const connectedEnvId =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;
  const reviewQuery = useEnvironmentQuery(
    connectedEnvId ? reviewInboxList({ environmentId: connectedEnvId, input: {} }) : null,
    messages,
  );
  const waitingCount = reviewQuery.data?.waitingCount ?? 0;

  const navigateTopRow = (to: "/review" | "/customize" | "/artifacts") => {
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
          isActive={pathname === "/review"}
          onClick={() => navigateTopRow("/review")}
        >
          <InboxIcon />
          <span className="flex-1">{gt("Needs you")}</span>
          <Badge variant="secondary" className="ml-auto" aria-hidden="true">
            {waitingCount}
          </Badge>
          <span className="sr-only" aria-live="polite">
            {gt("{count} items waiting for review", { count: waitingCount })}
          </span>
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
