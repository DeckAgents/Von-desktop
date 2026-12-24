import {
  DEFAULT_CHAT_CONTAINER_TITLE,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskId,
  type ScheduledTaskSchedule,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskUpsertSchedule,
  scheduledTaskThreadMode,
} from "@deckcode/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { formatRelativeTimeLabel } from "../../utils/timestampFormat";
import {
  WEBHOOK_SIGNATURE_DEFAULTS,
  scheduleDraftErrors,
  toDateTimeLocalValue,
  type DraftState,
} from "../settings/projects/scheduledTasksSettings.logic";

export type SchedulesTab = "active" | "paused";
export type ScheduleFrequency = "daily" | "weekdays" | "weekly" | "monthly" | "custom";
export type CustomScheduleKind = "interval" | "once";
export type IntervalUnit = "minutes" | "hours";

export interface ScheduleFormDraft {
  readonly editingId: ScheduledTaskId | null;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly frequency: ScheduleFrequency;
  readonly timeOfDay: string;
  readonly weekdays: ReadonlySet<number>;
  readonly dayOfMonth: string;
  readonly customKind: CustomScheduleKind;
  readonly intervalAmount: string;
  readonly intervalUnit: IntervalUnit;
  readonly runAt: string;
  readonly savedRunAt: string;
  readonly projectId: string;
}

