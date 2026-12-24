import { MIN_SCHEDULED_TASK_INTERVAL_MS, type ScheduledTaskSchedule } from "@von/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const MINUTE_MS = 60_000;
const MAX_MONTHLY_DAY = 28;

export function parseTimeOfDay(value: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function clampMonthlyDay(dayOfMonth: number): number | null {
  if (!Number.isFinite(dayOfMonth)) return null;
  const whole = Math.trunc(dayOfMonth);
  if (whole < 1) return 1;
  if (whole > MAX_MONTHLY_DAY) return MAX_MONTHLY_DAY;
  return whole;
}

export function nextScheduledRunAt(
  schedule: ScheduledTaskSchedule,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  if (schedule.type === "webhook") return null;
  if (schedule.type === "once") {
    const runAt = DateTime.make(schedule.runAt);
    return Option.isSome(runAt) &&
      DateTime.toEpochMillis(runAt.value) > DateTime.toEpochMillis(from)
      ? runAt.value
      : null;
  }
  if (schedule.type === "interval") {
    // Intervals advance elapsed time, including across daylight-saving changes.
    return DateTime.addDuration(from, Math.max(schedule.everyMs, MIN_SCHEDULED_TASK_INTERVAL_MS));
  }
  if (schedule.type === "monthly") {
    const time = parseTimeOfDay(schedule.timeOfDay);
    const day = clampMonthlyDay(schedule.dayOfMonth);
    if (time === null || day === null) return null;
    const parts = DateTime.toParts(from);
    for (let monthOffset = 0; monthOffset <= 2; monthOffset += 1) {
      const zeroBasedMonth = parts.month - 1 + monthOffset;
      const year = parts.year + Math.floor(zeroBasedMonth / 12);
      const month = (zeroBasedMonth % 12) + 1;
      const candidate = DateTime.setParts(from, {
        year,
        month,
        day,
        hour: time.hour,
        minute: time.minute,
        second: 0,
        millisecond: 0,
      });
      if (DateTime.toEpochMillis(candidate) > DateTime.toEpochMillis(from)) {
        return candidate;
      }
    }
    return null;
  }

  const time = parseTimeOfDay(schedule.timeOfDay);
  if (time === null) return null;
  const weekdays =
    schedule.weekdays && schedule.weekdays.length > 0 ? new Set(schedule.weekdays) : null;
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = DateTime.setParts(DateTime.add(from, { days: offset }), {
      hour: time.hour,
      minute: time.minute,
      second: 0,
      millisecond: 0,
    });
    if (DateTime.toEpochMillis(candidate) <= DateTime.toEpochMillis(from)) continue;
    if (weekdays !== null && !weekdays.has(DateTime.toParts(candidate).weekDay)) continue;
    return candidate;
  }
  return null;
}

function weekdayKey(weekdays: ReadonlyArray<number> | undefined): string {
  const unique = [...new Set(weekdays ?? [])].toSorted((x, y) => x - y);
  if (unique.length === 0 || unique.length === 7) return "daily";
  return unique.join(",");
}

export function isSameSchedule(a: ScheduledTaskSchedule, b: ScheduledTaskSchedule): boolean {
  if (a.type === "interval") {
    return b.type === "interval" && a.everyMs === b.everyMs;
  }
  if (a.type === "webhook") return b.type === "webhook";
  if (a.type === "once") return b.type === "once" && Date.parse(a.runAt) === Date.parse(b.runAt);
  if (a.type === "monthly") {
    if (b.type !== "monthly") return false;
    const aTime = parseTimeOfDay(a.timeOfDay);
    const bTime = parseTimeOfDay(b.timeOfDay);
    return (
      aTime !== null &&
      bTime !== null &&
      clampMonthlyDay(a.dayOfMonth) === clampMonthlyDay(b.dayOfMonth) &&
      aTime.hour === bTime.hour &&
      aTime.minute === bTime.minute
    );
  }
  if (b.type !== "fixed_time") return false;
  // Compare parsed times so padded-hour edits do not reschedule pending runs.
  const aTime = parseTimeOfDay(a.timeOfDay);
  const bTime = parseTimeOfDay(b.timeOfDay);
  return (
    aTime !== null &&
    bTime !== null &&
    aTime.hour === bTime.hour &&
    aTime.minute === bTime.minute &&
    weekdayKey(a.weekdays) === weekdayKey(b.weekdays)
  );
}

const MISSED_FIXED_TIME_GRACE_MS = 10 * MINUTE_MS;

export function isOverdueBeyondGrace(dueAt: DateTime.DateTime, now: DateTime.DateTime): boolean {
  return DateTime.toEpochMillis(now) - DateTime.toEpochMillis(dueAt) > MISSED_FIXED_TIME_GRACE_MS;
}

export function isMissedFixedTimeRun(
  schedule: ScheduledTaskSchedule,
  dueAt: DateTime.DateTime,
  now: DateTime.DateTime,
): boolean {
  if (schedule.type !== "fixed_time" && schedule.type !== "monthly") return false;
  return isOverdueBeyondGrace(dueAt, now);
}
