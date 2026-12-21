import type {
  ChatAttachment,
  ModelSelection,
  OrchestrationV2Command,
  OrchestrationV2DispatchCommandResult,
  OrchestrationV2ForceStopThreadInput,
  OrchestrationV2ForceStopThreadResult,
  OrchestrationV2ThreadLaunchInput,
  OrchestrationV2ThreadLaunchResult,
  ProviderInteractionMode,
} from "@deckcode/contracts";
import * as Effect from "effect/Effect";

import type { VonRpcClientHooks } from "./client.ts";
import { vonTransportRpcError, vonUnsupportedRpcError } from "./errors.ts";
import { cancelVonForm, replyVonForm } from "./forms.ts";
import type {
  VonCompactSessionInput,
  VonForkSessionInput,
  VonHttpClient,
  VonInboxDelivery,
  VonModelRefInput,
  VonPromptFileInput,
  VonRevertStageInput,
  VonShellCommandInput,
  VonSlashCommandInput,
} from "./http.ts";
import { replyVonPermission } from "./permissions.ts";
import { toNonNegativeInt, toVonThreadId } from "./projection.ts";
import type { VonProjectCache } from "./shell.ts";
import { fetchThreadSnapshot } from "./thread.ts";
import type { VonSessionInfo, VonSessionRevert } from "./types.ts";

/**
 * Von's built-in default agent ID (`packages/core/src/agent.ts`).
 */
export const VON_DEFAULT_AGENT_ID = "build";
export const VON_PLAN_AGENT_ID = "plan";

/**
 * Map a desktop `ProviderInteractionMode` to the corresponding Von agent ID.
 */
export function mapInteractionModeToVonAgent(mode: ProviderInteractionMode): string {
  return mode === "plan" ? VON_PLAN_AGENT_ID : VON_DEFAULT_AGENT_ID;
}

/**
 * Parse a `ModelSelection` into Von's `{ id, providerID, variant? }` shape; returns
 * `undefined` for the generic `"von"` placeholder without a `/` so Von uses its default.
 */
export function parseVonModelRef(selection: ModelSelection): VonModelRefInput | undefined {
  const slashIndex = selection.model.indexOf("/");
  const variantOption = selection.options?.find((opt) => opt.id === "variant");
  const variant =
    typeof variantOption?.value === "string" && variantOption.value.length > 0
      ? variantOption.value
      : undefined;

  if (slashIndex > 0) {
    const providerID = selection.model.slice(0, slashIndex).trim();
    const id = selection.model.slice(slashIndex + 1).trim();
    if (providerID.length === 0 || id.length === 0) return undefined;
    return {
      providerID,
      id,
      ...(variant !== undefined ? { variant } : {}),
    };
  }

  const instanceId = String(selection.instanceId).trim();
  const id = selection.model.trim();
  if (id.length === 0 || instanceId.length === 0 || instanceId === "von") {
    return undefined;
  }
  return {
    providerID: instanceId,
    id,
    ...(variant !== undefined ? { variant } : {}),
  };
}

function mapAttachmentsToVonFiles(
  attachments: ReadonlyArray<ChatAttachment>,
): ReadonlyArray<VonPromptFileInput> | undefined {
  const files: Array<VonPromptFileInput> = [];
  for (const attachment of attachments) {
    const candidate = attachment as {
      readonly name?: string;
      readonly dataUrl?: string;
      readonly uri?: string;
      readonly url?: string;
      readonly mimeType?: string;
    };
    const uri = candidate.dataUrl ?? candidate.uri ?? candidate.url;
    if (typeof uri === "string" && uri.length > 0) {
      files.push({
        uri,
        ...(typeof candidate.name === "string" && candidate.name.length > 0
          ? { name: candidate.name }
          : {}),
      });
    }
  }
  return files.length > 0 ? files : undefined;
}

