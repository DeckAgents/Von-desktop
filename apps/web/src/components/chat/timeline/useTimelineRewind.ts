import { useRef, useState } from "react";
import { msg } from "gt-react";
import { thrownErrorMessage } from "@von/client-runtime/errors";
import { m } from "~/i18n/messages";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { recallComposerMessage } from "../composer/composerPromptHistory";
import {
  createSessionRevertMachine,
  shouldRestoreDraftOnRollback,
  stepSessionRevert,
  type SessionRevertMachine,
} from "./sessionRevertMachine";
import type { EnvironmentThreadShell, ThreadStructure } from "@von/client-runtime/state/shell";
import type { ComposerThreadTarget } from "../../../stores/composerDraftStore";
import type { ComposerHandleRef } from "../../../composer/composerHandleContext";
import type { SessionPhase } from "../../../types";
import { useStableCallback } from "../../../hooks/useStableCallback";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  type EnvironmentId,
  type MessageId,
  type ScopedThreadRef,
  type ThreadId,
  type RunId,
} from "@von/contracts";
import { scopeThreadRef } from "@von/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@von/client-runtime/state/runtime";
import { readLocalApi } from "../../../localApi";
import { findRevertCheckpoint } from "../../../utils/session-logic";
import { type ChatMessage } from "../../../types";
import { newThreadId, randomUUID } from "~/lib/utils";
import { buildThreadRouteParams } from "../../../utils/threadRoutes";
import { useComposerDraftStore } from "../../../stores/composerDraftStore";
import { threadEnvironment } from "../../../state/threads";
import { waitForThreadShell } from "../../../state/entities";
import { readEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { makeThreadErrorSetter } from "../ChatView.logic";
interface TimelineRewindInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly serverProjection: ThreadStructure | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly timelineMessages: ReadonlyArray<ChatMessage>;
  readonly phase: SessionPhase;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly supportsConversationRollback: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly activeEnvironmentUnavailableLabel: string | null;
  readonly promptRef: { current: string };
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
}

/**
 * Going back in a thread's timeline: reverting to an earlier turn (restoring that message into
 * the composer) and forking a new thread from a run.
 */
