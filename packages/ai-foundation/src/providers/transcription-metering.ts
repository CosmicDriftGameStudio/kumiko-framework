// Transcription metering, in audio seconds, via cap-counter. Like read-aloud metering it
// counts every call regardless of key source: the app decides per call whether there is a
// budget at all.

import {
  bookCapUsage,
  CapExceededError,
  enforceCap,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  type AiMeteringContext,
  type AiProviderContext,
  hasOutsideTransaction,
  meteringContextOf,
} from "../ai-provider-context.ts";
import { AiFoundationI18nKeys } from "../web.ts";
import {
  audioByteFloorSeconds,
  estimateAudioSecondsFromBytes,
  measureAudioSeconds,
} from "./audio-duration.ts";
import {
  enforceMonthlyCap,
  type MonthlyCap,
  monthlyCapReservationHandle,
  releaseMonthlyCapReservation,
  reserveMonthlyCap,
  settleMonthlyCapReservation,
} from "./monthly-cap.ts";
import type { TranscribeProvider, TranscribeRequest } from "./types.ts";

export const TRANSCRIPTION_SECONDS_CAP_NAME = "ai-foundation.transcription-seconds";

export type TranscriptionBudget = {
  /** null = count only, no cap. */
  readonly limit: number | null;
  /** Start of a calendar month: Retry-After is derived as start + 1 month. */
  readonly periodStartIso: string;
};

/** An app resolver's `undefined` falls back to the platform limits; the metering wrapper itself only sees budgets or no budget (uncapped, unbooked). */
export type TranscriptionBudgetResolver = (
  ctx: AiMeteringContext,
) => Promise<TranscriptionBudget | undefined> | TranscriptionBudget | undefined;

/** Whole seconds, and at least one for audio that exists: cap-counter books positive integers. */
function billableSeconds(seconds: number, hasAudio: boolean): number {
  return hasAudio ? Math.max(1, Math.ceil(seconds)) : 0;
}

export async function bookTranscriptionSecondsOnBudget(
  ctx: AiProviderContext,
  budget: TranscriptionBudget,
  seconds: number,
): Promise<void> {
  // skip: cap-counter rejects a non-positive amount, and no audio means nothing to book
  if (seconds <= 0) return;
  const result = await bookCapUsage(ctx, {
    capName: TRANSCRIPTION_SECONDS_CAP_NAME,
    periodStartIso: budget.periodStartIso,
    amount: seconds,
    outsideTransaction: hasOutsideTransaction(ctx),
  });
  if (!result.isSuccess) {
    ctx.obs.log.warn("ai-foundation: booking transcription seconds failed", {
      seconds,
      code: result.error.code,
    });
  }
}

/** true once used >= limit; a count-only budget is never exhausted. */
export async function isTranscriptionBudgetExhausted(
  ctx: AiProviderContext,
  budget: TranscriptionBudget,
): Promise<boolean> {
  if (budget.limit === null) return false;
  try {
    // hardSlot has no tolerance buffer, so the cap throws exactly when used >= limit.
    await enforceCap(ctx, {
      capName: TRANSCRIPTION_SECONDS_CAP_NAME,
      periodStartIso: budget.periodStartIso,
      limit: budget.limit,
      profile: "hardSlot",
    });
    return false;
  } catch (err) {
    if (err instanceof CapExceededError) return true;
    throw err;
  }
}

export type StreamingSecondsLedger = {
  /** Seconds this session may use: reserved against the budget, or `wantedSeconds` when there is no limit. Idempotent. */
  readonly reserveSeconds: (ctx: AiProviderContext, wantedSeconds: number) => Promise<number>;
  /** Books the seconds (rounded up), first out of the reservation; reports whether the budget is used up. */
  readonly bookSeconds: (
    ctx: AiProviderContext,
    seconds: number,
  ) => Promise<{ readonly exhausted: boolean }>;
  /** Gives back the unused rest of the reservation; idempotent, never throws. */
  readonly releaseReservation: (ctx: AiProviderContext) => Promise<void>;
};

