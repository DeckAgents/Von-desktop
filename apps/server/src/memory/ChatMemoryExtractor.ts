import {
  EventId,
  type ExtractedMemoryFact,
  type MessageId,
  type RunId,
  ThreadId,
} from "@deckcode/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A fresh event id has no other identity.
import * as NodeCrypto from "node:crypto";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { forkParked } from "../runtime/serverActivation.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import { isSlashCommandMessage } from "../orchestration-v2/ContextHandoffDelivery.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ChatMemoryStore from "./ChatMemoryStore.ts";
import { extractFactCandidates } from "./FactExtractor.ts";

export interface ContainerMemoryScope {
  readonly isDefaultChat: boolean;
}

/**
 * Coerces a candidate fact's scope for the container that produced it. Chats in the default
 * container ("Chats") have no notebook to own work facts, so every extracted fact becomes personal
 * (persisted with `ownerProjectId: null`). Ordinary notebooks and code projects keep both personal
 * and container-owned work facts.
 */
export const scopeExtractedFactForContainer = (
  fact: ExtractedMemoryFact,
  container: ContainerMemoryScope,
): ExtractedMemoryFact =>
  container.isDefaultChat && fact.scope !== "personal" ? { ...fact, scope: "personal" } : fact;

export const coerceFactsForContainer = (
  facts: ReadonlyArray<ExtractedMemoryFact>,
  container: ContainerMemoryScope,
): ReadonlyArray<ExtractedMemoryFact> =>
  container.isDefaultChat
    ? facts.map((fact) => scopeExtractedFactForContainer(fact, container))
    : facts;

/**
 * Chat-side memory extraction: on each completed run, store up to 5 atomic facts from the user's
 * message through the chat memory store (blocklist, dedup, master switch live there). Only newly
 * inserted facts emit a `project.memory-fact-saved` event for the "Remembered: <fact>. Undo" line.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const memories = yield* ChatMemoryStore.ChatMemoryStore;
  const eventStore = yield* OrchestrationEventStore.OrchestrationEventStore;

  const capture = Effect.fn("ChatMemoryExtractor.capture")(function* (
    threadId: ThreadId,
    _runId: RunId,
    userMessageId: MessageId,
  ) {
    const thread = yield* projections.findThread(threadId);
    if (thread === null || thread.deletedAt !== null) return;
    // A run's prompt is keyed by message id; wake notifications and compaction prompts are system
    // messages, not statements worth remembering.
    const prompts = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageIds: [userMessageId],
    });
    const userMessage = prompts.messages[0];
    if (
      userMessage === undefined ||
      userMessage.createdBy === "system" ||
      isSlashCommandMessage(userMessage)
    ) {
      return;
    }
    const candidates = extractFactCandidates(userMessage.text);
    if (candidates.length === 0) return;
    const project = yield* projects.get(thread.projectId, { includeDeleted: true });
    const scopedCandidates = coerceFactsForContainer(candidates, {
      isDefaultChat: Option.isSome(project) && project.value.isDefaultChat,
    });
    const result = yield* memories.saveFacts({
      projectId: thread.projectId,
      threadId,
      sourceLabel: `chat: ${thread.title}`,
      facts: scopedCandidates,
    });
    // One first-save event per new fact; dedup refreshes and refusals stay silent.
    for (const fact of result.saved) {
      const now = yield* DateTime.now;
      const appended = yield* eventStore.appendProjectEvent({
        eventId: EventId.make(`memory-fact-${NodeCrypto.randomUUID()}`),
        aggregateKind: "project",
        aggregateId: thread.projectId,
        type: "project.memory-fact-saved",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        occurredAt: DateTime.formatIso(now),
        metadata: {},
        payload: {
          projectId: thread.projectId,
          threadId,
          factId: fact.factId,
          text: fact.text,
          scope: fact.scope,
          kind: fact.kind,
          savedAt: DateTime.formatIso(now),
        },
      });
      yield* eventStore.publishCommitted([appended]);
    }
    yield* memories.markExtraction();
  });

  const quietly = <A, E, R>(label: string, threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(label, { threadId, cause: Cause.pretty(cause) }),
      ),
      Effect.asVoid,
    );

  const start = Effect.fn("ChatMemoryExtractor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? quietly(
              "chat memory extraction failed",
              event.threadId,
              capture(event.threadId, event.payload.id, event.payload.userMessageId),
            )
          : Effect.void,
      ),
    );
  });

  return { capture, start };
});
