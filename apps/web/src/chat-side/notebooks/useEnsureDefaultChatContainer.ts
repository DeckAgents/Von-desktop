import { scopeProjectRef } from "@von/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@von/client-runtime/state/runtime";
import { type EnvironmentId, type ScopedProjectRef } from "@von/contracts";
import { msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { m } from "../../i18n/messages";
import { readProjects, waitForProject } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { findDefaultChatContainer } from "./defaultChatContainer";

const inflightByEnvironment = new Map<EnvironmentId, Promise<ScopedProjectRef | null>>();

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : m(msg("An error occurred."));
}

/**
 * Lazily ensures the environment's default `Chats` container exists and is loaded in the client
 * store. Concurrent callers for the same environment share one in-flight request.
 */
export function useEnsureDefaultChatContainer() {
  const ensureDefaultChat = useAtomCommand(projectEnvironment.ensureDefaultChat, {
    reportFailure: false,
  });

  return (
    environmentId: EnvironmentId,
    options?: { readonly silent?: boolean },
  ): Promise<ScopedProjectRef | null> => {
    const existing = findDefaultChatContainer(readProjects(), environmentId);
    if (existing !== null) {
      return Promise.resolve(scopeProjectRef(existing.environmentId, existing.id));
    }
    const inflight = inflightByEnvironment.get(environmentId);
    if (inflight !== undefined) return inflight;

    const promise = (async (): Promise<ScopedProjectRef | null> => {
      // Re-check after entering async boundary in case a snapshot arrived concurrently.
      const fresh = findDefaultChatContainer(readProjects(), environmentId);
      if (fresh !== null) {
        return scopeProjectRef(fresh.environmentId, fresh.id);
      }
      const result = await ensureDefaultChat({
        environmentId,
        input: {},
      });
      if (result._tag === "Failure") {
        if (!options?.silent && !isAtomCommandInterrupted(result)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: m(msg("Could not start a chat")),
              description: errorMessage(squashAtomCommandFailure(result)),
            }),
          );
        }
        return null;
      }
      const projectRef = scopeProjectRef(environmentId, result.value.projectId);
      await waitForProject(projectRef, 10_000).catch(() => null);
      return projectRef;
    })().finally(() => {
      if (inflightByEnvironment.get(environmentId) === promise) {
        inflightByEnvironment.delete(environmentId);
      }
    });

    inflightByEnvironment.set(environmentId, promise);
    return promise;
  };
}
