import { Temporal } from "@cosmicdrift/kumiko-types/temporal";

export type AbsencePeriod = {
  // Calendar days as ISO text (YYYY-MM-DD), both ends included.
  readonly startsOn: string;
  readonly endsOn: string;
  readonly cancelledAt: Temporal.Instant | null;
};

// Absence is computed from the days, never stored: today is the calendar day in the tenant's own zone.
export function isAbsenceActive(absence: AbsencePeriod, today: Temporal.PlainDate): boolean {
  if (absence.cancelledAt !== null) return false;
  return (
    Temporal.PlainDate.compare(today, Temporal.PlainDate.from(absence.startsOn)) >= 0 &&
    Temporal.PlainDate.compare(today, Temporal.PlainDate.from(absence.endsOn)) <= 0
  );
}