type SecondsReservation = {
  readonly id: string;
  readonly capName: string;
  readonly periodStartIso: string;
  readonly reserved: number;
  consumed: number;
  released: boolean;
};

/** Seconds of one live dictation: reserved up front so parallel sessions share the budget, consumed
 *  as it books, released when it ends. The budget is resolved per call; the reservation keeps its period. */
export function createStreamingSecondsLedger(
  resolveBudget: (ctx: AiProviderContext) => Promise<TranscriptionBudget | undefined>,
): StreamingSecondsLedger {
  let reservation: SecondsReservation | undefined;
  let reserving: Promise<number> | undefined;

  const reserve = async (ctx: AiProviderContext, wantedSeconds: number): Promise<number> => {
    const budget = await resolveBudget(ctx);
    // skip: nothing to reserve against an uncapped or absent budget
    if (budget === undefined || budget.limit === null) return wantedSeconds;
    const cap: MonthlyCap = {
      capName: TRANSCRIPTION_SECONDS_CAP_NAME,
      periodStartIso: budget.periodStartIso,
      limit: budget.limit,
      profile: "hardSlot",
      amount: wantedSeconds,
      clampToHeadroom: true,
      i18nKey: AiFoundationI18nKeys.transcriptionBudgetExceeded,
    };
    const reserved = await reserveMonthlyCap(ctx, cap);
    reservation = {
      id: reserved.reservationId,
      capName: cap.capName,
      periodStartIso: cap.periodStartIso,
      reserved: reserved.amount,
      consumed: 0,
      released: false,
    };
    return reserved.amount;
  };

  return {
    reserveSeconds: (ctx, wantedSeconds) => {
      reserving ??= reserve(ctx, wantedSeconds).catch((error: unknown) => {
        reserving = undefined;
        throw error;
      });
      return reserving;
    },
    bookSeconds: async (ctx, seconds) => {
      const budget = await resolveBudget(ctx);
      if (budget === undefined) return { exhausted: false };
      const wholeSeconds = Math.ceil(seconds);
      const open = reservation !== undefined && !reservation.released ? reservation : undefined;
      const consumable = open ? Math.min(wholeSeconds, open.reserved - open.consumed) : 0;
      if (open !== undefined && consumable > 0) {
        // Claimed before the await: two bookings at once must not consume the same units.
        open.consumed += consumable;
        try {
          await monthlyCapReservationHandle(ctx, open.id, open).consume(consumable);
        } catch (error) {
          open.consumed -= consumable;
          throw error;
        }
      }
      await bookTranscriptionSecondsOnBudget(ctx, budget, wholeSeconds - consumable);
      // The reservation already counts in the counter, so the budget is only used up once it is consumed.
      const reservationPending =
        reservation !== undefined &&
        !reservation.released &&
        reservation.consumed < reservation.reserved;
      return {
        exhausted: reservationPending ? false : await isTranscriptionBudgetExhausted(ctx, budget),
      };
    },
    releaseReservation: async (ctx) => {
      // A release that overtakes a running reservation would leave it on the counter.
      await reserving?.catch(() => undefined);
      // skip: no reservation was made, or it is already given back
      if (reservation === undefined || reservation.released) return;
      reservation.released = true;
      try {
        await monthlyCapReservationHandle(ctx, reservation.id, reservation).release();
      } catch (error) {
        ctx.obs.log.error("ai-foundation: releasing transcription seconds reservation failed", {
          capName: reservation.capName,
          errorName: error instanceof Error ? error.name : typeof error,
        });
      }
    },
  };
}

function transcriptionCap(budget: TranscriptionBudget, seconds: number): MonthlyCap | undefined {
  // skip: no limit or no audio: nothing to reserve, seconds are counted after the call
  if (budget.limit === null || seconds <= 0) return undefined;
  return {
    capName: TRANSCRIPTION_SECONDS_CAP_NAME,
    periodStartIso: budget.periodStartIso,
    limit: budget.limit,
    profile: "hardSlot",
    amount: seconds,
    i18nKey: AiFoundationI18nKeys.transcriptionBudgetExceeded,
  };
}