export interface ScheduleFormValidationError {
  readonly title: string;
  readonly description: string;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const PLURAL_WEEKDAYS = [
  msg("Sundays"),
  msg("Mondays"),
  msg("Tuesdays"),
  msg("Wednesdays"),
  msg("Thursdays"),
  msg("Fridays"),
  msg("Saturdays"),
] as const;

const SHORT_WEEKDAYS = [
  msg("Sun"),
  msg("Mon"),
  msg("Tue"),
  msg("Wed"),
  msg("Thu"),
  msg("Fri"),
  msg("Sat"),
] as const;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function getLocalTimeZone(): string {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Webhook tasks stay in Settings > Scheduled tasks; all other schedule types live here. */
export function isSchedulesPageTask(task: Pick<ScheduledTask, "schedule">): boolean {
  return task.schedule.type !== "webhook";
}

export function hasAnyNonWebhookTasks(
  tasks: ReadonlyArray<Pick<ScheduledTask, "schedule">>,
): boolean {
  return tasks.some(isSchedulesPageTask);
}

/** Formats 1..28 with an English ordinal suffix (1st, 2nd, 3rd, 4th, ..., 28th). */
export function formatOrdinalDay(day: number): string {
  const whole = Math.trunc(day);
  const lastTwo = whole % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${whole}th`;
  switch (whole % 10) {
    case 1:
      return `${whole}st`;
    case 2:
      return `${whole}nd`;
    case 3:
      return `${whole}rd`;
    default:
      return `${whole}th`;
  }
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function normalizeTimeOfDay(timeOfDay: string): string {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeOfDay.trim());
  if (!match) return timeOfDay.trim();
  return `${padTwo(Number(match[1]))}:${match[2]}`;
}

function formatOnceParts(
  runAt: string,
  timeZone?: string,
): { readonly day: number; readonly month: string; readonly time: string } | null {
  const date = new Date(runAt);
  if (Number.isNaN(date.getTime())) return null;
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        day: "numeric",
        month: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(date);
      const get = (type: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((part) => part.type === type)?.value);
      const day = get("day");
      const monthIndex = get("month") - 1;
      const hour = get("hour");
      const minute = get("minute");
      const month = SHORT_MONTHS[monthIndex];
      if (month !== undefined && Number.isFinite(day) && Number.isFinite(hour)) {
        return { day, month, time: `${padTwo(hour % 24)}:${padTwo(minute)}` };
      }
    } catch {
      // Fall through to local calendar parts when the zone identifier is unknown.
    }
  }
  const month = SHORT_MONTHS[date.getMonth()] ?? "Jan";
  return {
    day: date.getDate(),
    month,
    time: `${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`,
  };
}

/** Plain-language cadence badge text; never emits cron syntax or ISO strings. */
export function formatCadenceBadge(
  schedule: ScheduledTaskSchedule,
  options?: {
    readonly timeZone?: string | undefined;
    readonly resolve?: MessageResolver | undefined;
  },
): string {
  const resolve = options?.resolve ?? m;
  switch (schedule.type) {
    case "fixed_time": {
      const time = normalizeTimeOfDay(schedule.timeOfDay);
      const days = [...new Set(schedule.weekdays ?? [])]
        .filter((day) => day >= 0 && day <= 6)
        .toSorted((left, right) => left - right);
      if (days.length === 0 || days.length === 7) {
        return resolve(msg("Every day {time}", { time }));
      }
      if (days.length === 5 && days.every((day, index) => day === index + 1)) {
        return resolve(msg("Weekdays {time}", { time }));
      }
      if (days.length === 2 && days[0] === 0 && days[1] === 6) {
        return resolve(msg("Weekends {time}", { time }));
      }
      if (days.length === 1) {
        const dayName = resolve(PLURAL_WEEKDAYS[days[0]!] ?? msg("Days"));
        return resolve(msg("{day} {time}", { day: dayName, time }));
      }
      const list = days
        .map((day) => {
          const short = SHORT_WEEKDAYS[day];
          return short ? resolve(short) : "";
        })
        .filter(Boolean);
      return resolve(msg("{days} {time}", { days: list.join(", "), time }));
    }
    case "monthly": {
      const time = normalizeTimeOfDay(schedule.timeOfDay);
      return resolve(
        msg("Monthly {day} {time}", {
          day: formatOrdinalDay(schedule.dayOfMonth),
          time,
        }),
      );
    }
    case "interval": {
      const ms = Math.max(1_000, schedule.everyMs);
      if (ms >= WEEK_MS && ms % WEEK_MS === 0) {
        const weeks = ms / WEEK_MS;
        return weeks === 1
          ? resolve(msg("Every week"))
          : resolve(msg("Every {count} weeks", { count: weeks }));
      }
      if (ms >= DAY_MS && ms % DAY_MS === 0) {
        const days = ms / DAY_MS;
        return days === 1
          ? resolve(msg("Every day"))
          : resolve(msg("Every {count} days", { count: days }));
      }
      if (ms >= HOUR_MS && ms % HOUR_MS === 0) {
        const hours = ms / HOUR_MS;
        return hours === 1
          ? resolve(msg("Every hour"))
          : resolve(msg("Every {count} hours", { count: hours }));
      }
      if (ms >= MINUTE_MS && ms % MINUTE_MS === 0) {
        const minutes = ms / MINUTE_MS;
        return minutes === 1
          ? resolve(msg("Every minute"))
          : resolve(msg("Every {count} minutes", { count: minutes }));
      }
      const seconds = Math.max(1, Math.round(ms / 1_000));
      return seconds === 1
        ? resolve(msg("Every second"))
        : resolve(msg("Every {count} seconds", { count: seconds }));
    }
    case "once": {
      const formatted = formatOnceParts(schedule.runAt, options?.timeZone);
      if (formatted === null) return resolve(msg("Once"));
      return resolve(
        msg("Once, {day} {month} {time}", {
          day: formatted.day,
          month: formatted.month,
          time: formatted.time,
        }),
      );
    }
    case "webhook":
      return resolve(msg("On webhook"));
  }
}

export interface SchedulesRowEntry {
  readonly task: ScheduledTask;
  readonly containerTitle: string;
}

export function filterSchedulesPageTasks<T extends SchedulesRowEntry>(
  entries: readonly T[],
  options: {
    readonly tab: SchedulesTab;
    readonly searchQuery: string;
    readonly timeZone?: string | undefined;
    readonly resolve?: MessageResolver | undefined;
  },
): readonly T[] {
  const needle = options.searchQuery.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    if (!isSchedulesPageTask(entry.task)) return false;
    if (options.tab === "active" && !entry.task.enabled) return false;
    if (options.tab === "paused" && entry.task.enabled) return false;
    if (!needle) return true;
    const cadence = formatCadenceBadge(entry.task.schedule, {
      timeZone: options.timeZone,
      resolve: options.resolve,
    });
    return (
      entry.task.title.toLocaleLowerCase().includes(needle) ||
      entry.task.prompt.toLocaleLowerCase().includes(needle) ||
      entry.containerTitle.toLocaleLowerCase().includes(needle) ||
      cadence.toLocaleLowerCase().includes(needle)
    );
  });
}

export interface LastRunDisplay {
  readonly text: string;
  readonly isMissedCatchUp: boolean;
}

export function formatLastRunDisplay(
  task: Pick<ScheduledTask, "lastRunAt" | "lastRunStatus" | "lastRunMissed">,
  nowMs: number,
  resolve: MessageResolver = m,
): LastRunDisplay {
  if (task.lastRunMissed === true) {
    return {
      text: resolve(msg("Missed - ran on wake")),
      isMissedCatchUp: true,
    };
  }
  if (task.lastRunStatus === "running") {
    return {
      text: resolve(msg("Running")),
      isMissedCatchUp: false,
    };
  }
  if (task.lastRunAt !== null) {
    const relative = formatRelativeTimeLabel(task.lastRunAt, nowMs, resolve);
    return {
      text: relative
        ? resolve(msg("Last ran {relative}", { relative }))
        : resolve(msg("Last ran just now")),
      isMissedCatchUp: false,
    };
  }
  return {
    text: resolve(msg("Never run")),
    isMissedCatchUp: false,
  };
}

export function formatNextRunDisplay(
  task: Pick<ScheduledTask, "enabled" | "nextRunAt">,
  nowMs: number,
  resolve: MessageResolver = m,
): string {
  if (!task.enabled) return resolve(msg("Paused"));
  if (!task.nextRunAt) return resolve(msg("Not scheduled"));
  const targetMs = Date.parse(task.nextRunAt);
  if (!Number.isFinite(targetMs)) return resolve(msg("Not scheduled"));
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return resolve(msg("Due now"));
  const minutes = Math.ceil(diffMs / MINUTE_MS);
  if (minutes < 2) return resolve(msg("Next in under a minute"));
  if (minutes < 60) return resolve(msg("Next in {minutes}m", { minutes }));
  const hours = Math.round(minutes / 60);
  if (hours < 24) return resolve(msg("Next in {hours}h", { hours }));
  return resolve(msg("Next in {days}d", { days: Math.round(hours / 24) }));
}

export function resolveContainerDisplayTitle(
  project:
    | {
        readonly title: string;
        readonly isDefaultChat?: boolean | undefined;
      }
    | null
    | undefined,
): string {
  if (!project) return DEFAULT_CHAT_CONTAINER_TITLE;
  if (project.isDefaultChat === true) return DEFAULT_CHAT_CONTAINER_TITLE;
  const trimmed = project.title.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_CHAT_CONTAINER_TITLE;
}

export function defaultSuggestedRunAt(nowMs: number = Date.now()): {
  readonly runAt: string;
  readonly savedRunAt: string;
} {
  const nextHour = new Date(Math.ceil((nowMs + 5 * MINUTE_MS) / HOUR_MS) * HOUR_MS);
  return {
    runAt: toDateTimeLocalValue(nextHour),
    savedRunAt: nextHour.toISOString(),
  };
}

export function createEmptyScheduleFormDraft(
  projectId: string,
  preset?: {
    readonly frequency?: ScheduleFrequency | undefined;
    readonly title?: string | undefined;
    readonly prompt?: string | undefined;
    readonly nowMs?: number | undefined;
  },
): ScheduleFormDraft {
  const suggested = defaultSuggestedRunAt(preset?.nowMs);
  return {
    editingId: null,
    title: preset?.title ?? "",
    prompt: preset?.prompt ?? "",
    enabled: true,
    frequency: preset?.frequency ?? "daily",
    timeOfDay: "09:00",
    weekdays: new Set([1]),
    dayOfMonth: "1",
    customKind: "interval",
    intervalAmount: "2",
    intervalUnit: "hours",
    runAt: suggested.runAt,
    savedRunAt: suggested.savedRunAt,
    projectId,
  };
}

export function draftFromRecentChat(
  chat: { readonly title: string; readonly projectId: ProjectId } | null,
  fallbackProjectId: string,
  resolve: MessageResolver = m,
  nowMs?: number,
): ScheduleFormDraft {
  if (chat === null) {
    return createEmptyScheduleFormDraft(fallbackProjectId, { nowMs });
  }
  const title = chat.title.trim();
  return createEmptyScheduleFormDraft(chat.projectId, {
    title,
    prompt: title
      ? resolve(msg("Follow up on {title} and summarize what changed.", { title }))
      : "",
    nowMs,
  });
}

export function taskToScheduleFormDraft(task: ScheduledTask): ScheduleFormDraft {
  const base = createEmptyScheduleFormDraft(task.projectId);
  const schedule = task.schedule;
  if (schedule.type === "monthly") {
    return {
      ...base,
      editingId: task.id,
      title: task.title,
      prompt: task.prompt,
      enabled: task.enabled,
      frequency: "monthly",
      timeOfDay: normalizeTimeOfDay(schedule.timeOfDay),
      dayOfMonth: String(schedule.dayOfMonth),
    };
  }
  if (schedule.type === "interval") {
    const isWholeHours = schedule.everyMs >= HOUR_MS && schedule.everyMs % HOUR_MS === 0;
    return {
      ...base,
      editingId: task.id,
      title: task.title,
      prompt: task.prompt,
      enabled: task.enabled,
      frequency: "custom",
      customKind: "interval",
      intervalUnit: isWholeHours ? "hours" : "minutes",
      intervalAmount: String(
        isWholeHours
          ? Math.max(1, schedule.everyMs / HOUR_MS)
          : Math.max(1, Math.round(schedule.everyMs / MINUTE_MS)),
      ),
    };
  }
  if (schedule.type === "once") {
    const parsed = new Date(schedule.runAt);
    return {
      ...base,
      editingId: task.id,
      title: task.title,
      prompt: task.prompt,
      enabled: task.enabled,
      frequency: "custom",
      customKind: "once",
      runAt: Number.isNaN(parsed.getTime()) ? base.runAt : toDateTimeLocalValue(parsed),
      savedRunAt: schedule.runAt,
    };
  }
  if (schedule.type === "fixed_time") {
    const days = [...new Set(schedule.weekdays ?? [])]
      .filter((day) => day >= 0 && day <= 6)
      .toSorted((left, right) => left - right);
    const isEveryDay = days.length === 0 || days.length === 7;
    const isWeekdays = days.length === 5 && days.every((day, index) => day === index + 1);
    return {
      ...base,
      editingId: task.id,
      title: task.title,
      prompt: task.prompt,
      enabled: task.enabled,
      frequency: isEveryDay ? "daily" : isWeekdays ? "weekdays" : "weekly",
      timeOfDay: normalizeTimeOfDay(schedule.timeOfDay),
      weekdays: isEveryDay || isWeekdays ? new Set([1]) : new Set(days),
    };
  }
  return {
    ...base,
    editingId: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
  };
}

function toLegacyDraftForValidation(draft: ScheduleFormDraft): DraftState {
  return {
    editingId: draft.editingId,
    title: draft.title,
    prompt: draft.prompt,
    enabled: draft.enabled,
    scheduleMode:
      draft.frequency === "custom" ? (draft.customKind === "once" ? "once" : "interval") : "fixed",
    intervalMinutes:
      draft.intervalUnit === "hours"
        ? String(Number(draft.intervalAmount) * 60)
        : draft.intervalAmount,
    timeOfDay: draft.timeOfDay,
    runAt: draft.runAt,
    savedRunAt: draft.savedRunAt,
    weekdays: draft.weekdays,
    projectId: draft.projectId,
    threadId: "",
    savedThreadId: "",
    threadMode: "new_thread",
    workspaceMode: "root",
    baseRef: "",
    startFromOrigin: false,
    existingWorktreePath: "",
    modelSelection: null,
    runtimeMode: "full-access",
    interactionMode: "default",
    signatureEnabled: false,
    ...WEBHOOK_SIGNATURE_DEFAULTS,
    signatureSecret: "",
    maxDeliveryAgeMinutes: "",
    replayKey: "",
    coalesceKey: "",
    coalesceWindowSeconds: "",
    filters: [],
    savedFilters: [],
  };
}

export function validateScheduleFormDraft(
  draft: ScheduleFormDraft,
  resolve: MessageResolver = m,
): ReadonlyArray<ScheduleFormValidationError> {
  if (!draft.title.trim()) {
    return [
      {
        title: resolve(msg("Name is required")),
        description: resolve(msg("Give this scheduled task a short name.")),
      },
    ];
  }
  if (!draft.prompt.trim()) {
    return [
      {
        title: resolve(msg("Instructions are required")),
        description: resolve(msg("Describe what this task should do when it runs.")),
      },
    ];
  }
  if (!draft.projectId.trim()) {
    return [
      {
        title: resolve(msg("Notebook is required")),
        description: resolve(msg("Choose where results from this task should land.")),
      },
    ];
  }

  if (draft.frequency === "monthly") {
    const day = Number(draft.dayOfMonth.trim());
    if (!draft.dayOfMonth.trim() || !Number.isInteger(day) || day < 1 || day > 28) {
      return [
        {
          title: resolve(msg("Invalid day of month")),
          description: resolve(msg("Pick a day between 1 and 28 so every month is valid.")),
        },
      ];
    }
    if (!/^([01]?\d|2[0-3]):([0-5]\d)$/.test(draft.timeOfDay.trim())) {
      return [
        {
          title: resolve(msg("Invalid run time")),
          description: resolve(msg("Pick a time.")),
        },
      ];
    }
    return [];
  }

  if (draft.frequency === "weekly" && draft.weekdays.size === 0) {
    return [
      {
        title: resolve(msg("Pick at least one day")),
        description: resolve(msg("Choose which days of the week this task should run.")),
      },
    ];
  }

  if (draft.frequency === "custom" && draft.customKind === "interval") {
    const amount = Number(draft.intervalAmount.trim());
    const unitMs = draft.intervalUnit === "hours" ? HOUR_MS : MINUTE_MS;
    const everyMs = Math.round(amount * unitMs);
    if (
      !Number.isFinite(amount) ||
      !Number.isSafeInteger(everyMs) ||
      everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS
    ) {
      return [
        {
          title: resolve(msg("Invalid interval")),
          description: resolve(msg("Enter an interval of at least one minute.")),
        },
      ];
    }
    return [];
  }

  // Reuse the shared fixed-time and one-time validation from scheduledTasksSettings.logic.ts.
  return scheduleDraftErrors(toLegacyDraftForValidation(draft), resolve);
}

export function buildScheduleFromFormDraft(
  draft: ScheduleFormDraft,
): ScheduledTaskUpsertSchedule | null {
  if (validateScheduleFormDraft(draft).length > 0) return null;
  if (draft.frequency === "daily") {
    return { type: "fixed_time", timeOfDay: normalizeTimeOfDay(draft.timeOfDay) };
  }
  if (draft.frequency === "weekdays") {
    return {
      type: "fixed_time",
      timeOfDay: normalizeTimeOfDay(draft.timeOfDay),
      weekdays: [1, 2, 3, 4, 5],
    };
  }
  if (draft.frequency === "weekly") {
    const days = [...draft.weekdays].toSorted((left, right) => left - right);
    return {
      type: "fixed_time",
      timeOfDay: normalizeTimeOfDay(draft.timeOfDay),
      ...(days.length === 7 ? {} : { weekdays: days }),
    };
  }
  if (draft.frequency === "monthly") {
    return {
      type: "monthly",
      dayOfMonth: Number(draft.dayOfMonth.trim()),
      timeOfDay: normalizeTimeOfDay(draft.timeOfDay),
    };
  }
  if (draft.customKind === "interval") {
    const unitMs = draft.intervalUnit === "hours" ? HOUR_MS : MINUTE_MS;
    const everyMs = Math.round(Number(draft.intervalAmount.trim()) * unitMs);
    return { type: "interval", everyMs };
  }
  const saved = draft.savedRunAt ? new Date(draft.savedRunAt) : null;
  if (saved !== null && toDateTimeLocalValue(saved) === draft.runAt) {
    return { type: "once", runAt: draft.savedRunAt };
  }
  return { type: "once", runAt: new Date(draft.runAt).toISOString() };
}

export function buildSchedulesPageUpsertInput(input: {
  readonly draft: ScheduleFormDraft;
  readonly schedule: ScheduledTaskUpsertSchedule;
  readonly modelSelection: ModelSelection;
  readonly existingTask: ScheduledTask | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode?: ProviderInteractionMode;
}): ScheduledTaskUpsertInput {
  const workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy = input.existingTask
    ?.workspaceStrategy ?? { type: "root" };
  return {
    ...(input.draft.editingId !== null ? { id: input.draft.editingId, requireExisting: true } : {}),
    title: input.draft.title.trim(),
    prompt: input.draft.prompt.trim(),
    enabled: input.draft.enabled,
    schedule: input.schedule,
    projectId: input.draft.projectId as ProjectId,
    threadId: null,
    threadMode:
      input.existingTask !== null ? scheduledTaskThreadMode(input.existingTask) : "new_thread",
    missedRunPolicy: input.existingTask?.missedRunPolicy ?? "run_on_wake",
    workspaceStrategy,
    modelSelection: input.modelSelection,
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode ?? input.existingTask?.interactionMode ?? "default",
    creationSource: "web",
  };
}