export function useTimelineRewind(input: TimelineRewindInput) {
  const {
    environmentId,
    routeThreadRef: _routeThreadRef,
    routeThreadKey,
    currentRouteThreadKeyRef,
    serverProjection,
    activeThread,
    timelineMessages,
    phase,
    isSendBusy,
    isRevertingCheckpoint,
    supportsConversationRollback,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableLabel,
    promptRef,
    composerRef,
    composerDraftTarget,
    setThreadError,
  } = input;
  const navigate = useNavigate();
  const [exitingMessageIds, setExitingMessageIds] = useState<ReadonlySet<MessageId>>(
    () => new Set(),
  );
  const revertMachineRef = useRef<SessionRevertMachine<string>>(createSessionRevertMachine());
  const latestUserMessageId = (() => {
    for (let i = timelineMessages.length - 1; i >= 0; i -= 1) {
      const candidate = timelineMessages[i];
      if (candidate?.role === "user") return candidate.id;
    }
    return null;
  })();
  const revertThreadCheckpoint = useOrchestrationCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });
  const forkThreadFromRun = useAtomCommand(threadEnvironment.forkFromRun, {
    reportFailure: false,
  });

  const onRevertToTurnCount = async (
    turnCount: number,
    messageId: MessageId,
    restoreFiles?: boolean,
  ) => {
    const localApi = readLocalApi();
    if (
      !localApi ||
      !activeThread ||
      isRevertingCheckpoint ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const message = timelineMessages.find((message) => message.id === messageId);
    if (!message || message.role !== "user") return;

    if (!supportsConversationRollback) {
      setThreadError(
        activeThread.id,
        m(
          msg(
            "This provider does not support reverting conversation history. Start a new thread instead.",
          ),
        ),
      );
      return;
    }
    if (activeEnvironmentUnavailable && activeEnvironmentUnavailableLabel) {
      setThreadError(
        activeThread.id,
        m(
          msg("Reconnect {environment} before reverting checkpoints.", {
            environment: activeEnvironmentUnavailableLabel,
          }),
        ),
      );
      return;
    }
    if (phase === "running" || isSendBusy) {
      setThreadError(
        activeThread.id,
        m(msg("Interrupt the current turn before reverting checkpoints.")),
      );
      return;
    }
    const shouldRestoreFiles = restoreFiles ?? false;
    const messageIndex = timelineMessages.findIndex((candidate) => candidate.id === messageId);
    const idsToExit = new Set<MessageId>();
    if (messageIndex >= 0) {
      for (let i = messageIndex; i < timelineMessages.length; i += 1) {
        const entry = timelineMessages[i];
        if (entry) idsToExit.add(entry.id);
      }
    }

    const draftStore = useComposerDraftStore.getState();
    const priorPrompt = draftStore.getComposerDraft(composerDraftTarget)?.prompt ?? "";
    const { prompt: recalledPrompt } = recallComposerMessage(message);
    const optimisticPrompt =
      recalledPrompt.length === 0
        ? priorPrompt
        : priorPrompt.length > 0
          ? `${priorPrompt}\n\n${recalledPrompt}`
          : recalledPrompt;

    // Instant 0ms revert: hide text immediately, restore prompt into composer,
    // and drop AI context in the background with restoreFiles=false (no file/git work).
    const started = stepSessionRevert(revertMachineRef.current, {
      type: "requested",
      operation: {
        kind: "rewind",
        messageId,
        prior: null,
        draft: priorPrompt,
        restored: optimisticPrompt,
        rollback: {
          revert: null,
          draft: priorPrompt,
          left: optimisticPrompt,
          toastId: null,
        },
      },
      now: Date.now(),
    });
    revertMachineRef.current = started.machine;
    const attempt = started.machine.state.kind === "running" ? started.machine.state.attempt : 0;

    setExitingMessageIds((prev) => {
      const next = new Set(prev);
      for (const id of idsToExit) next.add(id);
      return next;
    });
    setThreadError(activeThread.id, null);

    // Restore prompt + mentions synchronously with zero wait on attachments or server ack.
    const { mentions } = recallComposerMessage(message);
    draftStore.setPrompt(composerDraftTarget, optimisticPrompt);
    draftStore.addThreadContexts(composerDraftTarget, mentions.threadContexts, {
      appendReference: false,
    });
    draftStore.addEnvironmentContexts(composerDraftTarget, mentions.environmentContexts, {
      appendReference: false,
    });
    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      promptRef.current = optimisticPrompt;
      composerRef.current?.resetCursorState({
        prompt: optimisticPrompt,
        cursor: optimisticPrompt.length,
      });
      requestAnimationFrame(() => {
        if (currentRouteThreadKeyRef.current === routeThreadKey) composerRef.current?.focusAtEnd();
      });
    }

    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: m(msg("Reverted")),
        description: shouldRestoreFiles
          ? m(msg("Prompt restored to composer and file edits rewound."))
          : m(msg("Prompt restored. Your files were kept.")),
        timeout: 2800,
      }),
    );

    const checkpoint = findRevertCheckpoint(serverProjection, turnCount);
    const commandId = CommandId.make(randomUUID());
    void revertThreadCheckpoint({
      environmentId,
      input: {
        commandId,
        threadId: activeThread.id,
        turnCount,
        restoreFiles: shouldRestoreFiles,
        ...(checkpoint === undefined
          ? {}
          : { checkpointId: checkpoint.id, scopeId: checkpoint.scopeId }),
      },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          const errorMsg =
            thrownErrorMessage(error, m) ?? m(msg("Failed to remove message from AI context."));
          const failed = stepSessionRevert(revertMachineRef.current, {
            type: "failed",
            attempt,
            why: errorMsg,
            now: Date.now(),
          });
          revertMachineRef.current = failed.machine;
          setExitingMessageIds((prev) => {
            const next = new Set(prev);
            for (const id of idsToExit) next.delete(id);
            return next;
          });
          const currentPrompt =
            useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.prompt ?? "";
          if (
            currentRouteThreadKeyRef.current === routeThreadKey &&
            shouldRestoreDraftOnRollback(currentPrompt, optimisticPrompt)
          ) {
            promptRef.current = priorPrompt;
            useComposerDraftStore.getState().setPrompt(composerDraftTarget, priorPrompt);
            composerRef.current?.resetCursorState({
              prompt: priorPrompt,
              cursor: priorPrompt.length,
            });
          }
          setThreadError(activeThread.id, errorMsg);
          return;
        }
        const succeeded = stepSessionRevert(revertMachineRef.current, {
          type: "succeeded",
          attempt,
        });
        revertMachineRef.current = succeeded.machine;
      })
      .catch((error: unknown) => {
        const errorMsg =
          error instanceof Error
            ? error.message
            : m(msg("Failed to remove message from AI context."));
        setExitingMessageIds((prev) => {
          const next = new Set(prev);
          for (const id of idsToExit) next.delete(id);
          return next;
        });
        setThreadError(activeThread.id, errorMsg);
      });
  };
  const onRevertToTurnCountStable = useStableCallback(onRevertToTurnCount);
  const onConfirmRevert = (turnCount: number, messageId: MessageId, restoreFiles: boolean) => {
    void onRevertToTurnCount(turnCount, messageId, restoreFiles);
  };
  const onConfirmRevertStable = useStableCallback(onConfirmRevert);

  const onForkFromRun = async (input: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => {
    if (!activeThread || activeEnvironmentUnavailable) return;
    const targetThreadId = newThreadId();
    const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
    const result = await forkThreadFromRun({
      environmentId,
      input: {
        sourceThreadId: input.sourceThreadId,
        targetThreadId,
        runId: input.runId,
        title: `${activeThread.title} fork`,
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          activeThread.id,
          thrownErrorMessage(error, m) ?? m(msg("Failed to fork this response.")),
        );
      }
      return;
    }
    const targetThreadReady = await waitForThreadShell(targetThreadRef);
    if (!targetThreadReady) {
      setThreadError(
        activeThread.id,
        m(
          msg(
            "The fork was created, but its thread data did not reach this client. Reconnect and try opening it from the sidebar.",
          ),
        ),
      );
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(targetThreadRef),
    });
  };
  const onForkFromRunStable = useStableCallback(onForkFromRun);
  const onRevertTimelineTurn = (
    targetTurnCount: number,
    messageId: MessageId,
    options?: { readonly restoreFiles?: boolean; readonly isLatestUser?: boolean },
  ) => {
    void onRevertToTurnCountStable(targetTurnCount, messageId, options?.restoreFiles ?? false);
  };
  const onRevertTimelineTurnStable = useStableCallback(onRevertTimelineTurn);
  return {
    exitingMessageIds,
    latestUserMessageId,
    onConfirmRevertStable,
    onForkFromRunStable,
    onRevertTimelineTurnStable,
  };
}
