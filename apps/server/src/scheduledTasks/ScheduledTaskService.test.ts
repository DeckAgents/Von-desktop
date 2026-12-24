import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { layer } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskError,
  ThreadId,
  type ScheduledTaskUpsertInput,
} from "@von/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect } from "vite-plus/test";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

interface RecordedLaunch {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly prompt: string;
}

function makeHarnessLayer() {
  const registered = new Map<string, Effect.Effect<void>>();
  const launches: Array<RecordedLaunch> = [];
  let launchCounter = 0;

  const registerTask = Effect.fn("Scheduler.Scheduler.register")(function* <E, R>(
    name: string,
    runDueWork: Effect.Effect<void, E, R>,
  ) {
    const context = yield* Effect.context<R>();
    registered.set(name, runDueWork.pipe(Effect.provideContext(context), Effect.ignoreCause));
  });

  const schedulerLayer = Layer.succeed(Scheduler.Scheduler, {
    register: registerTask,
  });

  const threadLaunchLayer = Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
    launch: (input: {
      readonly projectId: ProjectId;
      readonly title: string;
      readonly initialMessage?: { readonly text: string };
    }) =>
      Effect.sync(() => {
        launchCounter += 1;
        launches.push({
          projectId: input.projectId,
          title: input.title,
          prompt: input.initialMessage?.text ?? "",
        });
        return {
          threadId: ThreadId.make(`thread-scheduled-${launchCounter}`),
        };
      }),
    isNonGitProject: () => Effect.succeed(true),
  } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]);

  const threadManagementLayer = Layer.succeed(ThreadManagementService.ThreadManagementService, {
    getThreadShell: () => Effect.succeed(null),
    getThreadRecords: () => Effect.succeed({ runs: [], messages: [] }),
    getProjectThreadRecords: () => Effect.succeed({ runs: [], turnItems: [], messages: [] }),
    waitForThread: () => Effect.succeed({ run: null }),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"]);

  const managedFoldersLayer = Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    isScratchProject: () => Effect.succeed(false),
  } as unknown as ManagedProjectFolders.ManagedProjectFolders["Service"]);

  const secretRequestsLayer = Layer.succeed(SecretRequests.SecretRequests, {
    consume: () => Effect.fail(new ScheduledTaskError({ message: "unused" })),
  } as unknown as SecretRequests.SecretRequests["Service"]);

  const managedPolicyLayer = Layer.succeed(ManagedPolicy.ManagedPolicy, {
    summary: null,
  } as unknown as ManagedPolicy.ManagedPolicy["Service"]);

  const deps = Layer.mergeAll(
    Sqlite.layerMemory,
    NodeCrypto.layer,
    schedulerLayer,
    threadLaunchLayer,
    threadManagementLayer,
    managedFoldersLayer,
    secretRequestsLayer,
    managedPolicyLayer,
  );

  const serviceLayer = ScheduledTaskService.layer.pipe(Layer.provideMerge(deps));

  return {
    serviceLayer,
    launches,
    runScheduledTick: () => registered.get("scheduled-tasks") ?? Effect.void,
  };
}

function baseUpsertInput(
  overrides: Partial<ScheduledTaskUpsertInput> = {},
): ScheduledTaskUpsertInput {
  return {
    title: "Morning summary",
    prompt: "Summarize the top updates.",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "08:00" },
    projectId: ProjectId.make("proj-notebook-1"),
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: {
      instanceId: ProviderInstanceId.make("opencode-default"),
      model: "big-pickle-free",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    ...overrides,
  };
}

