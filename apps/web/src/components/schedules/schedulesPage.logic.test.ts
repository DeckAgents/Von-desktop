import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type ScheduledTask,
} from "@deckcode/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildScheduleFromFormDraft,
  buildSchedulesPageUpsertInput,
  createEmptyScheduleFormDraft,
  draftFromRecentChat,
  filterSchedulesPageTasks,
  formatCadenceBadge,
  formatLastRunDisplay,
  formatNextRunDisplay,
  formatOrdinalDay,
  hasAnyNonWebhookTasks,
  isSchedulesPageTask,
  taskToScheduleFormDraft,
  validateScheduleFormDraft,
  type SchedulesRowEntry,
} from "./schedulesPage.logic";

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: ScheduledTaskId.make("scheduled-task:1"),
    title: "Morning brief",
    prompt: "Summarize key updates.",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "08:00" },
    projectId: ProjectId.make("proj-chats"),
    threadId: null,
    threadMode: "new_thread",
    missedRunPolicy: "run_on_wake",
    workspaceStrategy: { type: "root" },
    modelSelection: {
      instanceId: ProviderInstanceId.make("opencode-default"),
      model: "big-pickle-free",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
    nextRunAt: "2026-05-02T08:00:00.000Z",
    lastRunAt: "2026-05-01T08:00:00.000Z",
    lastRunStatus: "succeeded",
    lastRunError: null,
    lastRunMissed: false,
    runCount: 1,
    ...overrides,
  };
}

