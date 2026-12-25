// The monthly cap check shared by read-aloud and transcription metering: a used-up cap throws the
// framework's CapExceededError, which answers 429 with Retry-After at the start of the next month.

import {
  bookCapUsage,
  CAP_TOLERANCES,
  type CalendarCapReservationHandle,
  type CalendarCapUsageReservation,
  type CapToleranceProfileName,
  calendarCapReservationHandle,
  enforceCap,
  reserveCalendarCapUsage,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { type AiProviderContext, hasOutsideTransaction } from "../ai-provider-context.ts";
import { SETTLE_ATTEMPTS, settleWithRetry } from "./reservation-settle.ts";

export type MonthlyCap = {
  readonly capName: string;
  /** Start of a calendar month: the cap resets at the start of the next one. */
  readonly periodStartIso: string;
  readonly limit: number;
  /** Units about to be booked in one go; default 1. */
  readonly amount?: number;
  readonly i18nKey: string;
  /** Tolerance above the limit; default burstable. hardSlot throws exactly at the limit. */
  readonly profile?: CapToleranceProfileName;
  /** Reserve at most what the hard stop still leaves, so an estimate that overshoots does not refuse a call that fits. */
  readonly clampToHeadroom?: boolean;
};

/** Throws when the cap is used up; otherwise returns the counter as the last booked unit sees it. */
export async function enforceMonthlyCap(ctx: AiProviderContext, cap: MonthlyCap): Promise<number> {
  const result = await enforceCap(ctx, {
    capName: cap.capName,
    periodStartIso: cap.periodStartIso,
    limit: cap.limit,
    profile: cap.profile ?? "burstable",
    i18nKey: cap.i18nKey,
    ...(cap.amount !== undefined && { amount: cap.amount }),
  });
  return result.value;
}

/**
 * Reserves the units before the paid call, so parallel calls cannot all pass a check-then-book gap.
 * Settle with the actual units after a successful call, release when the call failed.
 */
export async function reserveMonthlyCap(
  ctx: AiProviderContext,
  cap: MonthlyCap,
): Promise<CalendarCapUsageReservation> {
  const profile = cap.profile ?? "burstable";
  let amount = cap.amount ?? 1;
  if (cap.clampToHeadroom) {
    // Throws when the cap is already used up; a lost race against another reservation fails the guard below.
    const booked = await enforceMonthlyCap(ctx, {
      capName: cap.capName,
      periodStartIso: cap.periodStartIso,
      limit: cap.limit,
      i18nKey: cap.i18nKey,
      profile,
    });
    const hardStop = Math.ceil(cap.limit * CAP_TOLERANCES[profile].hard);
    amount = Math.max(1, Math.min(amount, hardStop - booked));
  }
  return reserveCalendarCapUsage(ctx, {
    capName: cap.capName,
    periodStartIso: cap.periodStartIso,
    limit: cap.limit,
    profile,
    i18nKey: cap.i18nKey,
    amount,
    outsideTransaction: hasOutsideTransaction(ctx),
  });
}

/** Addresses an earlier reservation by id, from a request other than the one that reserved. */
export function monthlyCapReservationHandle(
  ctx: AiProviderContext,
  reservationId: string,
  cap: Pick<MonthlyCap, "capName" | "periodStartIso">,
): CalendarCapReservationHandle {
  return calendarCapReservationHandle(ctx, reservationId, {
    capName: cap.capName,
    periodStartIso: cap.periodStartIso,
    outsideTransaction: hasOutsideTransaction(ctx),
  });
}

/**
 * The call is already paid when this runs, so a failed settle never fails it. An unsettled
 * reservation would be swept by its TTL and take the usage with it, hence the direct booking.
 */
export async function settleMonthlyCapReservation(
  ctx: AiProviderContext,
  reservation: CalendarCapUsageReservation,
  cap: Pick<MonthlyCap, "capName" | "periodStartIso">,
  actualAmount: number,
  bookDirectly: typeof bookCapUsage = bookCapUsage,
): Promise<void> {
  const attempt = await settleWithRetry(reservation, actualAmount);
  // skip: resolved by an earlier call, the usage is already accounted for
  if (attempt.state !== "failed") return;
  ctx.obs.log.error("ai-foundation: settling cap reservation failed, booking directly", {
    capName: cap.capName,
    reserved: reservation.amount,
    actualAmount,
    attempts: SETTLE_ATTEMPTS,
    errorName: attempt.error instanceof Error ? attempt.error.name : typeof attempt.error,
  });
  try {
    const booked = await bookDirectly(ctx, {
      capName: cap.capName,
      periodStartIso: cap.periodStartIso,
      amount: actualAmount,
      outsideTransaction: hasOutsideTransaction(ctx),
    });
    // Kept open on a rejected booking: the reservation is the only record of the usage until its TTL sweep.
    if (!booked.isSuccess) {
      ctx.obs.log.error("ai-foundation: direct cap booking rejected after settle failure", {
        capName: cap.capName,
        actualAmount,
        code: booked.error.code,
      });
      return;
    }
  } catch (bookError) {
    ctx.obs.log.error("ai-foundation: direct cap booking failed after settle failure", {
      capName: cap.capName,
      actualAmount,
      errorName: bookError instanceof Error ? bookError.name : typeof bookError,
    });
    return;
  }
  // The failed settle left the reservation open; without this the call counts twice until the TTL sweep.
  await releaseMonthlyCapReservation(ctx, reservation, cap.capName);
}

export async function releaseMonthlyCapReservation(
  ctx: AiProviderContext,
  reservation: CalendarCapUsageReservation,
  capName: string,
): Promise<void> {
  try {
    await reservation.release();
  } catch (error) {
    ctx.obs.log.error("ai-foundation: releasing cap reservation failed", {
      capName,
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }
}