/** Seconds left this period (null when uncapped); throws the budget error when none are left. */
export async function remainingTranscriptionSeconds(
  ctx: AiProviderContext,
  budget: TranscriptionBudget,
): Promise<number | null> {
  if (budget.limit === null) return null;
  const used = await enforceMonthlyCap(ctx, {
    capName: TRANSCRIPTION_SECONDS_CAP_NAME,
    periodStartIso: budget.periodStartIso,
    limit: budget.limit,
    profile: "hardSlot",
    i18nKey: AiFoundationI18nKeys.transcriptionBudgetExceeded,
  });
  return budget.limit - used;
}

/**
 * Reserves the audio seconds before the call and settles them after a successful call; a failed
 * call releases the reservation. What is checked and booked is the largest of: the container header's length,
 * the provider's reported duration (booking only, it is known after the call) and a byte floor.
 * The header comes from the client, so it can only raise the figure, never push it below what
 * the size of the audio allows. Without a header length or a provider duration the recorder's
 * bit rate estimates it.
 */
// ponytail: the byte floor is a lower bound for the booked duration, not the exact length. Decoding the audio would give the exact figure; add it when the cap counter shows abuse.
export function withTranscribeMetering(
  provider: TranscribeProvider,
  ctx: AiProviderContext,
  resolveBudget: TranscriptionBudgetResolver,
): TranscribeProvider {
  // Object.create keeps prototype members that a spread would drop on class providers.
  const metered = Object.create(provider) as TranscribeProvider;
  Object.defineProperty(metered, "transcribe", {
    value: async (request: TranscribeRequest) => {
      const budget = await resolveBudget(meteringContextOf(ctx));
      if (budget === undefined) return provider.transcribe(request);
      const hasAudio = request.audio.length > 0;
      const measured = measureAudioSeconds(request.audio, request.mimeType);
      const byteFloor = audioByteFloorSeconds(request.audio.length, request.mimeType);
      const estimate = estimateAudioSecondsFromBytes(request.audio.length);
      const reserved = billableSeconds(Math.max(measured ?? estimate, byteFloor), hasAudio);
      const exactCap = transcriptionCap(budget, reserved);
      // An estimate may overshoot by the bit rate, so only a measured length refuses a call outright.
      const cap =
        exactCap && measured === undefined ? { ...exactCap, clampToHeadroom: true } : exactCap;
      const reservation = cap ? await reserveMonthlyCap(ctx, cap) : undefined;
      let response: Awaited<ReturnType<TranscribeProvider["transcribe"]>>;
      try {
        response = await provider.transcribe(request);
      } catch (error) {
        if (reservation) {
          await releaseMonthlyCapReservation(ctx, reservation, TRANSCRIPTION_SECONDS_CAP_NAME);
        }
        throw error;
      }
      const known = measured === undefined ? response.durationSeconds : measured;
      const booked = billableSeconds(
        Math.max(known ?? estimate, response.durationSeconds ?? 0, byteFloor),
        hasAudio,
      );
      if (reservation && cap) {
        // skip: cap-counter settles positive integers only, and no audio means nothing was used
        if (booked > 0) await settleMonthlyCapReservation(ctx, reservation, cap, booked);
        else await releaseMonthlyCapReservation(ctx, reservation, TRANSCRIPTION_SECONDS_CAP_NAME);
      } else {
        // The transcript is already paid for: a failed booking is logged, never turned into a failure.
        try {
          await bookTranscriptionSecondsOnBudget(ctx, budget, booked);
        } catch (err) {
          ctx.obs.log.warn("ai-foundation: booking transcription seconds failed", {
            seconds: booked,
            errorName: err instanceof Error ? err.name : typeof err,
          });
        }
      }
      return response;
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return metered;
}
