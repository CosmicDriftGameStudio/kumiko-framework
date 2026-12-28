import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { compareByCodepoint } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";

export const streakStateSchema = z.object({
  current: z.number().int().nonnegative(),
  longest: z.number().int().nonnegative(),
  lastDay: z.iso.date().nullable(),
  saves: z.number().int().nonnegative(),
  lastSavedDay: z.iso.date().nullable(),
});

export type StreakState = z.infer<typeof streakStateSchema>;

export const EMPTY_STREAK: Readonly<StreakState> = Object.freeze({
  current: 0,
  longest: 0,
  lastDay: null,
  saves: 0,
  lastSavedDay: null,
});

export type StreakOptions = {
  /** IANA name, e.g. "Europe/Berlin". Default: "UTC". */
  readonly timeZone?: string;
  /** Local hour (0 to 23) at which a new day begins. Default: 0. */
  readonly dayStartHour?: number;
  /**
   * A player who holds no save gets one free once this many days lie between the last saved day and
   * the missed one. Default: saves come from `addStreakSaves` only.
   */
  readonly saveRefillDays?: number;
};

export type StreakDayListOptions = {
  readonly saveRefillDays?: number;
  /** Missed days (YYYY-MM-DD) that were won back with `restoreStreak`, e.g. by a rewarded video. */
  readonly restoredDays?: ReadonlySet<string>;
};

export type StreakFromDays = {
  readonly kind: StreakStatus["kind"];
  readonly current: number;
  readonly longest: number;
  /** The latest day a save covered, including yesterday while today is still open. */
  readonly lastSavedDay: string | null;
  /** Whether a save would cover today if it were missed. */
  readonly saveReady: boolean;
};

export type StreakStatus = {
  readonly kind: "new" | "counted-today" | "open" | "saveable" | "restorable" | "broken";
  /** The length of the run as it stands now; 0 once a day is lost. */
  readonly current: number;
};

export type StreakAdvance = {
  readonly kind: "started" | "already-counted" | "continued" | "saved" | "restarted";
  readonly state: StreakState;
};

export type StreakRestore = {
  readonly kind: "restored" | "not-restorable";
  readonly state: StreakState;
};

/** The calendar day, as YYYY-MM-DD, that `now` (epoch milliseconds) counts for. */
export function streakDayOf(now: number, options: StreakOptions = {}): string {
  const { timeZone = "UTC", dayStartHour = 0 } = options;
  if (!Number.isInteger(dayStartHour) || dayStartHour < 0 || dayStartHour > 23) {
    throw new RangeError(`dayStartHour must be an integer from 0 to 23, got ${dayStartHour}`);
  }
  // Shift the wall-clock time, not the instant: the day must start at the same hour across DST changes.
  return getTemporal()
    .Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .subtract({ hours: dayStartHour })
    .toPlainDate()
    .toString();
}

function daysFrom(earlier: string, later: string): number {
  return getTemporal().PlainDate.from(earlier).until(later, { largestUnit: "day" }).days;
}

function dayBefore(day: string): string {
  return getTemporal().PlainDate.from(day).subtract({ days: 1 }).toString();
}

function assertRefillDays(refillDays: number | undefined): void {
  if (refillDays !== undefined && (!Number.isInteger(refillDays) || refillDays < 1)) {
    throw new RangeError(`saveRefillDays must be a positive integer, got ${refillDays}`);
  }
}

function hasSave(state: StreakState, missedDay: string, refillDays: number | undefined): boolean {
  if (state.saves > 0) return true;
  if (refillDays === undefined) return false;
  return state.lastSavedDay === null || daysFrom(state.lastSavedDay, missedDay) >= refillDays;
}

function statusKindOn(
  state: StreakState,
  today: string,
  refillDays: number | undefined,
): StreakStatus["kind"] {
  assertRefillDays(refillDays);
  if (state.lastDay === null) return "new";
  const gap = daysFrom(state.lastDay, today);
  // A negative gap is a clock that was set back: it must neither extend nor break the run.
  if (gap <= 0) return "counted-today";
  if (gap === 1) return "open";
  if (gap > 2) return "broken";
  return hasSave(state, dayBefore(today), refillDays) ? "saveable" : "restorable";
}

