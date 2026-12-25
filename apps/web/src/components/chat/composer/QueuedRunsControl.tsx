import { scopeThreadRef } from "@von/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@von/client-runtime/state/runtime";
import { deriveThreadQueueWorkflowState } from "@von/client-runtime/state/thread-workflows";
import { assistantCitationsToPlainText } from "@von/shared/assistantCitations";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@von/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@von/shared/composerInlineTokens";
import type {
  ChatAttachment as ContractChatAttachment,
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
} from "@von/contracts";
import {
  ArrowUpIcon,
  Clock3Icon,
  CornerDownRightIcon,
  ListEndIcon,
  PencilIcon,
  XIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { thrownErrorMessage } from "@von/client-runtime/errors";
import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";

import { threadEnvironment } from "../../../state/threads";
import { useQuietThreadProjection } from "../../../state/entities";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { ChatMessage } from "../../../types";
import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { m } from "../../../i18n/messages";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import type { TimestampFormat } from "@von/contracts/settings";
import type { ExpandedImagePreview } from "../media/ExpandedImagePreview";
import { ComposerBanner } from "./ComposerBanner";

export interface EditQueuedRunRequest {
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ContractChatAttachment>;
}

export interface QueuedRunsControlHandle {
  steerNext: (repeat: boolean) => boolean;
  editLatest: (repeat: boolean) => boolean;
}

function formatQueuedPreview(text: string): string {
  if (isAttachmentOnlyBootstrapPrompt(text)) return "";
  return assistantCitationsToPlainText(
    composerFileLinksToPlainText(
      replaceComposerContextReferences(text, (reference) => reference.label),
    ),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function QueuedRunsControl({
  ref,
  ...props
}: {
  readonly ref?: Ref<QueuedRunsControlHandle>;
  readonly steerShortcutLabel?: string | null;
  readonly editShortcutLabel?: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly optimisticMessages: ReadonlyArray<
    Pick<ChatMessage, "id" | "inputIntent" | "text" | "attachments">
  >;
  readonly editingRunId: RunId | null;
  readonly editBlockedReason: string | null;
  readonly onEditQueuedRun: (request: EditQueuedRunRequest) => void;
  readonly onCancelEdit: () => void;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projection = useQuietThreadProjection(
    scopeThreadRef(props.environmentId, props.threadId),
  )?.projection;
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun);
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue);
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun);
  const [minimized, setMinimized] = useState(false);
  const queueListId = useId();
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);
  const steerInFlightRef = useRef(false);

  const acknowledgedMessageIds = new Set((projection?.messages ?? []).map((message) => message.id));
  const workflow = projection ? deriveThreadQueueWorkflowState(projection, messages) : null;
  const queued = workflow?.queuedRuns ?? [];
  const activeRun = workflow?.activeRun ?? null;
  const canSendRun = (freshContext: boolean) =>
    workflow?.canSendNow === true ||
    (workflow?.canPromoteToSteer === true &&
      (!freshContext || workflow.promoteSkipsCompaction === true));

  const optimisticQueued = props.optimisticMessages.filter(
    (message) => message.inputIntent === "queued_turn" && !acknowledgedMessageIds.has(message.id),
  );

  const items = [
    ...queued.map(({ run, text, attachments, context }, serverIndex) => ({
      key: run.id,
      runId: run.id,
      messageId: run.userMessageId,
      freshContext: run.freshContext === true,
      serverIndex,
      text,
      editable: context?.guest === undefined,
      attachments,
      attachmentCount: attachments.length,
      pending: false,
    })),
    ...optimisticQueued.map((message) => ({
      key: message.id,
      runId: null,
      messageId: null,
      freshContext: false,
      serverIndex: null,
      text: message.text,
      editable: true,
      attachments: [] as ReadonlyArray<ContractChatAttachment>,
      attachmentCount: message.attachments?.length ?? 0,
      pending: true,
    })),
  ];

  const sendQueuedMessage = async (queuedRunId: RunId) => {
    const freshContext = queued.some(
      ({ run }) => run.id === queuedRunId && run.freshContext === true,
    );
    if (!canSendRun(freshContext) || steerInFlightRef.current) return;
    steerInFlightRef.current = true;
    setBusyRunId(queuedRunId);
    const result = workflow?.canSendNow
      ? await resume({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, runId: queuedRunId },
        })
      : activeRun !== null
        ? await promote({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, queuedRunId, targetRunId: activeRun.id },
          })
        : null;
    steerInFlightRef.current = false;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: m(msg("Could not send queued message")),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : m(msg("An error occurred.")),
      });
    }
  };

  useImperativeHandle(ref, () => ({
    steerNext(repeat) {
      const next = queued[0];
      if (!next || !canSendRun(next.run.freshContext === true)) return false;
      if (!repeat && busyRunId === null) void sendQueuedMessage(next.run.id);
      return true;
    },
    editLatest(repeat) {
      const latest = queued.at(-1);
      if (
        !latest ||
        latest.context?.guest !== undefined ||
        props.editingRunId !== null ||
        props.editBlockedReason !== null ||
        busyRunId !== null
      ) {
        return false;
      }
      if (!repeat) {
        setMinimized(false);
        props.onEditQueuedRun({
          runId: latest.run.id,
          messageId: latest.run.userMessageId,
          text: latest.text,
          attachments: latest.attachments,
        });
      }
      return true;
    },
  }));

  if (items.length === 0) return null;

  const remove = async (runId: RunId) => {
    setBusyRunId(runId);
    await cancel({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId },
    });
    setBusyRunId(null);
  };

  const firstPreview = formatQueuedPreview(items[0]?.text ?? "");

  return (
    <ComposerBanner.Attachment
      aria-label={gt(
        "{count, plural, one {{count} queued message} other {{count} queued messages}}",
        { count: items.length },
      )}
      data-thread-queue="true"
    >
      <span className="sr-only" aria-live="polite">
        {gt("{count, plural, one {{count} queued} other {{count} queued}}", {
          count: items.length,
        })}
      </span>
      <ComposerBanner.Root className="flex min-h-0 flex-col after:shrink-0">
        <ComposerBanner.Row
          render={<button type="button" />}
          aria-label={minimized ? gt("Expand queued prompts") : gt("Minimize queued prompts")}
          aria-expanded={!minimized}
          aria-controls={queueListId}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setMinimized((value) => !value)}
        >
          <ComposerBanner.Icon>
            <ListEndIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="text-foreground/90">
            {minimized && firstPreview
              ? gt("Queued · {preview}", { preview: firstPreview })
              : gt("Queued", { $context: "noun, queued prompt stack header" })}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <ComposerBanner.Count>{items.length}</ComposerBanner.Count>
            <ComposerBanner.ToggleIcon expanded={!minimized} />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {!minimized ? (
          <ComposerBanner.Scroll className="flex flex-col">
            <ComposerBanner.Children
              render={<ol role="list" id={queueListId} />}
              aria-label={gt("Queued prompts")}
            >
              {items.map((item, position) => {
                const previewText = formatQueuedPreview(item.text);
                const isEditing = item.runId !== null && item.runId === props.editingRunId;
                return (
                  <ComposerBanner.Row
                    render={<li />}
                    key={item.key}
                    aria-posinset={position + 1}
                    aria-setsize={items.length}
                    aria-current={isEditing ? "true" : undefined}
                    className="group/queued oc-row-group"
                  >
                    <ComposerBanner.Icon>
                      {item.pending ? (
                        <Clock3Icon className="text-muted-foreground/70" />
                      ) : isEditing ? (
                        <PencilIcon className="text-primary" />
                      ) : (
                        <CornerDownRightIcon className="text-muted-foreground/60" />
                      )}
                    </ComposerBanner.Icon>
                    <ComposerBanner.Content
                      className={cn(
                        "truncate",
                        isEditing ? "font-medium text-foreground" : "text-foreground/85",
                      )}
                    >
                      {previewText || gt("Attachment")}
                      {item.attachmentCount > 0 && previewText ? (
                        <span className="ms-1.5 text-muted-foreground tabular-nums">
                          +{item.attachmentCount}
                        </span>
                      ) : null}
                    </ComposerBanner.Content>
                    <ComposerBanner.Actions
                      className={cn("gap-0.5", !isEditing && "oc-hover-actions")}
                    >
                      {isEditing ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={gt("Cancel editing queued message")}
                          onClick={props.onCancelEdit}
                        >
                          <T>Cancel</T>
                        </Button>
                      ) : (
                        <>
                          {canSendRun(item.freshContext) ? (
                            <SharedTooltipTrigger
                              render={
                                <Button
                                  size="icon-xs"
                                  variant="ghost-muted"
                                  aria-label={gt("Send now")}
                                  disabled={item.runId === null || busyRunId !== null}
                                  onClick={() => {
                                    if (item.runId !== null) void sendQueuedMessage(item.runId);
                                  }}
                                />
                              }
                              label={
                                item.serverIndex === 0 && props.steerShortcutLabel
                                  ? gt("Send now ({shortcut})", {
                                      shortcut: props.steerShortcutLabel,
                                    })
                                  : gt("Send now")
                              }
                            >
                              <ArrowUpIcon />
                            </SharedTooltipTrigger>
                          ) : null}
                          <Tooltip>
                            <TooltipTrigger render={<span className="flex shrink-0" />}>
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={gt("Edit queued message")}
                                disabled={
                                  item.runId === null ||
                                  !item.editable ||
                                  busyRunId !== null ||
                                  props.editBlockedReason !== null
                                }
                                onClick={() => {
                                  if (item.runId !== null && item.messageId !== null) {
                                    props.onEditQueuedRun({
                                      runId: item.runId,
                                      messageId: item.messageId,
                                      text: item.text,
                                      attachments: item.attachments,
                                    });
                                  }
                                }}
                              >
                                <PencilIcon />
                              </Button>
                            </TooltipTrigger>
                            <TooltipPopup>{props.editBlockedReason ?? gt("Edit")}</TooltipPopup>
                          </Tooltip>
                          <SharedTooltipTrigger
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={gt("Remove queued message")}
                                disabled={item.runId === null || busyRunId !== null}
                                onClick={() => {
                                  if (item.runId !== null) void remove(item.runId);
                                }}
                              />
                            }
                            label={gt("Remove")}
                          >
                            <XIcon />
                          </SharedTooltipTrigger>
                        </>
                      )}
                    </ComposerBanner.Actions>
                  </ComposerBanner.Row>
                );
              })}
            </ComposerBanner.Children>
          </ComposerBanner.Scroll>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
