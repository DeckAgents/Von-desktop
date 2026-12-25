import { useRef, useState } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { thrownErrorMessage } from "@von/client-runtime/errors";
import { scopeProjectRef, scopeThreadRef } from "@von/client-runtime/environment";
import type { EnvironmentProject } from "@von/client-runtime/state/shell";
import {
  canCreateProjectInEnvironment,
  getAddProjectInitialQuery,
} from "@von/client-runtime/operations/projects";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
  isUnsupportedWindowsProjectPath,
  resolveProjectPathForDispatch,
} from "@von/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@von/client-runtime/state/runtime";
import { getLatestThreadForProject } from "@von/client-runtime/state/thread-sort";
import {
  AuthOrchestrationOperateScope,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type DesktopWslState,
  type EnvironmentId,
} from "@von/contracts";

import { openCommandPalette } from "../stores/commandPaletteBus";
import { isDesktopLocalConnectionTarget, desktopLocalBackendId } from "../connection/desktopLocal";
import { useDesktopLocalBootstraps } from "../connection/useDesktopLocalBootstraps";
import { m } from "../i18n/messages";
import { readLocalApi } from "../localApi";
import { type DraftId } from "../stores/composerDraftStore";
import { moveDraftToProject } from "../lib/moveDraftToProject";
import { newProjectId } from "../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { useProjects, useVisibleThreadShells, waitForProject } from "../state/entities";
import { projectEnvironment } from "../state/projects";
import { readEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../utils/threadRoutes";
import {
  applyWslEnvironmentConfiguration,
  parseWslUncPath,
  resolveProjectPickerTarget,
  resolveWslProjectSelection,
} from "../utils/wslPaths";
import { getEnvironmentBrowsePlatform } from "../components/command-palette/CommandPalette.logic";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useHandleNewThread } from "./useHandleNewThread";
import { useClientSettings } from "./useSettings";

/**
 * Opens the native OS folder picker to select a project folder and adds/opens it
 * in the active environment. Falls back to the Add Project command palette in
 * non-desktop browser contexts where `window.desktopBridge` is unavailable.
 */