function resolveDirectoryFromCache(
  projectCache: VonProjectCache | undefined,
  projectId: string,
): string | undefined {
  if (!projectCache) return undefined;
  const project = projectCache.list().find((entry) => entry.id === projectId);
  return project?.canonical;
}

async function resolveProjectDirectory(
  http: Pick<VonHttpClient, "listProjects">,
  projectCache: VonProjectCache | undefined,
  projectId: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const cached = resolveDirectoryFromCache(projectCache, projectId);
  if (cached !== undefined) return cached;
  try {
    const projects = await http.listProjects({ signal });
    projectCache?.setProjects(projects);
    return projects.find((entry) => entry.id === projectId)?.canonical;
  } catch {
    return undefined;
  }
}

export async function stageVonRevert(
  http: Pick<VonHttpClient, "stageSessionRevert">,
  sessionID: string,
  input: VonRevertStageInput,
  signal?: AbortSignal,
): Promise<VonSessionRevert> {
  return http.stageSessionRevert(sessionID, input, signal);
}

export async function commitVonRevert(
  http: Pick<VonHttpClient, "commitSessionRevert">,
  sessionID: string,
  signal?: AbortSignal,
): Promise<void> {
  await http.commitSessionRevert(sessionID, signal);
}

export async function clearVonRevert(
  http: Pick<VonHttpClient, "clearSessionRevert">,
  sessionID: string,
  signal?: AbortSignal,
): Promise<void> {
  await http.clearSessionRevert(sessionID, signal);
}

export async function forkVonSession(
  http: Pick<VonHttpClient, "forkSession">,
  sessionID: string,
  input: VonForkSessionInput = {},
  signal?: AbortSignal,
): Promise<VonSessionInfo> {
  return http.forkSession(sessionID, input, signal);
}

export async function compactVonSession(
  http: Pick<VonHttpClient, "compactSession">,
  sessionID: string,
  input: VonCompactSessionInput = {},
  signal?: AbortSignal,
) {
  return http.compactSession(sessionID, input, signal);
}

export async function runVonShellCommand(
  http: Pick<VonHttpClient, "runSessionShell">,
  sessionID: string,
  input: VonShellCommandInput,
  signal?: AbortSignal,
): Promise<void> {
  await http.runSessionShell(sessionID, input, signal);
}

export async function runVonSlashCommand(
  http: Pick<VonHttpClient, "runSessionCommand">,
  sessionID: string,
  input: VonSlashCommandInput,
  signal?: AbortSignal,
): Promise<void> {
  await http.runSessionCommand(sessionID, input, signal);
}

export interface CreateVonCommandDispatcherOptions {
  readonly http: VonHttpClient;
  readonly projectCache?: VonProjectCache | undefined;
}

export interface VonCommandDispatcher extends VonRpcClientHooks {
  readonly dispatchCommand: NonNullable<VonRpcClientHooks["dispatchCommand"]>;
  readonly launchThread: NonNullable<VonRpcClientHooks["launchThread"]>;
  readonly forceStopThread: NonNullable<VonRpcClientHooks["forceStopThread"]>;
}

const wrapWritePromise = <A>(label: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      vonTransportRpcError(error instanceof Error ? error.message : `${label} failed.`, error),
  });

const unsupportedCommand = (commandType: string, detail?: string) =>
  Effect.fail(
    vonUnsupportedRpcError(
      "orchestration.dispatchCommand",
      detail ?? `The Von service does not support command "${commandType}".`,
    ),
  );

/**
 * Create the command dispatcher for dispatch/launch/forceStop over Von HTTP.
 * Client IDs pass through unchanged; unsupported commands fail with `VonUnsupportedError`.
 */
