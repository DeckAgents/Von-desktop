import { thrownErrorMessage } from "@deckcode/client-runtime/errors";
import { scopeProjectRef, scopeThreadRef } from "@deckcode/client-runtime/environment";
import { selectProjectGroupingSettings } from "@deckcode/client-runtime/state/project-grouping";
import { planProjectRemoval } from "@deckcode/client-runtime/state/projects";
import { mapAtomCommandResult, settlePromise } from "@deckcode/client-runtime/state/runtime";
import type { ContextMenuSource, ScopedProjectRef } from "@deckcode/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { readLocalApi } from "../localApi";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import {
  getSidebarProjectSettingsKey,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import { useProjects, useQuietThreadShells, waitForProjectRemoval } from "../state/entities";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { projectEnvironment } from "../state/projects";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useCopyToClipboard } from "./useCopyToClipboard";
import { checkProjectAccess, reportProjectFailure, useProjectPin } from "./useProjectGroupUpdate";
import { useClientSettings } from "./useSettings";
import { useStableCallback } from "./useStableCallback";

export interface ProjectContextMenuRequest {
  readonly group: SidebarProjectSnapshot;
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
  readonly projectRef?: ScopedProjectRef | undefined;
  readonly onNewThread: () => void;
  readonly onOpenSettings?: (() => void) | undefined;
}

type ProjectContextMenuAction =
  | "new-thread"
  | "project-settings"
  | "copy-path"
  | "pin"
  | "unpin"
  | "delete-project";

/** The right-click project menu shared by sidebar folders and project pickers. */
export function useProjectContextMenu() {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Failed to copy path"),
          description: thrownErrorMessage(error, m) ?? gt("An error occurred."),
        }),
      );
    },
  });

  return useStableCallback((request: ProjectContextMenuRequest) => {
    const api = readLocalApi();
    if (!api) return;
    const { group, position, source } = request;
    void (async () => {
      const clicked = await settlePromise(() =>
        api.contextMenu.show<ProjectContextMenuAction>(
          [
            { id: "new-thread", label: gt("New thread"), icon: "message-square-plus" },
            { id: "project-settings", label: gt("Project settings"), icon: "settings" },
            { id: "copy-path", label: gt("Copy path"), icon: "copy" },
            ...(canPinProjectGroup(group)
              ? [
                  group.pinned
                    ? { id: "unpin" as const, label: gt("Unpin project"), icon: "pin-off" }
                    : { id: "pin" as const, label: gt("Pin project"), icon: "pin" },
                ]
              : []),
            ...(!group.isScratch
              ? [
                  {
                    id: "delete-project" as const,
                    label: gt("Delete project"),
                    icon: "trash",
                    destructive: true,
                  },
                ]
              : []),
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure") return;
      switch (clicked.value) {
        case "new-thread":
          request.onNewThread();
          return;
        case "project-settings":
          if (request.onOpenSettings) {
            request.onOpenSettings();
          } else {
            void router.navigate({
              to: "/projects/$projectKey",
              params: {
                projectKey: getSidebarProjectSettingsKey(
                  group,
                  projectGroupingSettings,
                  projects,
                  request.projectRef,
                ),
              },
            });
          }
          return;
        case "copy-path":
          copyPathToClipboard(group.workspaceRoot, { path: group.workspaceRoot });
          return;
        case "pin":
        case "unpin":
          setProjectGroupPinned(group, clicked.value === "pin");
          return;
        case "delete-project": {
          const members = group.memberProjects;
          if (checkProjectAccess(members, gt("Failed to delete project"))) return;
          const { projectThreads, confirmationMessage } = planProjectRemoval(
            {
              members,
              groupMemberCount: members.length,
              hasOtherMembers: false,
              displayName: group.displayName,
              threads,
              unloadedThreadCount: readUnloadedThreadCount(members, threads),
            },
            m,
          );
          const confirmed = await settlePromise(() =>
            api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
          );
          if (confirmed._tag === "Failure" || !confirmed.value) return;
          if (checkProjectAccess(members, gt("Failed to delete project"))) return;
          const draftStore = useComposerDraftStore.getState();
          for (const member of members) {
            if (checkProjectAccess([member], gt("Failed to delete project"))) return;
            const memberThreads = projectThreads.filter(
              (thread) =>
                thread.environmentId === member.environmentId && thread.projectId === member.id,
            );
            const result = mapAtomCommandResult(
              await deleteProject({
                environmentId: member.environmentId,
                input: { projectId: member.id, force: true },
              }),
              () => undefined,
            );
            if (result._tag === "Failure") {
              reportProjectFailure(
                gt('Failed to delete "{title}"', { title: member.title }),
                result,
              );
              return;
            }
            const projectRef = scopeProjectRef(member.environmentId, member.id);
            await waitForProjectRemoval(projectRef);
            releaseProjectDraftUploads(
              projectRef,
              memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
            );
            const projectDraftThread = draftStore.getDraftThreadByProjectRef(projectRef);
            if (projectDraftThread) {
              draftStore.clearDraftThread(projectDraftThread.draftId);
            }
            draftStore.clearProjectDraftThreadId(projectRef);
          }
          return;
        }
      }
    })();
  });
}