export function useAddProjectFolder() {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const clientSettings = useClientSettings();
  const desktopLocalBootstraps = useDesktopLocalBootstraps();
  const { handleNewThread } = useHandleNewThread();
  const createProject = useAtomCommand(projectEnvironment.create, {
    label: "Create project",
    reportFailure: false,
  });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "Update project",
    reportFailure: false,
  });

  const [isPickingProjectFolder, setIsPickingProjectFolder] = useState(false);
  const pickingRef = useRef(false);

  const openProjectAfterAdd = async (input: {
    readonly projectRef: ReturnType<typeof scopeProjectRef>;
    readonly project: EnvironmentProject | null;
    readonly draftId: DraftId | null;
    readonly failureTitle: string;
  }) => {
    if (input.draftId !== null) {
      const project =
        input.project ?? (await waitForProject(input.projectRef, 3_000).catch(() => null));
      if (project && moveDraftToProject(input.draftId, project)) {
        await navigate({ to: "/draft/$draftId", params: { draftId: input.draftId } });
        return;
      }
    }
    const navigationResult = await settlePromise(() => handleNewThread(input.projectRef));
    if (navigationResult._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: input.failureTitle,
          description:
            thrownErrorMessage(squashAtomCommandFailure(navigationResult), m) ??
            gt("An error occurred."),
        }),
      );
    }
  };

  const addAndOpenProject = async (input: {
    readonly environmentId: EnvironmentId;
    readonly rawCwd: string;
    readonly platform: string;
    readonly draftId: DraftId | null;
  }) => {
    const environment = environments.find(
      (candidate) => candidate.environmentId === input.environmentId,
    );
    if (!canCreateProjectInEnvironment(environment?.connection.phase)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Environment unavailable"),
          description: environment
            ? gt("{environment} is not connected.", { environment: environment.label })
            : gt("The selected environment is not connected."),
        }),
      );
      return;
    }

    if (isUnsupportedWindowsProjectPath(input.rawCwd.trim(), input.platform)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Failed to add project"),
          description: gt("Windows-style paths are only supported on Windows."),
        }),
      );
      return;
    }

    const cwd = resolveProjectPathForDispatch(input.rawCwd, null);
    if (cwd.length === 0) return;

    const existing = findProjectByPath(
      projects.filter((project) => project.environmentId === input.environmentId),
      cwd,
    );
    if (existing) {
      if (existing.archivedAt != null) {
        const unarchiveResult = await updateProject({
          environmentId: existing.environmentId,
          input: { projectId: existing.id, archived: false },
        });
        if (unarchiveResult._tag === "Failure" && !isAtomCommandInterrupted(unarchiveResult)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt("Failed to unarchive project"),
              description:
                thrownErrorMessage(squashAtomCommandFailure(unarchiveResult), m) ??
                gt("An error occurred."),
            }),
          );
        }
      }

      if (input.draftId !== null) {
        await openProjectAfterAdd({
          projectRef: scopeProjectRef(existing.environmentId, existing.id),
          project: existing,
          draftId: input.draftId,
          failureTitle: gt("Failed to open project"),
        });
        return;
      }

      const latestThread = getLatestThreadForProject(
        threads.filter((thread) => thread.environmentId === existing.environmentId),
        existing.id,
        clientSettings.sidebarThreadSortOrder,
      );
      if (latestThread && latestThread.settledOverride !== "settled") {
        await navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(latestThread.environmentId, latestThread.id),
          ),
        });
      } else {
        const navigationResult = await settlePromise(() =>
          handleNewThread(scopeProjectRef(existing.environmentId, existing.id)),
        );
        if (navigationResult._tag === "Failure") {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt("Failed to open project"),
              description:
                thrownErrorMessage(squashAtomCommandFailure(navigationResult), m) ??
                gt("An error occurred."),
            }),
          );
        }
      }
      return;
    }

    if (!readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Cannot add project"),
          description: gt("This connection cannot add projects."),
        }),
      );
      return;
    }

    const projectId = newProjectId();
    const createResult = await createProject({
      environmentId: input.environmentId,
      input: {
        projectId,
        title: inferProjectTitleFromPath(cwd),
        workspaceRoot: cwd,
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: null,
      },
    });
    if (createResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(createResult)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Failed to add project"),
            description:
              thrownErrorMessage(squashAtomCommandFailure(createResult), m) ??
              gt("An error occurred."),
          }),
        );
      }
      return;
    }

    await openProjectAfterAdd({
      projectRef: scopeProjectRef(input.environmentId, projectId),
      project: null,
      draftId: input.draftId,
      failureTitle: gt("Failed to add project"),
    });
  };

  const pickAndAddProjectFolder = async (input?: { readonly draftId?: DraftId | null }) => {
    const draftId = input?.draftId ?? null;
    if (pickingRef.current) return;

    if (!window.desktopBridge) {
      openCommandPalette({ open: "add-project", ...(draftId ? { draftId } : {}) });
      return;
    }

    const targetEnvironment =
      environments.find(
        (env) =>
          env.environmentId === primaryEnvironmentId &&
          canCreateProjectInEnvironment(env.connection.phase),
      ) ??
      environments.find((env) => canCreateProjectInEnvironment(env.connection.phase)) ??
      null;

    if (!targetEnvironment) {
      openCommandPalette({ open: "add-project", ...(draftId ? { draftId } : {}) });
      return;
    }

    const targetEnvironmentId = targetEnvironment.environmentId;
    const targetPlatform = getEnvironmentBrowsePlatform(
      targetEnvironment.serverConfig?.environment.platform.os,
    );
    const initialPath = getAddProjectInitialQuery(
      targetEnvironment.serverConfig?.settings.addProjectBaseDirectory,
    );
    const desktopInstanceId =
      isDesktopLocalConnectionTarget(targetEnvironment.entry.target) &&
      targetEnvironment.displayUrl !== null
        ? (desktopLocalBootstraps.find(
            (bootstrap) => bootstrap.httpBaseUrl === targetEnvironment.displayUrl,
          )?.id ?? null)
        : null;

    pickingRef.current = true;
    setIsPickingProjectFolder(true);

    let pickedPath: string | null = null;
    let desktopWslState: DesktopWslState | null = null;
    try {
      desktopWslState =
        targetEnvironmentId === primaryEnvironmentId && targetPlatform === "Linux"
          ? ((await window.desktopBridge.getWslState().catch(() => null)) ?? null)
          : null;
      const pickerTargetEnvironmentId = resolveProjectPickerTarget({
        browseEnvironmentId: targetEnvironmentId,
        primaryEnvironmentId,
        desktopInstanceId,
        wslConfiguration: desktopWslState,
      });
      const pickerOptions = {
        ...(initialPath ? { initialPath } : {}),
        ...(pickerTargetEnvironmentId ? { targetEnvironmentId: pickerTargetEnvironmentId } : {}),
      };
      pickedPath =
        (await readLocalApi()?.dialogs.pickFolder(
          Object.keys(pickerOptions).length > 0 ? pickerOptions : undefined,
        )) ?? null;
    } catch {
      return;
    } finally {
      pickingRef.current = false;
      setIsPickingProjectFolder(false);
    }

    if (!pickedPath) return;

    if (parseWslUncPath(pickedPath)) {
      if (desktopWslState === null) {
        desktopWslState = (await window.desktopBridge.getWslState().catch(() => null)) ?? null;
      }
      let primaryRunningDistro: string | null = null;
      try {
        primaryRunningDistro =
          window.desktopBridge
            .getLocalEnvironmentBootstraps()
            .find((bootstrap) => bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID)?.runningDistro ??
          null;
      } catch {
        // Environment lookup falls back to no distro.
      }
      const selection = resolveWslProjectSelection(
        pickedPath,
        applyWslEnvironmentConfiguration(
          environments.flatMap((environment) => {
            const backendId = desktopLocalBackendId(environment.entry.target);
            if (!backendId) return [];
            const bootstrap = desktopLocalBootstraps.find(
              (candidate) => candidate.httpBaseUrl === environment.displayUrl,
            );
            return [
              {
                environmentId: environment.environmentId,
                backendId,
                runningDistro: bootstrap?.runningDistro ?? null,
              },
            ];
          }),
          primaryEnvironmentId,
          desktopWslState ?? null,
          primaryRunningDistro,
        ),
      );
      if (!selection) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Could not add WSL project"),
            description: gt("Start the matching WSL backend, then choose the folder again."),
          }),
        );
        return;
      }
      await addAndOpenProject({
        environmentId: selection.environmentId,
        rawCwd: selection.linuxPath,
        platform: "Linux",
        draftId,
      });
      return;
    }

    await addAndOpenProject({
      environmentId: targetEnvironmentId,
      rawCwd: pickedPath,
      platform: targetPlatform,
      draftId,
    });
  };

  return {
    isPickingProjectFolder,
    pickAndAddProjectFolder,
  };
}
