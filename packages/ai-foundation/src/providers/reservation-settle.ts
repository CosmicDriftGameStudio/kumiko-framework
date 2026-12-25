import type { CalendarCapUsageReservation } from "@cosmicdrift/kumiko-bundled-features/cap-counter";

export const SETTLE_ATTEMPTS = 3;

const resolvedReservations = new WeakSet<CalendarCapUsageReservation>();

export type SettleAttempt =
  | { readonly state: "already-resolved" }
  | { readonly state: "done" }
  | { readonly state: "failed"; readonly error: unknown };

/**
 * Settles with the actual amount (or releases when there is none), retrying a failed attempt:
 * settle keeps a tombstone per reservation id, so repeating it after a lost ack books nothing twice.
 * A reservation is resolved once; a second call is a no-op instead of failing on the handle's own
 * settled guard and booking the usage again.
 */
export async function settleWithRetry(
  reservation: CalendarCapUsageReservation,
  actualAmount: number | undefined,
): Promise<SettleAttempt> {
  if (resolvedReservations.has(reservation)) return { state: "already-resolved" };
  resolvedReservations.add(reservation);
  let lastError: unknown;
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt++) {
    try {
      if (actualAmount !== undefined) await reservation.settle(actualAmount);
      else await reservation.release();
      return { state: "done" };
    } catch (error) {
      lastError = error;
    }
  }
  return { state: "failed", error: lastError };
}
