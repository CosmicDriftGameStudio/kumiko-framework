import { describe, expect, test } from "bun:test";
import {
  addStreakSaves,
  advanceStreak,
  EMPTY_STREAK,
  restoreStreak,
  type StreakOptions,
  type StreakState,
  streakDayOf,
  streakFromDays,
  streakRunLengths,
  streakStateSchema,
  streakStatus,
} from "../index.ts";

const at = (iso: string) => Date.parse(iso);
const noon = (day: number) => Date.UTC(2026, 10, day, 12);
const dayName = (day: number) => streakDayOf(noon(day));
const play = (days: readonly number[], start: StreakState = EMPTY_STREAK) =>
  days.reduce((state, day) => advanceStreak(state, noon(day)).state, start);

describe("advanceStreak", () => {
  test("counts consecutive days and names what happened", () => {
    const first = advanceStreak(EMPTY_STREAK, noon(1));
    expect(first).toMatchObject({ kind: "started", state: { current: 1, longest: 1 } });
    const second = advanceStreak(first.state, noon(2));
    expect(second).toMatchObject({ kind: "continued", state: { current: 2, longest: 2 } });
    const again = advanceStreak(second.state, at("2026-11-02T23:59:59Z"));
    expect(again).toEqual({ kind: "already-counted", state: second.state });
  });

  test("one missed day without a save starts over and keeps the longest run", () => {
    const next = advanceStreak(play([1, 2, 3]), noon(5));
    expect(next).toMatchObject({ kind: "restarted", state: { current: 1, longest: 3 } });
  });

  test("one missed day with a save keeps the run and does not count the missed day", () => {
    const next = advanceStreak(addStreakSaves(play([1, 2, 3]), 1), noon(5));
    expect(next).toMatchObject({
      kind: "saved",
      state: { current: 4, longest: 4, saves: 0, lastSavedDay: dayName(4) },
    });
  });

  test("two missed days end the run and keep the saves", () => {
    const next = advanceStreak(addStreakSaves(play([1, 2]), 2), noon(5));
    expect(next).toMatchObject({ kind: "restarted", state: { current: 1, saves: 2 } });
  });

  test("a clock set back neither extends nor breaks the run", () => {
    const state = addStreakSaves(play([9, 10]), 1);
    for (const day of [9, 3, 1]) {
      expect(advanceStreak(state, noon(day))).toEqual({ kind: "already-counted", state });
      expect(streakStatus(state, noon(day))).toEqual({ kind: "counted-today", current: 2 });
    }
    expect(advanceStreak(state, noon(11)).state.current).toBe(3);
  });

  test("the state survives a round trip through JSON", () => {
    const state = advanceStreak(addStreakSaves(play([1]), 1), noon(3)).state;
    expect(streakStateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(streakStateSchema.parse({ ...EMPTY_STREAK })).toEqual(EMPTY_STREAK);
    expect(streakStateSchema.safeParse({ ...state, lastDay: "yesterday" }).success).toBe(false);
  });

  test("refuses a save count that is not a positive integer", () => {
    for (const count of [0, -1, 1.5]) {
      expect(() => addStreakSaves(EMPTY_STREAK, count)).toThrow(RangeError);
    }
  });
});

describe("day change", () => {
  const kindAfter = (first: string, second: string, options: StreakOptions) =>
    advanceStreak(advanceStreak(EMPTY_STREAK, at(first), options).state, at(second), options).kind;

  test("follows a time zone east of UTC", () => {
    const options = { timeZone: "Asia/Tokyo" };
    expect(kindAfter("2026-11-30T14:59:00Z", "2026-11-30T15:00:00Z", options)).toBe("continued");
    expect(kindAfter("2026-11-30T15:00:00Z", "2026-12-01T14:59:00Z", options)).toBe(
      "already-counted",
    );
  });

  test("follows a time zone west of UTC", () => {
    const options = { timeZone: "America/Los_Angeles" };
    expect(kindAfter("2026-12-01T07:59:00Z", "2026-12-01T08:00:00Z", options)).toBe("continued");
    expect(kindAfter("2026-11-30T23:00:00Z", "2026-12-01T01:00:00Z", options)).toBe(
      "already-counted",
    );
  });

  test("moves with daylight saving time", () => {
    const options = { timeZone: "Europe/Berlin" };
    expect(kindAfter("2027-03-28T10:00:00Z", "2027-03-28T22:30:00Z", options)).toBe("continued");
    expect(kindAfter("2026-10-24T22:30:00Z", "2026-10-25T22:30:00Z", options)).toBe(
      "already-counted",
    );
  });

  test("keeps the start hour on the wall clock on the day the clocks change", () => {
    const options = { timeZone: "Europe/Berlin", dayStartHour: 4 };
    expect(streakDayOf(at("2027-03-28T01:59:00Z"), options)).toBe("2027-03-27");
    expect(streakDayOf(at("2027-03-28T02:00:00Z"), options)).toBe("2027-03-28");
    expect(streakDayOf(at("2026-10-25T02:59:00Z"), options)).toBe("2026-10-24");
    expect(streakDayOf(at("2026-10-25T03:00:00Z"), options)).toBe("2026-10-25");
  });

  test("refuses a start hour outside the day", () => {
    for (const dayStartHour of [-1, 24, 1.5]) {
      expect(() => streakDayOf(noon(1), { dayStartHour })).toThrow(RangeError);
    }
  });
});

describe("streakStatus and restoreStreak", () => {
  test("shows the run without counting today", () => {
    const state = play([1, 2]);
    expect(streakStatus(EMPTY_STREAK, noon(1))).toEqual({ kind: "new", current: 0 });
    expect(streakStatus(state, noon(3))).toEqual({ kind: "open", current: 2 });
    expect(streakStatus(addStreakSaves(state, 1), noon(4))).toEqual({
      kind: "saveable",
      current: 2,
    });
    expect(streakStatus(state, noon(4))).toEqual({ kind: "restorable", current: 0 });
    expect(streakStatus(state, noon(5))).toEqual({ kind: "broken", current: 0 });
  });

  test("restores a one-day gap before today is counted", () => {
    const restored = restoreStreak(play([1, 2]), noon(4));
    expect(restored).toMatchObject({ kind: "restored", state: { current: 2 } });
    expect(restored.state.lastSavedDay).toBeNull();
    expect(advanceStreak(restored.state, noon(4))).toMatchObject({
      kind: "continued",
      state: { current: 3 },
    });
  });

  test("restores nothing when a save covers the gap, the gap is longer or today is counted", () => {
    for (const [state, day] of [
      [addStreakSaves(play([1, 2]), 1), 4],
      [play([1, 2]), 5],
      [play([1, 2, 4]), 4],
      [play([1, 2]), 3],
    ] as const) {
      expect(restoreStreak(state, noon(day))).toEqual({ kind: "not-restorable", state });
    }
  });
});

describe("saveRefillDays", () => {
  const weekly = { saveRefillDays: 7 };
  const run = (days: readonly number[]) =>
    days.reduce<StreakState>(
      (state, day) => advanceStreak(state, noon(day), weekly).state,
      EMPTY_STREAK,
    );

  test("covers the older gap, not a second one inside the week", () => {
    expect(run([1, 2, 4, 6])).toMatchObject({ current: 1, longest: 3, saves: 0 });
    expect(run([1, 3, 6, 8])).toMatchObject({ current: 1, longest: 2 });
  });

  test("covers a second gap a week after the first", () => {
    expect(run([1, 3, 4, 5, 6, 7, 8, 10])).toMatchObject({ current: 8, longest: 8, saves: 0 });
  });

  test("a refilled save goes first, so nothing is restored", () => {
    const state = run([1, 2]);
    expect(streakStatus(state, noon(4), weekly)).toEqual({ kind: "saveable", current: 2 });
    expect(restoreStreak(state, noon(4), weekly)).toEqual({ kind: "not-restorable", state });
  });

  test("uses a granted save before the free one and restarts the wait", () => {
    const state = addStreakSaves(run([1, 2]), 1);
    const saved = advanceStreak(state, noon(4), weekly).state;
    expect(saved).toMatchObject({ saves: 0, lastSavedDay: dayName(3) });
    expect(streakStatus(saved, noon(6), weekly).kind).toBe("restorable");
  });

  test("refuses a wait that is not a positive integer", () => {
    for (const saveRefillDays of [0, -1, 1.5]) {
      expect(() => streakStatus(EMPTY_STREAK, noon(1), { saveRefillDays })).toThrow(RangeError);
      expect(() => streakFromDays([], dayName(1), { saveRefillDays })).toThrow(RangeError);
    }
  });
});

describe("a run worked out from the played days", () => {
  const days = (...numbers: readonly number[]) => numbers.map(dayName);

  test("sorts the days, counts each once and names the run length at each", () => {
    expect(streakRunLengths(days(5, 1, 2, 2, 6))).toEqual([1, 2, 1, 2]);
    expect(streakRunLengths([])).toEqual([]);
  });

  test("applies refilled saves and restored days along the way", () => {
    const options = { saveRefillDays: 7, restoredDays: new Set(days(6)) };
    const played = days(1, 2, 3, 5, 7, 8);
    expect(streakRunLengths(played, options)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(streakFromDays(played, dayName(8), options)).toEqual({
      kind: "counted-today",
      current: 6,
      longest: 6,
      lastSavedDay: dayName(4),
      saveReady: false,
    });
  });

  test("shows the save that an open today would use", () => {
    expect(streakFromDays(days(1, 2), dayName(4), { saveRefillDays: 7 })).toEqual({
      kind: "saveable",
      current: 2,
      longest: 2,
      lastSavedDay: dayName(3),
      saveReady: false,
    });
  });

  test("keeps a run whose missed yesterday was restored", () => {
    expect(streakFromDays(days(1, 2), dayName(4))).toMatchObject({
      kind: "restorable",
      current: 0,
      longest: 2,
    });
    expect(
      streakFromDays(days(1, 2), dayName(4), { restoredDays: new Set(days(3)) }),
    ).toMatchObject({ kind: "open", current: 2, lastSavedDay: null });
  });
});