describe("formatCadenceBadge", () => {
  it("formats fixed_time schedules in plain words with no cron syntax", () => {
    expect(formatCadenceBadge({ type: "fixed_time", timeOfDay: "8:00" })).toBe("Every day 08:00");
    expect(
      formatCadenceBadge({ type: "fixed_time", timeOfDay: "08:00", weekdays: [1, 2, 3, 4, 5] }),
    ).toBe("Weekdays 08:00");
    expect(formatCadenceBadge({ type: "fixed_time", timeOfDay: "09:00", weekdays: [1] })).toBe(
      "Mondays 09:00",
    );
    expect(
      formatCadenceBadge({ type: "fixed_time", timeOfDay: "10:30", weekdays: [1, 3, 5] }),
    ).toBe("Mon, Wed, Fri 10:30");
    expect(formatCadenceBadge({ type: "fixed_time", timeOfDay: "09:00", weekdays: [0, 6] })).toBe(
      "Weekends 09:00",
    );
  });

  it("formats monthly schedules with ordinal days", () => {
    expect(formatOrdinalDay(1)).toBe("1st");
    expect(formatOrdinalDay(2)).toBe("2nd");
    expect(formatOrdinalDay(3)).toBe("3rd");
    expect(formatOrdinalDay(11)).toBe("11th");
    expect(formatOrdinalDay(21)).toBe("21st");
    expect(formatOrdinalDay(28)).toBe("28th");

    expect(formatCadenceBadge({ type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" })).toBe(
      "Monthly 1st 09:00",
    );
    expect(formatCadenceBadge({ type: "monthly", dayOfMonth: 28, timeOfDay: "18:30" })).toBe(
      "Monthly 28th 18:30",
    );
  });

  it("formats interval schedules in human units", () => {
    expect(formatCadenceBadge({ type: "interval", everyMs: 2 * 60 * 60 * 1_000 })).toBe(
      "Every 2 hours",
    );
    expect(formatCadenceBadge({ type: "interval", everyMs: 60 * 60 * 1_000 })).toBe("Every hour");
    expect(formatCadenceBadge({ type: "interval", everyMs: 15 * 60 * 1_000 })).toBe(
      "Every 15 minutes",
    );
    expect(formatCadenceBadge({ type: "interval", everyMs: 7 * 24 * 60 * 60 * 1_000 })).toBe(
      "Every week",
    );
  });

  it("formats once schedules in plain words with no ISO strings", () => {
    const badge = formatCadenceBadge(
      { type: "once", runAt: "2026-12-12T18:00:00.000Z" },
      { timeZone: "UTC" },
    );
    expect(badge).toBe("Once, 12 Dec 18:00");
    expect(badge).not.toContain("T18:00");
    expect(badge).not.toContain("2026-12-12");
  });
});

describe("webhook exclusion and tab/search filtering", () => {
  const entries: ReadonlyArray<SchedulesRowEntry> = [
    {
      task: makeTask({
        id: ScheduledTaskId.make("scheduled-task:daily"),
        title: "Daily digest",
        enabled: true,
        schedule: { type: "fixed_time", timeOfDay: "08:00" },
      }),
      containerTitle: "Chats",
    },
    {
      task: makeTask({
        id: ScheduledTaskId.make("scheduled-task:monthly"),
        title: "Monthly budget",
        enabled: false,
        schedule: { type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" },
      }),
      containerTitle: "Finances",
    },
    {
      task: makeTask({
        id: ScheduledTaskId.make("scheduled-task:webhook"),
        title: "GitHub webhook",
        enabled: true,
        schedule: { type: "webhook", signature: null },
      }),
      containerTitle: "Von",
    },
  ];

  it("excludes webhook tasks everywhere on the Schedules page", () => {
    expect(isSchedulesPageTask(entries[0]!.task)).toBe(true);
    expect(isSchedulesPageTask(entries[1]!.task)).toBe(true);
    expect(isSchedulesPageTask(entries[2]!.task)).toBe(false);
    expect(hasAnyNonWebhookTasks([entries[2]!.task])).toBe(false);
    expect(hasAnyNonWebhookTasks(entries.map((entry) => entry.task))).toBe(true);
  });

  it("filters by Active and Paused tabs", () => {
    const active = filterSchedulesPageTasks(entries, { tab: "active", searchQuery: "" });
    expect(active.map((entry) => entry.task.id)).toEqual(["scheduled-task:daily"]);

    const paused = filterSchedulesPageTasks(entries, { tab: "paused", searchQuery: "" });
    expect(paused.map((entry) => entry.task.id)).toEqual(["scheduled-task:monthly"]);
  });

  it("filters by search query across title, container, and cadence", () => {
    const byContainer = filterSchedulesPageTasks(entries, {
      tab: "paused",
      searchQuery: "finances",
    });
    expect(byContainer.map((entry) => entry.task.id)).toEqual(["scheduled-task:monthly"]);

    const byCadence = filterSchedulesPageTasks(entries, {
      tab: "active",
      searchQuery: "every day",
    });
    expect(byCadence.map((entry) => entry.task.id)).toEqual(["scheduled-task:daily"]);

    const webhookSearch = filterSchedulesPageTasks(entries, {
      tab: "active",
      searchQuery: "github",
    });
    expect(webhookSearch).toHaveLength(0);
  });
});

describe("catch-up badge state and meta formatting", () => {
  const nowMs = Date.parse("2026-05-01T10:00:00.000Z");

  it("reports Missed - ran on wake when lastRunMissed is true", () => {
    const display = formatLastRunDisplay(
      makeTask({ lastRunMissed: true, lastRunStatus: "succeeded" }),
      nowMs,
    );
    expect(display).toEqual({
      text: "Missed - ran on wake",
      isMissedCatchUp: true,
    });
  });

  it("formats normal last run and next run labels", () => {
    const last = formatLastRunDisplay(
      makeTask({ lastRunMissed: false, lastRunAt: "2026-05-01T08:00:00.000Z" }),
      nowMs,
    );
    expect(last.isMissedCatchUp).toBe(false);
    expect(last.text).toBe("Last ran 2h ago");

    expect(
      formatNextRunDisplay(
        makeTask({ enabled: true, nextRunAt: "2026-05-01T14:00:00.000Z" }),
        nowMs,
      ),
    ).toBe("Next in 4h");
    expect(formatNextRunDisplay(makeTask({ enabled: false }), nowMs)).toBe("Paused");
  });
});

describe("monthly form validation and upsert construction", () => {
  it("validates monthly dayOfMonth 1..28 and rejects out-of-range days", () => {
    const base = createEmptyScheduleFormDraft("proj-chats", {
      frequency: "monthly",
      title: "Rent reminder",
      prompt: "Draft rent transfer checklist.",
    });

    expect(validateScheduleFormDraft({ ...base, dayOfMonth: "1" })).toEqual([]);
    expect(validateScheduleFormDraft({ ...base, dayOfMonth: "28" })).toEqual([]);
    expect(validateScheduleFormDraft({ ...base, dayOfMonth: "0" })).toHaveLength(1);
    expect(validateScheduleFormDraft({ ...base, dayOfMonth: "29" })).toHaveLength(1);
    expect(validateScheduleFormDraft({ ...base, dayOfMonth: "31" })).toHaveLength(1);
    expect(validateScheduleFormDraft({ ...base, dayOfMonth: "1.5" })).toHaveLength(1);

    const schedule = buildScheduleFromFormDraft({ ...base, dayOfMonth: "15", timeOfDay: "09:00" });
    expect(schedule).toEqual({ type: "monthly", dayOfMonth: 15, timeOfDay: "09:00" });
  });

  it("creates new tasks with threadMode new_thread and missedRunPolicy run_on_wake", () => {
    const draft = draftFromRecentChat(
      { title: "Trip planning", projectId: ProjectId.make("proj-travel") },
      "proj-chats",
    );
    expect(draft.title).toBe("Trip planning");
    expect(draft.projectId).toBe("proj-travel");
    expect(draft.prompt).toContain("Trip planning");

    const schedule = buildScheduleFromFormDraft({
      ...draft,
      frequency: "monthly",
      dayOfMonth: "1",
      timeOfDay: "09:00",
    });
    expect(schedule).not.toBeNull();

    const input = buildSchedulesPageUpsertInput({
      draft,
      schedule: schedule!,
      modelSelection: {
        instanceId: ProviderInstanceId.make("opencode-default"),
        model: "big-pickle-free",
      },
      existingTask: null,
      runtimeMode: "full-access",
    });
    expect(input.threadMode).toBe("new_thread");
    expect(input.missedRunPolicy).toBe("run_on_wake");
    expect(input.workspaceStrategy).toEqual({ type: "root" });
  });

  it("round-trips a monthly task through taskToScheduleFormDraft", () => {
    const task = makeTask({
      schedule: { type: "monthly", dayOfMonth: 28, timeOfDay: "9:30" },
    });
    const draft = taskToScheduleFormDraft(task);
    expect(draft.frequency).toBe("monthly");
    expect(draft.dayOfMonth).toBe("28");
    expect(draft.timeOfDay).toBe("09:30");
  });
});
