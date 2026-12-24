import { scopeThreadRef, scopedThreadKey } from "@deckcode/client-runtime/environment";
import { thrownErrorMessage } from "@deckcode/client-runtime/errors";
import type { EnvironmentThreadShell } from "@deckcode/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@deckcode/client-runtime/state/runtime";
import type { EnvironmentProject } from "@deckcode/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@deckcode/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { contextMenuSourceOf } from "../../utils/contextMenuSource";
import { m } from "../../i18n/messages";
import { readLocalApi } from "../../localApi";
import { cn } from "~/lib/utils";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useDocumentPanelStore } from "../panel/documentPanelStore";
import {
  DEFAULT_CHAT_LIST_FILTER_STATE,
  applyChatListFilterOption,
  collectChatScheduleMatches,
  filterAndSortChatThreads,
  resolveChatRowTitle,
  selectChatModeThreads,
  type ChatListFilterState,
} from "./chatList.logic";
import { ChatListFilterMenu } from "./ChatListFilterMenu";
import { ChatRowMenu } from "./ChatRowMenu";

const chatScheduledTasksListAtom = environmentAtomList(
  "web-chat-list-scheduled-tasks",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

const chatDocumentsListAtom = environmentAtomList("web-chat-list-documents", (environmentId) =>
  serverEnvironment.chatDocumentsList({ environmentId, input: {} }),
);

export interface ChatsListProps {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly activeThreadKey: string | null;
  readonly renamingThreadKey: string | null;
  readonly renamingTitle: string;
  readonly onSelectThread: (threadRef: ScopedThreadRef) => void;
  readonly onStartRename: (threadRef: ScopedThreadRef, title: string) => void;
  readonly onRenameTitleChange: (title: string) => void;
  readonly onCommitRename: (threadRef: ScopedThreadRef, title: string) => void;
  readonly onCancelRename: () => void;
  readonly onDeleteThread: (threadRef: ScopedThreadRef) => Promise<unknown>;
}

export function ChatsList({
  projects,
  threads,
  delegatedUnderParent,
  activeThreadKey,
  renamingThreadKey,
  renamingTitle,
  onSelectThread,
  onStartRename,
  onRenameTitleChange,
  onCommitRename,
  onCancelRename,
  onDeleteThread,
}: ChatsListProps) {
  const gt = useGT();
  const [filterState, setFilterState] = useState<ChatListFilterState>(
    DEFAULT_CHAT_LIST_FILTER_STATE,
  );
  const renameSettledRef = useRef(false);
  const connectedIds = useConnectedEnvironmentIds();
  const activeScheduleEnvIds = filterState.onlyWithFilesOrSchedules ? connectedIds : [];
  const scheduledTaskQueries = useAtomValue(
    chatScheduledTasksListAtom(environmentIdsKey(activeScheduleEnvIds)),
  );
  const chatDocumentQueries = useAtomValue(
    chatDocumentsListAtom(environmentIdsKey(activeScheduleEnvIds)),
  );
  const documentsByThreadKey = useDocumentPanelStore((state) => state.documents);

  const threadKeysWithFiles = new Set<string>();
  for (const [threadKey, docs] of Object.entries(documentsByThreadKey)) {
    if (Object.keys(docs).length > 0) {
      threadKeysWithFiles.add(threadKey);
    }
  }
  activeScheduleEnvIds.forEach((environmentId, index) => {
    const query = chatDocumentQueries[index];
    const data = query === undefined ? null : AsyncResult.getOrElse(query, () => null);
    for (const doc of data?.documents ?? []) {
      threadKeysWithFiles.add(scopedThreadKey(scopeThreadRef(environmentId, doc.threadId)));
    }
  });

  const tasksByEnvironment = activeScheduleEnvIds.map((environmentId, index) => {
    const query = scheduledTaskQueries[index];
    const data = query === undefined ? null : AsyncResult.getOrElse(query, () => null);
    return {
      environmentId,
      tasks: data?.tasks ?? [],
    };
  });
  const { threadKeysWithSchedules, projectKeysWithSchedules } = collectChatScheduleMatches({
    tasksByEnvironment,
    projects,
  });

  const chatThreads = selectChatModeThreads({
    threads,
    projects,
    delegatedUnderParent,
    getThreadKey: (thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
  });
  const visibleChats = filterAndSortChatThreads({
    threads: chatThreads,
    filterState,
    threadKeysWithFiles,
    threadKeysWithSchedules,
    projectKeysWithSchedules,
    getThreadKey: (thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
  });

  const confirmAndDeleteChat = async (thread: EnvironmentThreadShell) => {
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add({
        type: "error",
        title: gt("Chat action unavailable"),
        description: gt("This connection cannot change this chat."),
      });
      return;
    }
    const title = resolveChatRowTitle(thread.title);
    const confirmationMessage = [
      gt('Delete chat "{title}"?', { title }),
      gt("This removes the chat only. Any files stay on disk."),
    ].join("\n");
    const api = readLocalApi();
    if (api) {
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    } else if (!window.confirm(confirmationMessage)) {
      return;
    }
    const result = (await onDeleteThread(threadRef)) as
      | { readonly _tag: "Failure"; readonly cause?: unknown }
      | { readonly _tag: "Success" }
      | undefined;
    if (result && result._tag === "Failure" && !isAtomCommandInterrupted(result as never)) {
      const error = squashAtomCommandFailure(result as never);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Failed to delete chat"),
          description: thrownErrorMessage(error, m) ?? gt("An error occurred."),
        }),
      );
    }
  };

  const handleRowContextMenu = (event: ReactMouseEvent, thread: EnvironmentThreadShell) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    const canOperate = readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
    void settlePromise(() =>
      api.contextMenu.show(
        [
          { id: "rename", label: gt("Rename"), icon: "pencil", disabled: !canOperate },
          {
            id: "delete",
            label: gt("Delete"),
            icon: "trash",
            destructive: true,
            disabled: !canOperate,
          },
        ],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      ),
    ).then((clicked) => {
      if (clicked._tag === "Failure" || clicked.value === null) return;
      if (clicked.value === "rename") {
        renameSettledRef.current = false;
        onStartRename(threadRef, thread.title);
      } else if (clicked.value === "delete") {
        void confirmAndDeleteChat(thread);
      }
    });
  };

  const handleRenameKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>,
    threadRef: ScopedThreadRef,
  ) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renameSettledRef.current = true;
      onCommitRename(threadRef, event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameSettledRef.current = true;
      onCancelRename();
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-7 items-center gap-2 px-2">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-muted-foreground">
            <T>Chats</T>
          </span>
          <ChatListFilterMenu
            state={filterState}
            onSelectOption={(option) =>
              setFilterState((current) => applyChatListFilterOption(current, option))
            }
          />
        </div>

        {visibleChats.length === 0 ? (
          <div className="px-2 py-4 text-xs text-muted-foreground/60">
            {filterState.onlyWithFilesOrSchedules ? <T>No matching chats</T> : <T>No chats yet</T>}
          </div>
        ) : (
          <ul className="flex flex-col gap-px">
            {visibleChats.map((thread) => {
              const threadRef = scopeThreadRef(thread.environmentId, thread.id);
              const threadKey = scopedThreadKey(threadRef);
              const isActive = activeThreadKey === threadKey;
              const isRenaming = renamingThreadKey === threadKey;
              const title = resolveChatRowTitle(thread.title);

              if (isRenaming) {
                return (
                  <li key={threadKey} className="list-none">
                    <div className="flex h-8 items-center rounded-md bg-sidebar-row-selected px-2">
                      <input
                        autoFocus
                        dir="auto"
                        aria-label={gt("Chat name")}
                        className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-sidebar-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
                        value={renamingTitle}
                        onChange={(event) => onRenameTitleChange(event.target.value)}
                        onKeyDown={(event) => handleRenameKeyDown(event, threadRef)}
                        onBlur={(event) => {
                          if (renameSettledRef.current) return;
                          renameSettledRef.current = true;
                          onCommitRename(threadRef, event.currentTarget.value);
                        }}
                      />
                    </div>
                  </li>
                );
              }

              return (
                <li key={threadKey} className="group/chat-row relative list-none">
                  <div
                    className={cn(
                      "flex h-8 w-full items-center gap-1 rounded-md pr-1 transition-colors",
                      isActive
                        ? "bg-sidebar-row-selected font-medium text-sidebar-foreground"
                        : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                    )}
                    onContextMenu={(event) => handleRowContextMenu(event, thread)}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectThread(threadRef)}
                      className="min-w-0 flex-1 cursor-pointer truncate px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      {title}
                    </button>
                    <ChatRowMenu
                      chatTitle={title}
                      onRename={() => {
                        renameSettledRef.current = false;
                        onStartRename(threadRef, thread.title);
                      }}
                      onDelete={() => {
                        void confirmAndDeleteChat(thread);
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
