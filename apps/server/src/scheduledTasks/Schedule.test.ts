import { ScheduledTaskSchedule } from "@von/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  isMissedFixedTimeRun,
  isOverdueBeyondGrace,
  isSameSchedule,
  nextScheduledRunAt,
} from "./Schedule.ts";

const utc = (iso: string) => DateTime.makeUnsafe(iso);

describe("monthly schedules", () => {
  it("picks the current month when the day and time are still ahead", () => {
    const next = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 15, timeOfDay: "09:30" },
      utc("2026-03-10T08:00:00Z"),
    );
    expect(next).not.toBeNull();
    expect(DateTime.formatIso(next!)).toBe("2026-03-15T09:30:00.000Z");
  });

  it("rolls to the next month when the current month occurrence is at or before from", () => {
    const exact = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 15, timeOfDay: "09:30" },
      utc("2026-03-15T09:30:00Z"),
    );
    expect(exact).not.toBeNull();
    expect(DateTime.formatIso(exact!)).toBe("2026-04-15T09:30:00.000Z");

    const passed = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 1, timeOfDay: "08:00" },
      utc("2026-03-01T08:01:00Z"),
    );
    expect(passed).not.toBeNull();
    expect(DateTime.formatIso(passed!)).toBe("2026-04-01T08:00:00.000Z");
  });

  it("handles month rollover from the 31st into February without skipping February", () => {
    const next28 = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 28, timeOfDay: "09:00" },
      utc("2026-01-31T10:00:00Z"),
    );
    expect(next28).not.toBeNull();
    expect(DateTime.formatIso(next28!)).toBe("2026-02-28T09:00:00.000Z");

    const next15 = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 15, timeOfDay: "09:00" },
      utc("2026-01-31T10:00:00Z"),
    );
    expect(next15).not.toBeNull();
    expect(DateTime.formatIso(next15!)).toBe("2026-02-15T09:00:00.000Z");
  });

  it("handles year rollover from December to January", () => {
    const next = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" },
      utc("2026-12-20T12:00:00Z"),
    );
    expect(next).not.toBeNull();
    expect(DateTime.formatIso(next!)).toBe("2027-01-01T09:00:00.000Z");
  });

  it("handles leap year February 29 rolling cleanly to March 28", () => {
    const next = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 28, timeOfDay: "09:00" },
      utc("2028-02-29T10:00:00Z"),
    );
    expect(next).not.toBeNull();
    expect(DateTime.formatIso(next!)).toBe("2028-03-28T09:00:00.000Z");
  });

  it("enforces the 1..28 cap in both the contract schema and runtime calculation", () => {
    const decode = Schema.decodeUnknownSync(ScheduledTaskSchedule);
    expect(() => decode({ type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" })).not.toThrow();
    expect(() => decode({ type: "monthly", dayOfMonth: 28, timeOfDay: "09:00" })).not.toThrow();
    expect(() => decode({ type: "monthly", dayOfMonth: 0, timeOfDay: "09:00" })).toThrow();
    expect(() => decode({ type: "monthly", dayOfMonth: 29, timeOfDay: "09:00" })).toThrow();
    expect(() => decode({ type: "monthly", dayOfMonth: 31, timeOfDay: "09:00" })).toThrow();

    // Runtime defensive cap if raw data exceeds 28.
    const capped = nextScheduledRunAt(
      { type: "monthly", dayOfMonth: 31, timeOfDay: "09:00" },
      utc("2026-02-01T08:00:00Z"),
    );
    expect(capped).not.toBeNull();
    expect(DateTime.formatIso(capped!)).toBe("2026-02-28T09:00:00.000Z");
  });

  it("compares monthly schedules in isSameSchedule", () => {
    expect(
      isSameSchedule(
        { type: "monthly", dayOfMonth: 5, timeOfDay: "09:00" },
        { type: "monthly", dayOfMonth: 5, timeOfDay: "9:00" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "monthly", dayOfMonth: 5, timeOfDay: "09:00" },
        { type: "monthly", dayOfMonth: 6, timeOfDay: "09:00" },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "monthly", dayOfMonth: 5, timeOfDay: "09:00" },
        { type: "monthly", dayOfMonth: 5, timeOfDay: "10:00" },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "monthly", dayOfMonth: 5, timeOfDay: "09:00" },
        { type: "fixed_time", timeOfDay: "09:00" },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00" },
        { type: "monthly", dayOfMonth: 5, timeOfDay: "09:00" },
      ),
    ).toBe(false);
  });

  it("marks monthly and fixed_time runs missed only after the 10-minute grace window", () => {
    const due = utc("2026-05-01T09:00:00Z");
    const withinGrace = utc("2026-05-01T09:10:00Z");
    const pastGrace = utc("2026-05-01T09:10:01Z");

    expect(isOverdueBeyondGrace(due, withinGrace)).toBe(false);
    expect(isOverdueBeyondGrace(due, pastGrace)).toBe(true);

    const monthly: ScheduledTaskSchedule = { type: "monthly", dayOfMonth: 1, timeOfDay: "09:00" };
    const fixed: ScheduledTaskSchedule = { type: "fixed_time", timeOfDay: "09:00" };
    const interval: ScheduledTaskSchedule = { type: "interval", everyMs: 3_600_000 };

    expect(isMissedFixedTimeRun(monthly, due, withinGrace)).toBe(false);
    expect(isMissedFixedTimeRun(monthly, due, pastGrace)).toBe(true);
    expect(isMissedFixedTimeRun(fixed, due, withinGrace)).toBe(false);
    expect(isMissedFixedTimeRun(fixed, due, pastGrace)).toBe(true);
    expect(isMissedFixedTimeRun(interval, due, pastGrace)).toBe(false);
  });
});