export function createVonCommandDispatcher(
  options: CreateVonCommandDispatcherOptions,
): VonCommandDispatcher {
  const { http, projectCache } = options;
  let sequence = 0;

  const nextSequence = () => {
    sequence += 1;
    return toNonNegativeInt(sequence);
  };

  const ok = (): OrchestrationV2DispatchCommandResult => ({
    sequence: nextSequence(),
  });

  const dispatchCommand = ((rawCommand: OrchestrationV2Command) => {
    const commandType =
      typeof rawCommand === "object" && rawCommand !== null && "type" in rawCommand
        ? String(rawCommand.type)
        : "unknown";

    switch (rawCommand?.type) {
      case "thread.create":
        return wrapWritePromise("thread.create", async (signal) => {
          const directory =
            rawCommand.worktreePath ??
            (await resolveProjectDirectory(http, projectCache, rawCommand.projectId, signal));
          const model = parseVonModelRef(rawCommand.modelSelection);
          const session = await http.createSession(
            {
              id: rawCommand.threadId,
              title: rawCommand.title,
              agent: mapInteractionModeToVonAgent(rawCommand.interactionMode),
              ...(model !== undefined ? { model } : {}),
              ...(directory !== undefined ? { location: { directory } } : {}),
            },
            signal,
          );
          if (rawCommand.initialMessage !== undefined) {
            const files = mapAttachmentsToVonFiles(rawCommand.initialMessage.attachments);
            await http.sendPrompt(
              session.id,
              {
                id: rawCommand.initialMessage.messageId,
                text: rawCommand.initialMessage.text,
                ...(files !== undefined ? { files } : {}),
                delivery: "steer",
              },
              signal,
            );
          }
          return ok();
        });

      case "message.dispatch":
        return wrapWritePromise("message.dispatch", async (signal) => {
          const delivery: VonInboxDelivery =
            rawCommand.dispatchMode.type === "queue_after_active" ||
            rawCommand.explicitQueue === true
              ? "queue"
              : "steer";
          const files = mapAttachmentsToVonFiles(rawCommand.attachments);
          const resume = rawCommand.dispatchMode.type === "defer_start" ? false : undefined;
          await http.sendPrompt(
            rawCommand.threadId,
            {
              id: rawCommand.messageId,
              text: rawCommand.text,
              ...(files !== undefined ? { files } : {}),
              delivery,
              ...(resume !== undefined ? { resume } : {}),
            },
            signal,
          );
          return ok();
        });

      case "thread.stop":
        return wrapWritePromise("thread.stop", async (signal) => {
          await http.interruptSession(rawCommand.threadId, undefined, signal);
          return ok();
        });

      case "run.interrupt":
        return wrapWritePromise("run.interrupt", async (signal) => {
          await http.interruptSession(
            rawCommand.threadId,
            rawCommand.holdQueue !== undefined ? { resume: !rawCommand.holdQueue } : undefined,
            signal,
          );
          return ok();
        });

      case "thread.archive":
        return wrapWritePromise("thread.archive", async (signal) => {
          await http.updateSession(rawCommand.threadId, { archived: true }, signal);
          return ok();
        });

      case "thread.unarchive":
        return wrapWritePromise("thread.unarchive", async (signal) => {
          await http.updateSession(rawCommand.threadId, { archived: false }, signal);
          return ok();
        });

      case "thread.delete":
        return wrapWritePromise("thread.delete", async (signal) => {
          await http.deleteSession(rawCommand.threadId, signal);
          return ok();
        });

      case "thread.metadata.update": {
        if (rawCommand.title === undefined && rawCommand.regenerateTitle !== true) {
          return unsupportedCommand(
            commandType,
            "The Von service only supports updating or regenerating a session title via thread.metadata.update.",
          );
        }
        return wrapWritePromise("thread.metadata.update", async (signal) => {
          const title = rawCommand.title !== undefined ? rawCommand.title : "";
          await http.updateSession(rawCommand.threadId, { title }, signal);
          return ok();
        });
      }

      case "thread.model-selection.set": {
        const model = parseVonModelRef(rawCommand.modelSelection);
        if (model === undefined) {
          return Effect.fail(
            vonTransportRpcError(
              `Invalid Von model reference "${rawCommand.modelSelection.model}". Expected "providerID/modelID".`,
            ),
          );
        }
        return wrapWritePromise("thread.model-selection.set", async (signal) => {
          await http.switchSessionModel(rawCommand.threadId, model, signal);
          return ok();
        });
      }

      case "thread.interaction-mode.set":
        return wrapWritePromise("thread.interaction-mode.set", async (signal) => {
          await http.switchSessionAgent(
            rawCommand.threadId,
            mapInteractionModeToVonAgent(rawCommand.interactionMode),
            signal,
          );
          return ok();
        });

      case "thread.fork": {
        if (rawCommand.sourcePoint.type === "checkpoint") {
          return unsupportedCommand(
            commandType,
            "The Von service does not support forking from a checkpoint.",
          );
        }
        const before =
          rawCommand.sourcePoint.type === "run" && rawCommand.sourcePoint.runId.startsWith("msg_")
            ? rawCommand.sourcePoint.runId
            : undefined;
        return wrapWritePromise("thread.fork", async (signal) => {
          await forkVonSession(
            http,
            rawCommand.sourceThreadId,
            before !== undefined ? { before } : {},
            signal,
          );
          return ok();
        });
      }

      case "queued-run.cancel":
        return wrapWritePromise("queued-run.cancel", async (signal) => {
          await http.cancelInboxItem(rawCommand.threadId, rawCommand.runId, signal);
          return ok();
        });

      case "queued-message.promote-to-steer":
        return wrapWritePromise("queued-message.promote-to-steer", async (signal) => {
          await http.updateInboxItem(
            rawCommand.threadId,
            rawCommand.queuedRunId,
            { delivery: "steer" },
            signal,
          );
          return ok();
        });

      case "runtime-request.respond": {
        if (rawCommand.decision !== undefined) {
          return wrapWritePromise("runtime-request.respond", async (signal) => {
            await replyVonPermission(http, {
              sessionID: rawCommand.threadId,
              requestID: rawCommand.requestId,
              decision: rawCommand.decision!,
              message: rawCommand.feedback,
              signal,
            });
            return ok();
          });
        }
        if (rawCommand.answers !== undefined) {
          return wrapWritePromise("runtime-request.respond", async (signal) => {
            await replyVonForm(http, {
              sessionID: rawCommand.threadId,
              formID: rawCommand.requestId,
              answers: rawCommand.answers!,
              signal,
            });
            return ok();
          });
        }
        return unsupportedCommand(
          commandType,
          "runtime-request.respond requires either a permission decision or form answers.",
        );
      }

      case "thread.user-input.dismiss":
        return wrapWritePromise("thread.user-input.dismiss", async (signal) => {
          await cancelVonForm(http, {
            sessionID: rawCommand.threadId,
            formID: rawCommand.requestId,
            signal,
          });
          return ok();
        });

      case "thread.visit":
        return wrapWritePromise("thread.visit", async (signal) => {
          const idleMs = Date.parse(rawCommand.visitedAt);
          if (!Number.isFinite(idleMs)) {
            throw new TypeError(`Invalid visitedAt timestamp: "${rawCommand.visitedAt}".`);
          }
          await http.markSessionViewed(rawCommand.threadId, idleMs, signal);
          return ok();
        });

      // Explicitly unsupported sub-commands (triage, inbox text edit/reorder,
      // checkpoint rollback, handoff, dropped PR/issue/guest-share, internal).
      case "queued-run.edit":
        return unsupportedCommand(
          commandType,
          "The Von service only supports changing inbox delivery mode, not editing queued message text.",
        );

      case "queued-run.reorder":
      case "queued-run.start":
      case "queue.resume":
      case "thread.settle":
      case "thread.auto-settle":
      case "thread.unsettle":
      case "thread.snooze":
      case "thread.unsnooze":
      case "thread.auto-settle.set":
      case "thread.pin":
      case "thread.unpin":
      case "thread.tag.set":
      case "thread.pin.reorder":
      case "thread.active.reorder":
      case "thread.mark-unread":
      case "checkpoint.rollback":
      case "thread.merge_back":
      case "provider.switch":
      case "thread.pull-request.link":
      case "thread.pull-request.unlink":
      case "thread.pull-request-link.sync":
      case "thread.pull-request.watch":
      case "thread.pull-request.sync":
      case "thread.issue.link":
      case "thread.issue.unlink":
      case "thread.guest-share.close":
      case "thread.guest-message.dismiss":
      case "thread.runtime-mode.set":
      case "thread.title.regeneration.complete":
      case "provider-session.detach":
      case "prepared-run.release":
      case "prepared-run.progress":
      case "prepared-run.fail":
      case "prepared-run.retry":
      case "notification.delivery.accept":
      case "subagent.stop":
      case "delegated_task.request":
      case "delegated_task.wake-policy":
      case "delegated_task.completion-delivery.acknowledge":
      case "delegated_task.completion-delivery.dispose":
      case "thread.created.record":
        return unsupportedCommand(commandType);

      default:
        return unsupportedCommand(commandType);
    }
  }) as NonNullable<VonRpcClientHooks["dispatchCommand"]>;

  const launchThread = ((input: OrchestrationV2ThreadLaunchInput) =>
    wrapWritePromise(
      "orchestration.launchThread",
      async (signal): Promise<OrchestrationV2ThreadLaunchResult> => {
        let directory: string | undefined;
        if (input.workspaceStrategy.type === "worktree") {
          const createdWorktree = await http.createWorktree(
            {
              projectID: input.projectId,
              ...(input.workspaceStrategy.branch !== undefined
                ? { branch: input.workspaceStrategy.branch }
                : {}),
            },
            signal,
          );
          directory = createdWorktree.directory;
        } else if (input.workspaceStrategy.type === "existing_worktree") {
          directory = input.workspaceStrategy.worktreePath;
        } else {
          directory = await resolveProjectDirectory(http, projectCache, input.projectId, signal);
        }

        const model = parseVonModelRef(input.modelSelection);
        const session = await http.createSession(
          {
            ...(input.threadId !== undefined ? { id: input.threadId } : {}),
            title: input.title,
            agent: mapInteractionModeToVonAgent(input.interactionMode),
            ...(model !== undefined ? { model } : {}),
            ...(directory !== undefined ? { location: { directory } } : {}),
          },
          signal,
        );

        if (input.initialMessage !== undefined) {
          const files = mapAttachmentsToVonFiles(input.initialMessage.attachments);
          await http.sendPrompt(
            session.id,
            {
              ...(input.initialMessage.messageId !== undefined
                ? { id: input.initialMessage.messageId }
                : {}),
              text: input.initialMessage.text,
              ...(files !== undefined ? { files } : {}),
              delivery: "steer",
            },
            signal,
          );
        }

        const bundle = await fetchThreadSnapshot(http, session.id, signal);
        return {
          threadId: toVonThreadId(session.id),
          projection: bundle.projection,
          resumed: input.reuseExistingThread === true,
          sequence: nextSequence(),
        };
      },
    )) as NonNullable<VonRpcClientHooks["launchThread"]>;

  const forceStopThread = ((input: OrchestrationV2ForceStopThreadInput) =>
    wrapWritePromise(
      "orchestration.forceStopThread",
      async (signal): Promise<OrchestrationV2ForceStopThreadResult> => {
        // Von only supports cooperative session interruption; there is no hard
        // process-group kill or runId superseding guard.
        await http.interruptSession(input.threadId, undefined, signal);
        return {
          outcome: "released",
          sharedWithThreadIds: [],
        };
      },
    )) as NonNullable<VonRpcClientHooks["forceStopThread"]>;

  return {
    dispatchCommand,
    launchThread,
    forceStopThread,
  };
}
