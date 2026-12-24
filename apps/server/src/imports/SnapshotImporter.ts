import {
  DEFAULT_MODEL,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
  type ImportedMessage,
  type ImportedThread,
  type ModelSelection,
  type NotebookKind,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
} from "@deckcode/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as IdAllocator from "@deckcode/provider-core/server/IdAllocator";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ServerSettings from "../runtime/serverSettings.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";

const IMPORT_EVENT_PREFIX = "import-snapshot:v1";

function dateTime(value: string): DateTime.Utc {
  return DateTime.makeUnsafe(value);
}

/** Deterministic thread id -> re-imports converge, no separate dedupe table. */
export function importThreadId(source: string, externalId: string): ThreadId {
  const safeSource = source.replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeExternal = externalId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200);
  return ThreadId.make(`import:${safeSource}:${safeExternal}`);
}

function messageEvents(input: {
  readonly threadId: ThreadId;
  readonly index: number;
  readonly message: ImportedMessage;
  readonly at: DateTime.Utc;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const ordinal = input.index + 1;
  const suffix = String(input.index).padStart(6, "0");
  const at = input.at;
  const common = {
    id: TurnItemId.make(`${IMPORT_EVENT_PREFIX}:turn-item:${input.threadId}:${suffix}`),
    threadId: input.threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
  const turnItemEvent = (payload: OrchestrationV2TurnItem): OrchestrationV2DomainEvent => ({
    id: EventId.make(common.id),
    type: "turn-item.updated",
    threadId: input.threadId,
    occurredAt: at,
    payload,
  });

  const message = input.message;
  if (message.role === "tool" || message.role === "system") {
    const note = message.role === "tool" ? `Tool activity: ${message.text}` : message.text;
    return [turnItemEvent({ ...common, type: "system_notice", message: note })];
  }

  const messageId = MessageId.make(`${input.threadId}:${suffix}`);
  const role = message.role; // "user" | "assistant"
  const conversation: OrchestrationV2ConversationMessage = {
    createdBy: role === "user" ? "user" : "agent",
    creationSource: "server",
    id: messageId,
    threadId: input.threadId,
    runId: null,
    nodeId: null,
    role,
    text: message.text,
    attachments: [],
    streaming: false,
    createdAt: at,
    updatedAt: at,
  };
  const turnItem: OrchestrationV2TurnItem =
    role === "user"
      ? {
          ...common,
          createdBy: "user",
          creationSource: "server",
          type: "user_message",
          messageId,
          inputIntent: "turn_start",
          text: message.text,
          attachments: [],
        }
      : { ...common, type: "assistant_message", messageId, text: message.text, streaming: false };
  return [
    {
      id: EventId.make(`${IMPORT_EVENT_PREFIX}:message:${input.threadId}:${suffix}`),
      type: "message.updated",
      threadId: input.threadId,
      occurredAt: at,
      payload: conversation,
    },
    turnItemEvent(turnItem),
  ];
}

function historyTruncatedEvent(
  threadId: ThreadId,
  at: DateTime.Utc,
  omitted: number,
): OrchestrationV2DomainEvent {
  return {
    id: EventId.make(`${IMPORT_EVENT_PREFIX}:history-truncated:${threadId}`),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(`${IMPORT_EVENT_PREFIX}:history-truncated:${threadId}`),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "system_notice",
      message: `${omitted} earlier ${omitted === 1 ? "message was" : "messages were"} not imported. The original conversation is unchanged in its source app.`,
    },
  };
}

export interface SnapshotImportTarget {
  readonly projectId: ProjectId;
  readonly thread: ImportedThread;
  readonly modelSelection: ModelSelection;
  readonly providerInstanceId: ProviderInstanceId;
  readonly workspaceMode: NotebookKind;
  readonly worktreePath: string | null;
  readonly branch: string | null;
}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const threadCommands = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projects = yield* ProjectService.ProjectService;
  const settingsService = yield* ServerSettings.ServerSettingsService;

  /** Create a chat notebook (kind="chat"). */
  const createChatNotebook = Effect.fn("SnapshotImporter.createChatNotebook")(function* (
    title: string,
  ) {
    return yield* managedFolders.createNotebook({ title });
  });

  /** Create a managed scratch code project. */
  const createScratchCodeProject = Effect.fn("SnapshotImporter.createScratchCodeProject")(
    function* (name: string) {
      return yield* managedFolders.createNamedProject({ name });
    },
  );

  /** Default model selection for imported threads. */
  const defaultModelSelection = Effect.fn("SnapshotImporter.defaultModelSelection")(function* () {
    const settings = yield* settingsService.getSettings;
    if (settings.defaultModelSelection != null) return settings.defaultModelSelection;
    // first listed provider instance, default model
    const instances = yield* registry.list();
    const instanceId = instances[0] ?? ("opencode" as unknown as ProviderInstanceId);
    return { instanceId, model: DEFAULT_MODEL } satisfies ModelSelection;
  });

  /** Find an existing code project by workspace root, else null. */
  const findProjectByWorkspaceRoot = Effect.fn("SnapshotImporter.findProjectByWorkspaceRoot")(
    function* (root: string) {
      const found = yield* projects
        .getByWorkspaceRoot(root)
        .pipe(Effect.orElseSucceed(Option.none));
      return Option.isSome(found) ? found.value : null;
    },
  );

  /** Write a run-less snapshot thread. Idempotent on deterministic thread id. */
  const importSnapshotThread = Effect.fn("SnapshotImporter.importSnapshotThread")(function* (
    target: SnapshotImportTarget,
  ) {
    const { thread } = target;
    const threadId = importThreadId(thread.source, thread.externalId);
    const createdAt = dateTime(thread.createdAt);
    const updatedAt = dateTime(thread.updatedAt);

    // Idempotent: skip if unchanged and no runs.
    const existing = yield* Effect.option(
      orchestrator.getThreadRecords(threadId, ["messages", "runs"]),
    );
    if (existing._tag === "Some") {
      const stored = existing.value.messages;
      const runs = existing.value.runs;
      const sameCount = stored.length === thread.messages.length;
      // conversation messages only include user/assistant; compare loosely
      if (runs.length === 0 && sameCount) {
        return { threadId, status: "skipped" as const, messageCount: stored.length };
      }
      if (runs.length > 0) {
        // never overwrite user activity; caller decides on copy
        return { threadId, status: "skipped" as const, messageCount: stored.length };
      }
    }

    const appThread: OrchestrationV2AppThread = {
      createdBy: "system",
      creationSource: "server",
      id: threadId,
      projectId: target.projectId,
      title: thread.title.trim() === "" ? "Untitled" : thread.title,
      providerInstanceId: target.providerInstanceId,
      modelSelection: target.modelSelection,
      runtimeMode: DEFAULT_RUNTIME_MODE,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      workspaceMode: target.workspaceMode,
      branch: target.branch,
      worktreePath: target.worktreePath,
      linkedPullRequest: null,
      branchPullRequest: null,
      activeProviderThreadId: null,
      historyOrigin: "v1_import",
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      createdAt,
      updatedAt,
      archivedAt: null,
      settledOverride: "settled",
      settledAt: updatedAt,
      unsettledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: null,
      deletedAt: null,
    };

    const events: OrchestrationV2DomainEvent[] = [
      {
        id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${threadId}:created`),
        type: "thread.created",
        threadId,
        providerInstanceId: target.providerInstanceId,
        occurredAt: createdAt,
        payload: appThread,
      },
      ...(thread.omittedMessageCount > 0
        ? [historyTruncatedEvent(threadId, createdAt, thread.omittedMessageCount)]
        : []),
      ...thread.messages.flatMap((message, index) =>
        messageEvents({
          threadId,
          index,
          message,
          at: message.at !== undefined ? dateTime(message.at) : updatedAt,
        }),
      ),
    ];

    yield* threadCommands.withLock(
      threadId,
      eventSink.write({
        events: yield* Effect.forEach(events, (event) =>
          Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({ ...event, id })),
        ),
      }),
    );

    return { threadId, status: "imported" as const, messageCount: thread.messages.length };
  });

  return {
    createChatNotebook,
    createScratchCodeProject,
    defaultModelSelection,
    findProjectByWorkspaceRoot,
    importSnapshotThread,
  };
});

export class SnapshotImporter extends Context.Service<
  SnapshotImporter,
  Effect.Success<typeof make>
>()("deck/imports/SnapshotImporter") {}

export const layer = Layer.effect(SnapshotImporter, make);