function statusOn(state: StreakState, today: string, refillDays: number | undefined): StreakStatus {
  const kind = statusKindOn(state, today, refillDays);
  const isAlive = kind === "counted-today" || kind === "open" || kind === "saveable";
  return { kind, current: isAlive ? state.current : 0 };
}

export function streakStatus(
  state: StreakState,
  now: number,
  options: StreakOptions = {},
): StreakStatus {
  return statusOn(state, streakDayOf(now, options), options.saveRefillDays);
}

function countDay(state: StreakState, today: string, current: number): StreakState {
  return { ...state, current, longest: Math.max(state.longest, current), lastDay: today };
}

function advanceOn(
  state: StreakState,
  today: string,
  refillDays: number | undefined,
): StreakAdvance {
  switch (statusKindOn(state, today, refillDays)) {
    case "counted-today":
      return { kind: "already-counted", state };
    case "new":
      return { kind: "started", state: countDay(state, today, 1) };
    case "open":
      return { kind: "continued", state: countDay(state, today, state.current + 1) };
    case "saveable":
      return {
        kind: "saved",
        state: {
          ...countDay(state, today, state.current + 1),
          // A refilled save is never stored, so there is nothing to take off.
          saves: Math.max(state.saves - 1, 0),
          lastSavedDay: dayBefore(today),
        },
      };
    case "restorable":
    case "broken":
      return { kind: "restarted", state: countDay(state, today, 1) };
  }
}

/** Counts `now` as a day played. Calling it again on the same day changes nothing. */
export function advanceStreak(
  state: StreakState,
  now: number,
  options: StreakOptions = {},
): StreakAdvance {
  return advanceOn(state, streakDayOf(now, options), options.saveRefillDays);
}

function restoreOn(
  state: StreakState,
  today: string,
  refillDays: number | undefined,
): StreakRestore {
  if (statusKindOn(state, today, refillDays) !== "restorable") {
    return { kind: "not-restorable", state };
  }
  return { kind: "restored", state: { ...state, lastDay: dayBefore(today) } };
}

/**
 * Closes a one-day gap without using a save, for a rescue the player earns afterwards. Only possible
 * on the day after the missed one and before that day is counted.
 */
export function restoreStreak(
  state: StreakState,
  now: number,
  options: StreakOptions = {},
): StreakRestore {
  return restoreOn(state, streakDayOf(now, options), options.saveRefillDays);
}

export function addStreakSaves(state: StreakState, count: number): StreakState {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`count must be a positive integer, got ${count}`);
  }
  return { ...state, saves: state.saves + count };
}

function restoreIfWon(
  state: StreakState,
  day: string,
  { saveRefillDays, restoredDays }: StreakDayListOptions,
): StreakState {
  return restoredDays?.has(dayBefore(day)) ? restoreOn(state, day, saveRefillDays).state : state;
}

function replayDays(days: Iterable<string>, options: StreakDayListOptions) {
  let state: StreakState = EMPTY_STREAK;
  const runLengths = [...new Set(days)].sort(compareByCodepoint).map((day) => {
    state = advanceOn(restoreIfWon(state, day, options), day, options.saveRefillDays).state;
    return state.current;
  });
  return { state, runLengths };
}

/** The length of the run at each played day (YYYY-MM-DD), oldest day first. */
export function streakRunLengths(
  days: Iterable<string>,
  options: StreakDayListOptions = {},
): number[] {
  return replayDays(days, options).runLengths;
}

/**
 * The run as it stands on `today`, worked out from the list of played days instead of a stored state.
 * A today that is not played yet does not break it.
 */
export function streakFromDays(
  days: Iterable<string>,
  today: string,
  options: StreakDayListOptions = {},
): StreakFromDays {
  const state = restoreIfWon(replayDays(days, options).state, today, options);
  const { kind, current } = statusOn(state, today, options.saveRefillDays);
  // A save that today's play would use already shows as used.
  const shown = kind === "saveable" ? advanceOn(state, today, options.saveRefillDays).state : state;
  return {
    kind,
    current,
    longest: state.longest,
    lastSavedDay: shown.lastSavedDay,
    saveReady: hasSave(shown, today, options.saveRefillDays),
  };
}
