import {
  isDelegatedAppThread,
  type MessageId,
  type RunId,
  type ThreadId,
} from "@deckcode/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { forkParked } from "../runtime/serverActivation.ts";
import { isSlashCommandMessage } from "./ContextHandoffDelivery.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectMemoryStore from "./ProjectMemoryStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/** Enough history to recall a project's shape without turning the table into a transcript. */
const EPISODIC_KEEP = 200;
const MAX_REQUEST_CHARS = 240;
const MAX_OUTCOME_CHARS = 320;

const truncate = (value: string, maxChars: number): string => {
  const compact = value.replace(/\s+/gu, " ").trim();
  return compact.length <= maxChars ? compact : `${compact.slice(0, maxChars - 1).trimEnd()}…`;
};

/**
 * Keeps one compact summary per thread, written after a run completes, so a later thread can recall
 * what earlier work in the project asked and concluded. Deterministic: no model call, no git writes.
 * Curated facts, conventions and decisions come from the agent's `deck_memory_*` tools instead.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const memories = yield* ProjectMemoryStore.ProjectMemoryStore;

  const capture = Effect.fn("ProjectMemoryExtractor.capture")(function* (
    threadId: ThreadId,
    runId: RunId,
    userMessageId: MessageId,
  ) {
    const thread = yield* projections.findThread(threadId);
    if (thread === null || thread.deletedAt !== null) return;
    // A child inherits its parent's context; its summary would only repeat the parent's work.
    if (isDelegatedAppThread(thread)) return;
    // A run's prompt is keyed by message id; wake notifications and compaction prompts are system
    // messages, not requests worth recalling.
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
    const request = userMessage.text.trim();
    if (request === "") return;
    // Everything the run produced carries its run id, so this is the run's own reply only.
    const produced = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageRunIds: [runId],
    });
    const reply = produced.messages
      .filter((message) => message.role === "assistant" && message.text.trim() !== "")
      .at(-1)
      ?.text.trim();
    const content = [
      `Request: ${truncate(request, MAX_REQUEST_CHARS)}`,
      ...(reply === undefined || reply === ""
        ? []
        : [`Outcome: ${truncate(reply, MAX_OUTCOME_CHARS)}`]),
    ].join("\n");
    yield* memories.upsert({
      projectId: thread.projectId,
      // One summary per thread, rewritten as the thread's work moves on.
      memoryId: `episodic:${threadId}`,
      kind: "episodic",
      title: thread.title,
      content,
      sourceThreadId: threadId,
    });
    yield* memories.pruneEpisodic({ projectId: thread.projectId, keep: EPISODIC_KEEP });
  });

  const quietly = <A, E, R>(label: string, threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(label, { threadId, cause: Cause.pretty(cause) }),
      ),
      Effect.asVoid,
    );

  const start = Effect.fn("ProjectMemoryExtractor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (event.type === "thread.deleted") {
          // A deleted thread's summary would only recall work the project no longer has.
          return quietly(
            "project memory cleanup failed",
            event.payload.id,
            memories.remove({
              projectId: event.payload.projectId,
              memoryId: `episodic:${event.payload.id}`,
            }),
          );
        }
        return event.type === "run.updated" && event.payload.status === "completed"
          ? quietly(
              "project memory capture failed",
              event.threadId,
              capture(event.threadId, event.payload.id, event.payload.userMessageId),
            )
          : Effect.void;
      }),
    );
  });

  return { start };
});
