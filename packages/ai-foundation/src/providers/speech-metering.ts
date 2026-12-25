// Read-aloud metering, in characters, via cap-counter. Unlike token metering it
// counts every call regardless of key source: the app decides per call whether
// there is a budget at all.

import { bookCapUsage } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  type AiMeteringContext,
  type AiProviderContext,
  hasOutsideTransaction,
  meteringContextOf,
} from "../ai-provider-context.ts";
import { AiFoundationI18nKeys } from "../web.ts";
import {
  releaseMonthlyCapReservation,
  reserveMonthlyCap,
  settleMonthlyCapReservation,
} from "./monthly-cap.ts";
import type { SpeechProvider } from "./types.ts";

// Keeps the ai-agent name: renaming it would reset the counters of a running period.
export const SPEAK_CAP_NAME = "ai-agent.speech-characters";

export type SpeechBudget = {
  /** null = count only, no cap. */
  readonly limit: number | null;
  /** Start of a calendar month: Retry-After is derived as start + 1 month. */
  readonly periodStartIso: string;
};

/** An app resolver's `undefined` falls back to the platform limit; the metering wrapper itself only sees a budget or none (uncapped, unbooked). */
export type SpeechBudgetResolver = (
  ctx: AiMeteringContext,
) => Promise<SpeechBudget | undefined> | SpeechBudget | undefined;

/** Enforces the cap (including this call's characters) before and books them after a successful call; a failed call books nothing. */
export function withSpeechMetering(
  provider: SpeechProvider,
  ctx: AiProviderContext,
  resolveBudget: SpeechBudgetResolver,
): SpeechProvider {
  // Object.create keeps prototype members that a spread would drop on class providers.
  const metered = Object.create(provider) as SpeechProvider;
  Object.defineProperty(metered, "speak", {
    value: async (request: Parameters<SpeechProvider["speak"]>[0]) => {
      const budget = await resolveBudget(meteringContextOf(ctx));
      const cap = budget &&
        budget.limit !== null && {
          capName: SPEAK_CAP_NAME,
          periodStartIso: budget.periodStartIso,
          limit: budget.limit,
          amount: request.text.length,
          i18nKey: AiFoundationI18nKeys.speechBudgetExceeded,
        };
      const reservation = cap ? await reserveMonthlyCap(ctx, cap) : undefined;
      let response: Awaited<ReturnType<SpeechProvider["speak"]>>;
      try {
        response = await provider.speak(request);
      } catch (error) {
        if (reservation) await releaseMonthlyCapReservation(ctx, reservation, SPEAK_CAP_NAME);
        throw error;
      }
      if (reservation && cap) {
        await settleMonthlyCapReservation(ctx, reservation, cap, request.text.length);
      } else if (budget) {
        // Count-only budget; the audio is already paid for: a failed booking is logged, never turned into a speak failure.
        try {
          const booked = await bookCapUsage(ctx, {
            capName: SPEAK_CAP_NAME,
            amount: request.text.length,
            periodStartIso: budget.periodStartIso,
            outsideTransaction: hasOutsideTransaction(ctx),
          });
          if (!booked.isSuccess) {
            ctx.obs.log.warn("ai-foundation: booking speech characters failed", {
              characters: request.text.length,
              code: booked.error.code,
            });
          }
        } catch (err) {
          ctx.obs.log.warn("ai-foundation: booking speech characters failed", {
            characters: request.text.length,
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
