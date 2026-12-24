import { scopeProjectRef } from "@von/client-runtime/environment";
import { parseNewThreadLink } from "@von/shared/promptLinksCopy";
import { useAtomValue } from "@effect/atom-react";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { T, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useChatSideMode } from "../chat-side/mode/useChatSideMode";
import { resolveNewChatTargetProject } from "../chat-side/notebooks/defaultChatContainer";
import { useEnsureDefaultChatContainer } from "../chat-side/notebooks/useEnsureDefaultChatContainer";
import { NewThreadLinkView } from "../components/promptLinks/NewThreadLinkView";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { allReachableShellsLiveAtom } from "../state/shell";

function NewChatLinkLanding({ prompt }: { readonly prompt?: string | undefined }) {
  const ready = useAtomValue(allReachableShellsLiveAtom);
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { activeDraftThread, activeThread, handleNewThread } = useHandleNewThread();
  const ensureDefaultChatContainer = useEnsureDefaultChatContainer();
  const startedRef = useRef(false);
  const [failed, setFailed] = useState(false);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- opens a new chat link in the current notebook or default Chats container once shells are live
  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;
    const current = activeThread ?? activeDraftThread;
    const currentProject =
      current !== null
        ? (projects.find(
            (project) =>
              project.environmentId === current.environmentId && project.id === current.projectId,
          ) ?? null)
        : null;
    const target = resolveNewChatTargetProject({
      currentProject,
      projects,
      environmentId: primaryEnvironmentId,
    });
    void (async () => {
      const projectRef =
        target !== null
          ? scopeProjectRef(target.environmentId, target.id)
          : primaryEnvironmentId !== null
            ? await ensureDefaultChatContainer(primaryEnvironmentId, { silent: true })
            : null;
      if (projectRef === null) {
        setFailed(true);
        return;
      }
      const opened = await handleNewThread(projectRef, {
        replace: true,
        ...(prompt === undefined ? {} : { prompt }),
      }).catch(() => null);
      if (opened === null) setFailed(true);
    })();
  }, [
    activeDraftThread,
    activeThread,
    ensureDefaultChatContainer,
    handleNewThread,
    primaryEnvironmentId,
    projects,
    prompt,
    ready,
  ]);

  if (!failed) return null;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>Could not open a new chat</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Check your connection and try opening the link again.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

// The query is read raw: the router's own search parsing turns `prompt=123` into a number.
function NewThreadLinkRoute() {
  const search = useLocation({ select: (location) => location.searchStr });
  const resolve = useMessages();
  const { available, mode } = useChatSideMode();
  const parsed = parseNewThreadLink(search, resolve);
  if (!parsed.ok) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        <Empty className="flex-1">
          <EmptyHeader className="max-w-md">
            <EmptyTitle>
              <T>Could not open the link</T>
            </EmptyTitle>
            <EmptyDescription>{parsed.error}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </SidebarInset>
    );
  }
  if (
    available &&
    mode === "chat" &&
    parsed.value.kind === "new" &&
    parsed.value.repository === null
  ) {
    return <NewChatLinkLanding key={search} prompt={parsed.value.prompt?.text} />;
  }
  return <NewThreadLinkView key={search} link={parsed.value} />;
}

export const Route = createFileRoute("/_chat/new")({
  component: NewThreadLinkRoute,
});
