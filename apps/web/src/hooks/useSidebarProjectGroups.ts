import { isScratchProject } from "@deckcode/client-runtime/state/projects";
import { useMessages } from "gt-react";

import { orderItemsByPreferredIds, sortSidebarV2ProjectGroups } from "../components/sidebar/Sidebar.logic";
import {
  getProjectOrderKey,
  selectProjectGroupingSettings,
} from "@deckcode/client-runtime/state/project-grouping";
import { buildSidebarProjectSnapshots } from "../utils/sidebarProjectGrouping";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../state/environments";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../state/entities";
import { legacyProjectCwdPreferenceKey, useUiStateStore } from "../stores/uiStateStore";
import { filterChatSideProjects } from "../chat-side/mode/chatSideMode";
import { useChatSideMode } from "../chat-side/mode/useChatSideMode";
import { isDefaultChatContainer } from "../chat-side/notebooks/defaultChatContainer";
import { useScratchProject } from "./useScratchProject";
import { useClientSettings } from "./useSettings";

export function useSidebarProjectGroups() {
  const projects = useProjects();
  const { available, mode } = useChatSideMode();
  const showNotebooks = available && mode === "chat";
  const { scratchWorkspaceRootFor } = useScratchProject();
  // A notebook is a project with kind "chat"; scratch projects hold no-project chats in both modes.
  // The default Chats container is never listed as a notebook.
  const visibleProjects = showNotebooks
    ? projects.filter(
        (project) =>
          (project.kind === "chat" && !isDefaultChatContainer(project)) ||
          isScratchProject(project, scratchWorkspaceRootFor(project.environmentId)),
      )
    : filterChatSideProjects(projects, false);
  // Activity order lags a running thread's streaming ticks until its next
  // real change; reading every tick re-rendered the whole sidebar with it.
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const sortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const environments = useEnvironmentIdentities();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const resolve = useMessages();
  const orderedProjects = orderItemsByPreferredIds({
    items: visibleProjects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const labels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const unsortedGroups = buildSidebarProjectSnapshots(
    {
      projects: sortOrder === "manual" ? orderedProjects : visibleProjects,
      groupScratchProjects: true,
      settings: groupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) => labels.get(environmentId) ?? null,
    },
    resolve,
  );
  return sortSidebarV2ProjectGroups(unsortedGroups, threads, sortOrder, delegatedUnderParent);
}