describe("ScheduledTaskService missed-run policies and monthly schedules", () => {
  const harness = makeHarnessLayer();

  layer(harness.serviceLayer, { buildPerTest: true })("service tests", (it) => {
    it.effect("preserves skip behaviour for tasks without missedRunPolicy", () =>
      Effect.gen(function* () {
        harness.launches.length = 0;
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const sql = yield* SqlClient.SqlClient;

        const { task } = yield* service.upsert(
          baseUpsertInput({
            title: "Legacy daily task",
            schedule: { type: "fixed_time", timeOfDay: "08:00" },
          }),
        );
        expect(task.missedRunPolicy).toBe("skip");
        expect(task.lastRunMissed).toBe(false);

        // Simulate waking up 2 hours after the task was due.
        const now = yield* DateTime.now;
        const twoHoursAgo = DateTime.formatIso(DateTime.subtract(now, { hours: 2 }));
        yield* sql`
          UPDATE scheduled_tasks
          SET next_run_at = ${twoHoursAgo}
          WHERE task_id = ${task.id}
        `;

        yield* harness.runScheduledTick();

        expect(harness.launches).toHaveLength(0);
        const { tasks } = yield* service.list();
        const updated = tasks.find((entry) => entry.id === task.id);
        expect(updated).toBeDefined();
        expect(updated!.lastRunStatus).toBe("failed");
        expect(updated!.lastRunError).toBe(
          "Missed a scheduled run because the server was not running at that time.",
        );
        expect(updated!.lastRunMissed).toBe(false);
        expect(updated!.runCount).toBe(0);
        expect(updated!.nextRunAt).not.toBe(twoHoursAgo);
      }),
    );

    it.effect(
      "executes once on wake for run_on_wake tasks, marks lastRunMissed, and clears it on the next on-time run",
      () =>
        Effect.gen(function* () {
          harness.launches.length = 0;
          const service = yield* ScheduledTaskService.ScheduledTaskService;
          const sql = yield* SqlClient.SqlClient;

          const { task } = yield* service.upsert(
            baseUpsertInput({
              title: "Monthly budget check",
              schedule: { type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" },
              missedRunPolicy: "run_on_wake",
              threadMode: "new_thread",
            }),
          );
          expect(task.missedRunPolicy).toBe("run_on_wake");
          expect(task.lastRunMissed).toBe(false);
          expect(task.schedule).toEqual({ type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" });

          // Simulate waking up 3 hours after the due run.
          const now = yield* DateTime.now;
          const threeHoursAgo = DateTime.formatIso(DateTime.subtract(now, { hours: 3 }));
          yield* sql`
            UPDATE scheduled_tasks
            SET next_run_at = ${threeHoursAgo}
            WHERE task_id = ${task.id}
          `;

          yield* harness.runScheduledTick();
          // A second immediate tick must not re-fire the catch-up run.
          yield* harness.runScheduledTick();

          expect(harness.launches).toHaveLength(1);
          expect(harness.launches[0]).toEqual({
            projectId: ProjectId.make("proj-notebook-1"),
            title: "Monthly budget check",
            prompt: "Summarize the top updates.",
          });

          const afterWake = (yield* service.list()).tasks.find((entry) => entry.id === task.id);
          expect(afterWake).toBeDefined();
          expect(afterWake!.lastRunStatus).toBe("succeeded");
          expect(afterWake!.lastRunError).toBeNull();
          expect(afterWake!.lastRunMissed).toBe(true);
          expect(afterWake!.runCount).toBe(1);
          expect(
            DateTime.toEpochMillis(DateTime.makeUnsafe(afterWake!.nextRunAt!)),
          ).toBeGreaterThan(DateTime.toEpochMillis(now));

          // Next scheduled occurrence fires on time (30 seconds past due, within 10-minute grace).
          // Editing only the title preserves next_run_at (via isSameSchedule) and refreshes the due hint.
          const nowAfter = yield* DateTime.now;
          const thirtySecondsAgo = DateTime.formatIso(DateTime.subtract(nowAfter, { seconds: 30 }));
          yield* sql`
            UPDATE scheduled_tasks
            SET next_run_at = ${thirtySecondsAgo}
            WHERE task_id = ${task.id}
          `;
          yield* service.upsert(
            baseUpsertInput({
              id: task.id,
              title: "Monthly budget check",
              schedule: { type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" },
              missedRunPolicy: "run_on_wake",
              threadMode: "new_thread",
            }),
          );

          yield* harness.runScheduledTick();

          expect(harness.launches).toHaveLength(2);
          const afterOnTime = (yield* service.list()).tasks.find((entry) => entry.id === task.id);
          expect(afterOnTime).toBeDefined();
          expect(afterOnTime!.lastRunStatus).toBe("succeeded");
          expect(afterOnTime!.lastRunMissed).toBe(false);
          expect(afterOnTime!.runCount).toBe(2);
        }),
    );
  });
});
