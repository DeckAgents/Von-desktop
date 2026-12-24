import {
  CommandId,
  IDLE_COMPACTION_TEXT,
  MessageId,
  resolveIdleCompaction,
  resolveProjectProviderInstanceEnabled,
  TurnItemId,
  type RunId,
  type ThreadId,
} from "@deckcode/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { forkParked } from "../runtime/serverActivation.ts";
import * as ServerSettings from "../runtime/serverSettings.ts";
import * as EventSink from "./EventSink.ts";
import { idleCompactionWindow } from "./IdleCompaction.ts";
import {
  buildDeterministicThreadSummary,
  shouldSummarizeIdleThread,
  splitMessagesForIdleSummary,
} from "./IdleThreadSummary.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/**
 * Beta: when a run completes on a Claude instance set to compact before the
 * cache expires, waits until shortly before its prompt cache expires and sends
 * `/compact` as a visible Von turn. Timers live in
 * memory, so a server restart skips compactions that were still waiting.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const eventSinkOption = yield* Effect.serviceOption(EventSink.EventSinkV2);

  const summarizeLongIdleThread = Effect.fn("IdleCompactionService.summarizeLongIdleThread")(
    function* (threadId: ThreadId, completedRunId: RunId) {
      if (Option.isNone(eventSinkOption)) return;
      const initial = yield* projections.getThreadProjection(threadId);
      if (initial === null) return;
      const isRunning = initial.runs.some(
        (r) => r.status === "preparing" || r.status === "starting" || r.status === "running",
      );
      if (isRunning) return;

      const lastCompactionOrdinal = initial.turnItems
        .filter((item) => item.type === "compaction")
        .reduce((max, item) => Math.max(max, item.ordinal), 0);
      const completedRunsSinceSummary = initial.runs.filter((r) => r.status === "completed").length;
      const latestTurnTokens = initial.providerTurns.reduce(
        (max, turn) => Math.max(max, turn.usage?.totalTokens ?? 0),
        0,
      );
      if (
        !shouldSummarizeIdleThread({
          completedRunsSinceSummary: lastCompactionOrdinal > 0 ? 0 : completedRunsSinceSummary,
          latestContextTokens: latestTurnTokens,
          isRunning: false,
        })
      ) {
        return;
      }

      // Wait 15s while idle; re-check so we never interrupt an active turn.
      yield* Effect.sleep(Duration.seconds(15));
      const afterWait = yield* projections.getThreadProjection(threadId);
      if (afterWait === null) return;
      if (
        afterWait.runs.some(
          (r) => r.status === "preparing" || r.status === "starting" || r.status === "running",
        )
      ) {
        return;
      }
      if (afterWait.turnItems.some((item) => item.type === "compaction")) return;

      const { older } = splitMessagesForIdleSummary(afterWait.messages, 8);
      const summary = buildDeterministicThreadSummary(older);
      if (!summary) return;

      const now = yield* DateTime.now;
      const nextOrdinal =
        afterWait.turnItems.reduce((max, item) => Math.max(max, item.ordinal), 0) + 1;
      const itemId = TurnItemId.make(`idle-summary:${completedRunId}`);
      const commandId = CommandId.make(`server:idle-summary:${threadId}:${completedRunId}`);
      yield* eventSinkOption.value
        .commitCommand({
          commandId,
          threadId,
          commandType: "thread.idle-summary",
          acceptedAt: now,
          effects: [],
          events: [
            {
              id: yield* (
                orchestrator.allocateEventId?.({ threadId, commandId }) ??
                Effect.succeed(
                  CommandId.make(`evt:idle-summary:${threadId}:${completedRunId}`) as never,
                )
              ),
              type: "turn-item.updated",
              threadId,
              runId: completedRunId,
              occurredAt: now,
              payload: {
                id: itemId,
                threadId,
                runId: completedRunId,
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: nextOrdinal,
                status: "completed",
                title: "Earlier conversation summarized",
                startedAt: now,
                completedAt: now,
                updatedAt: now,
                type: "compaction",
                summary,
              },
            } as never,
          ],
        })
        .pipe(Effect.ignoreCause);
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("idle thread summary skipped", { threadId, cause }),
        ),
      ),
  );

  const compactWhenDue = Effect.fn("IdleCompactionService.compactWhenDue")(
    function* (threadId: ThreadId, completedRunId: RunId) {
      let runId = completedRunId;
      // Loops after the wait or a retarget: the thread may have moved on.
      while (true) {
        const current = yield* settings.getSettings;
        const thread = yield* projections.getThread(threadId);
        const claudeInstance = Object.hasOwn(current.providerInstances, thread.providerInstanceId)
          ? current.providerInstances[thread.providerInstanceId]?.driver === "claudeAgent"
          : thread.providerInstanceId === "claudeAgent";
        if (
          !claudeInstance ||
          resolveIdleCompaction(current, thread.providerInstanceId) !== "beforeCacheExpires" ||
          !resolveProjectProviderInstanceEnabled(
            current,
            thread.projectId,
            thread.providerInstanceId,
          )
        )
          return;
        const activeProviderThreadIds =
          thread.activeProviderThreadId === null ? [] : [thread.activeProviderThreadId];
        const records = yield* projections.getThreadRecords(
          threadId,
          [
            "runs",
            "messages",
            "providerThreads",
            "providerTurns",
            "runtimeRequests",
            "turnItems",
            "contextTransfers",
          ],
          {
            messageRunIds: [runId],
            turnItemStatuses: ["pending", "running", "waiting"],
            // The latest run, active runs that hold background work, and rolled-back runs whose
            // items it ignores.
            runStatuses: ["preparing", "starting", "running", "rolled_back"],
            includeLatestRun: true,
            // Without an active provider thread there is no session to compact.
            providerThreadIds: activeProviderThreadIds,
            providerTurnThreadIds: activeProviderThreadIds,
            latestProviderTurnUsageOnly: true,
            runtimeRequestStatuses: ["pending"],
            contextTransferStatuses: ["pending"],
          },
        );
        if (
          resolveIdleCompaction(current, records.thread.providerInstanceId) !==
            "beforeCacheExpires" ||
          !resolveProjectProviderInstanceEnabled(
            current,
            records.thread.projectId,
            records.thread.providerInstanceId,
          )
        )
          return;
        const latestRun = records.runs
          .filter((run) => run.status !== "cancelled" || run.startedAt !== null)
          .reduce<(typeof records.runs)[number] | undefined>(
            (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
            undefined,
          );
        // A late update for an earlier run replaced the latest run's timer, so take it over.
        if (latestRun?.status === "completed" && latestRun.id !== runId) {
          runId = latestRun.id;
          continue;
        }
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const window = idleCompactionWindow(records, nowMs);
        if (window?.runId !== runId) return;
        if (nowMs < window.startMs) {
          yield* Effect.sleep(Duration.millis(window.startMs - nowMs));
          continue;
        }
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          // One compaction per completed run, even across duplicate events.
          commandId: CommandId.make(`server:idle-compact:${threadId}:${runId}`),
          messageId: MessageId.make(`idle-compact:${threadId}:${runId}`),
          threadId,
          text: IDLE_COMPACTION_TEXT,
          attachments: [],
          createdBy: "agent",
          creationSource: "server",
          idleCompaction: "beforeCacheExpires",
          dispatchMode: { type: "start_immediately" },
        });
        return;
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) => Effect.logWarning("idle compaction skipped", { threadId, cause })),
      ),
  );

  const start = Effect.fn("IdleCompactionService.start")(function* () {
    // Keyed by thread: a newer completed run replaces the waiting timer.
    const timers = yield* FiberMap.make<ThreadId>();
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? FiberMap.run(
              timers,
              event.threadId,
              Effect.all([
                compactWhenDue(event.threadId, event.payload.id),
                summarizeLongIdleThread(event.threadId, event.payload.id),
              ]).pipe(Effect.asVoid),
            )
          : Effect.void,
      ),
    );
  });
  return { start };
});
