import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { isSameSchedule, nextScheduledRunAt, parseCronExpression } from "./Schedule.ts";

describe("scheduled task schedule calculation", () => {
  it("skips to the next matching fixed-time weekday", () => {
    const next = nextScheduledRunAt(
      { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
      DateTime.makeZonedUnsafe(
        {
          year: 2026,
          month: 7,
          day: 3,
          hour: 10,
          minute: 0,
          second: 0,
          millisecond: 0,
        },
        { timeZone: "America/Los_Angeles", adjustForTimeZone: true },
      ),
    );
    const parts = next ? DateTime.toParts(next) : null;
    expect(parts?.weekDay).toBe(1);
    expect(parts?.hour).toBe(9);
    expect(parts?.minute).toBe(0);
  });

  it("does not lose a Saturday run when a clock change skips the starting wall hour", () => {
    const next = nextScheduledRunAt(
      { type: "fixed_time", timeOfDay: "09:00", weekdays: [6] },
      // Friday at 23:30. The following Saturday has no 23:30 because the clock jumps to Sunday.
      DateTime.makeZonedUnsafe("2026-03-28T01:30:00.000Z", { timeZone: "America/Nuuk" }),
    );
    expect(next ? DateTime.formatIso(next) : null).toBe("2026-03-28T11:00:00.000Z");
  });

  it.each([
    { from: "2026-11-01T05:00:00.000Z", expected: "2026-11-01T05:30:00.000Z" },
    { from: "2026-11-01T05:31:00.000Z", expected: "2026-11-08T06:30:00.000Z" },
    { from: "2026-11-01T06:00:00.000Z", expected: "2026-11-08T06:30:00.000Z" },
  ])("schedules a repeated fall-back time once from $from", ({ from, expected }) => {
    const next = nextScheduledRunAt(
      { type: "fixed_time", timeOfDay: "01:30", weekdays: [0] },
      DateTime.makeZonedUnsafe(from, { timeZone: "America/New_York" }),
    );
    expect(next ? DateTime.formatIso(next) : null).toBe(expected);
  });

  it("keeps an interval on the cadence of the slot that was due", () => {
    const hourly = { type: "interval", everyMs: 3_600_000 } as const;
    const dueAt = DateTime.makeUnsafe("2026-07-01T09:00:00.000Z");
    const at = (iso: string) =>
      DateTime.formatIso(
        nextScheduledRunAt(hourly, DateTime.makeUnsafe(iso), dueAt) ?? DateTime.makeUnsafe(0),
      );
    // A run that started late still leads to the next whole slot.
    expect(at("2026-07-01T09:00:02.000Z")).toBe("2026-07-01T10:00:00.000Z");
    // After a long delay, slots that already passed are skipped, not run back to back.
    expect(at("2026-07-01T11:30:00.000Z")).toBe("2026-07-01T12:00:00.000Z");
    // A slot still ahead, such as one saved by an edit during the run, is kept.
    expect(at("2026-07-01T08:59:00.000Z")).toBe("2026-07-01T09:00:00.000Z");
  });

  it("compares schedules structurally", () => {
    expect(
      isSameSchedule(
        { type: "once", runAt: "2026-11-01T03:00:00-05:00" },
        { type: "once", runAt: "2026-11-01T08:00:00.000Z" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule({ type: "interval", everyMs: 60_000 }, { type: "interval", everyMs: 60_000 }),
    ).toBe(true);
    expect(
      isSameSchedule({ type: "interval", everyMs: 60_000 }, { type: "interval", everyMs: 30_000 }),
    ).toBe(true);
    expect(
      isSameSchedule({ type: "interval", everyMs: 60_000 }, { type: "interval", everyMs: 120_000 }),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [5, 1] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 5, 5] },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00" },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [] },
        { type: "fixed_time", timeOfDay: "09:00" },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2] },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 3] },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "fixed_time", timeOfDay: "09:00" },
        { type: "fixed_time", timeOfDay: "09:30" },
      ),
    ).toBe(false);
    expect(
      isSameSchedule(
        { type: "interval", everyMs: 60_000 },
        { type: "fixed_time", timeOfDay: "09:00" },
      ),
    ).toBe(false);
  });

  it("calculates cron schedules like Orca's template defaults", () => {
    const zoned = (parts: {
      year: number;
      month: number;
      day: number;
      hour: number;
      minute: number;
    }) =>
      DateTime.makeZonedUnsafe(
        { ...parts, second: 0, millisecond: 0 },
        { timeZone: "America/Los_Angeles", adjustForTimeZone: true },
      );
    const next = (expression: string, from: ReturnType<typeof zoned>) =>
      nextScheduledRunAt({ type: "cron", expression }, from);

    const monday = next("0 9 * * 1", zoned({ year: 2026, month: 7, day: 3, hour: 10, minute: 0 }));
    expect(monday ? DateTime.toParts(monday) : null).toMatchObject({
      month: 7,
      day: 6,
      weekDay: 1,
      hour: 9,
      minute: 0,
    });

    const twoHourly = next(
      "0 9-17/2 * * 1-5",
      zoned({ year: 2026, month: 7, day: 6, hour: 10, minute: 0 }),
    );
    expect(twoHourly ? DateTime.toParts(twoHourly) : null).toMatchObject({
      day: 6,
      hour: 11,
      minute: 0,
    });

    const monthly = next("0 9 1 * *", zoned({ year: 2026, month: 7, day: 3, hour: 10, minute: 0 }));
    expect(monthly ? DateTime.toParts(monthly) : null).toMatchObject({
      month: 8,
      day: 1,
      hour: 9,
      minute: 0,
    });

    const weekdayAfternoon = next(
      "0 14 * * 1-5",
      zoned({ year: 2026, month: 7, day: 3, hour: 15, minute: 0 }),
    );
    expect(weekdayAfternoon ? DateTime.toParts(weekdayAfternoon) : null).toMatchObject({
      day: 6,
      hour: 14,
      minute: 0,
    });

    expect(
      nextScheduledRunAt(
        { type: "cron", expression: "not cron" },
        zoned({ year: 2026, month: 7, day: 3, hour: 10, minute: 0 }),
      ),
    ).toBeNull();
    expect(parseCronExpression("0 9-17/2 * * 1-5")).not.toBeNull();
    expect(parseCronExpression("61 9 * * *")).toBeNull();
    expect(
      isSameSchedule(
        { type: "cron", expression: "0 9 * * 1" },
        { type: "cron", expression: " 0 9 * * 1 " },
      ),
    ).toBe(true);
    expect(
      isSameSchedule(
        { type: "cron", expression: "0 9 * * 1" },
        { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
      ),
    ).toBe(false);
  });
});
