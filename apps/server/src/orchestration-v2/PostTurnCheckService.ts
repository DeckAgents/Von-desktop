import {
  CommandId,
  type OrchestrationV2TurnItem,
  type RunId,
  type ThreadId,
  TurnItemId,
} from "@von/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";

import { runAutoFormatOnChangedFiles } from "../workspace/AutoFormatService.ts";
import {
  detectProjectTestCommand,
  isDocsOnlyChange,
  spawnTestCommand,
} from "../workspace/ProjectTestRunner.ts";
import * as IdAllocator from "@von/provider-core/server/IdAllocator";
import * as CommandOutputHub from "./CommandOutputHub.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export interface PostTurnCheckServiceShape {
  readonly scheduleAfterTurn: (input: {
    readonly cwd: string;
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }) => Effect.Effect<void>;
  readonly cancelTestRun: (input: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) => Effect.Effect<{ readonly cancelled: boolean }>;
}

export class PostTurnCheckService extends Context.Service<
  PostTurnCheckService,
  PostTurnCheckServiceShape
>()("von/orchestration-v2/PostTurnCheckService") {}

function testRunKey(threadId: ThreadId, itemId: TurnItemId): string {
  return `${threadId}\u0000${itemId}`;
}

export const layer = Layer.effect(
  PostTurnCheckService,
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const ids = yield* IdAllocator.IdAllocatorV2;
    const commandOutputHub = yield* CommandOutputHub.CommandOutputHub;
    const activeFibers = yield* FiberMap.make<ThreadId>();
    const runningTests = new Map<string, () => void>();
    const runFork = Effect.runForkWith(yield* Effect.context<never>());

    const emitCommandItem = Effect.fn("PostTurnCheckService.emitCommandItem")(function* (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly item: Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }>;
      readonly commandType: string;
    }) {
      const commandId = CommandId.make(
        `post-turn:${input.commandType}:${input.item.id}:${input.item.status}`,
      );
      yield* eventSink.commitCommand({
        commandId,
        threadId: input.threadId,
        commandType: input.commandType,
        acceptedAt: input.item.updatedAt,
        effects: [],
        events: [
          {
            id: yield* ids.allocate.event({ threadId: input.threadId, commandId }),
            type: "turn-item.updated",
            threadId: input.threadId,
            runId: input.runId,
            ...(input.item.nodeId === null ? {} : { nodeId: input.item.nodeId }),
            occurredAt: input.item.updatedAt,
            payload: input.item,
          },
        ],
      });
    });

    const runChecksForTurn = Effect.fn("PostTurnCheckService.runChecksForTurn")(function* (input: {
      readonly cwd: string;
      readonly threadId: ThreadId;
      readonly runId: RunId;
    }) {
      const projection = yield* projections.getThreadProjection(input.threadId);
      if (projection === null) return;
      const run = projection.runs.find((candidate) => candidate.id === input.runId);
      if (run === undefined || run.status !== "completed") return;

      const changedPathSet = new Set<string>();
      for (const item of projection.turnItems) {
        if (item.runId !== input.runId || item.type !== "file_change") continue;
        changedPathSet.add(item.fileName);
        if (item.changes) {
          for (const change of item.changes) {
            changedPathSet.add(change.path);
          }
        }
      }
      for (const checkpoint of projection.checkpoints) {
        if (checkpoint.runId !== input.runId) continue;
        for (const file of checkpoint.files) {
          changedPathSet.add(file.path);
        }
      }

      const changedFiles = [...changedPathSet];
      if (changedFiles.length === 0) return;

      const nextOrdinalBase =
        projection.turnItems.reduce((max, item) => Math.max(max, item.ordinal), 0) + 1;

      // 1. Auto-format and lint-fix changed files (Item 3)
      const formatResult = yield* Effect.promise(() =>
        runAutoFormatOnChangedFiles(input.cwd, changedFiles),
      ).pipe(Effect.catchCause(() => Effect.succeed(null)));

      let ordinalOffset = 0;
      if (formatResult !== null) {
        const now = yield* DateTime.now;
        const formatItemId = TurnItemId.make(
          `post-turn-format:${input.runId}:${DateTime.toEpochMillis(now)}`,
        );
        const formatItem: Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }> =
          {
            id: formatItemId,
            threadId: input.threadId,
            runId: input.runId,
            nodeId: run.rootNodeId ?? null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: nextOrdinalBase + ordinalOffset,
            status: formatResult.remainingLintIssues > 0 ? "failed" : "completed",
            title: formatResult.summaryTitle,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "command_execution",
            input: formatResult.commandLine,
            ...(formatResult.output === "" ? {} : { output: formatResult.output }),
            outputIndicatesFailure: formatResult.remainingLintIssues > 0,
            exitCode: formatResult.exitCode,
          };
        ordinalOffset += 1;
        yield* emitCommandItem({
          threadId: input.threadId,
          runId: input.runId,
          item: formatItem,
          commandType: "post-turn.auto-format",
        }).pipe(Effect.ignoreCause);
      }

      // 2. Run project test command if non-docs files changed (Item 1)
      if (isDocsOnlyChange(changedFiles)) return;
      const detectedTest = detectProjectTestCommand(input.cwd);
      if (detectedTest === null) return;

      const startedAt = yield* DateTime.now;
      const testItemId = TurnItemId.make(
        `post-turn-test:${input.runId}:${DateTime.toEpochMillis(startedAt)}`,
      );
      const runningItem: Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }> =
        {
          id: testItemId,
          threadId: input.threadId,
          runId: input.runId,
          nodeId: run.rootNodeId ?? null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: nextOrdinalBase + ordinalOffset,
          status: "running",
          title: "Running tests…",
          startedAt,
          completedAt: null,
          updatedAt: startedAt,
          type: "command_execution",
          input: detectedTest.displayCommand,
        };
      yield* emitCommandItem({
        threadId: input.threadId,
        runId: input.runId,
        item: runningItem,
        commandType: "post-turn.test-start",
      }).pipe(Effect.ignoreCause);

      const key = testRunKey(input.threadId, testItemId);
      const runningProcess = spawnTestCommand(input.cwd, detectedTest, {
        onOutputChunk: (chunk) => {
          runFork(
            commandOutputHub.append({
              threadId: input.threadId,
              itemId: testItemId,
              chunk,
            }),
          );
        },
      });
      runningTests.set(key, runningProcess.cancel);

      const testResult = yield* Effect.promise(() => runningProcess.promise).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            runningTests.delete(key);
          }),
        ),
      );

      yield* commandOutputHub
        .finish({ threadId: input.threadId, itemId: testItemId })
        .pipe(Effect.ignoreCause);

      const completedAt = yield* DateTime.now;
      const settledItem: Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }> =
        {
          ...runningItem,
          status: testResult.cancelled
            ? "cancelled"
            : testResult.exitCode === 0
              ? "completed"
              : "failed",
          title: testResult.summaryTitle,
          completedAt,
          updatedAt: completedAt,
          ...(testResult.output === "" ? {} : { output: testResult.output }),
          outputIndicatesFailure: testResult.exitCode !== 0 && !testResult.cancelled,
          exitCode: testResult.exitCode,
        };
      yield* emitCommandItem({
        threadId: input.threadId,
        runId: input.runId,
        item: settledItem,
        commandType: "post-turn.test-finish",
      }).pipe(Effect.ignoreCause);
    });

    const scheduleAfterTurn: PostTurnCheckServiceShape["scheduleAfterTurn"] = Effect.fn(
      "PostTurnCheckService.scheduleAfterTurn",
    )(function* (input) {
      yield* runChecksForTurn(input).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Post-turn check failed", {
            threadId: input.threadId,
            runId: input.runId,
            cause,
          }),
        ),
        FiberMap.run(activeFibers, input.threadId),
      );
    });

    const cancelTestRun: PostTurnCheckServiceShape["cancelTestRun"] = ({ threadId, itemId }) =>
      Effect.sync(() => {
        const cancel = runningTests.get(testRunKey(threadId, itemId));
        if (!cancel) return { cancelled: false };
        cancel();
        return { cancelled: true };
      });

    return PostTurnCheckService.of({
      scheduleAfterTurn,
      cancelTestRun,
    });
  }),
);
