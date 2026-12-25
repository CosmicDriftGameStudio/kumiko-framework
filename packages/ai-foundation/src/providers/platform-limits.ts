// The monthly limits a SystemAdmin sets per tenant for the platform key, and the one place that
// combines them with the app's budget resolvers. The app wins whenever its resolver returns a
// budget; only an absent resolver or an `undefined` result falls back to these limits.

import { currentCalendarMonthStartIso } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { AiProviderContext } from "../ai-provider-context.ts";
import { foundationKey } from "../connections/platform.ts";
import type { PlatformTokenBudget, PlatformTokenBudgetResolver } from "./platform-metering.ts";
import type { SpeechBudget, SpeechBudgetResolver } from "./speech-metering.ts";
import type { TranscriptionBudget, TranscriptionBudgetResolver } from "./transcription-metering.ts";

export const DEFAULT_PLATFORM_MONTHLY_TOKENS = 2_000_000;
export const DEFAULT_PLATFORM_MONTHLY_TRANSCRIPTION_SECONDS = 15_000;
export const DEFAULT_PLATFORM_MONTHLY_SPEECH_CHARACTERS = 500_000;

// Fail closed: a missing accessor or an unusable stored value must never lift the limit.
export async function readPlatformLimit(
  ctx: Pick<AiProviderContext, "config">,
  shortName: string,
  fallback: number,
): Promise<number> {
  const value = await ctx.config?.(foundationKey(shortName, "number"));
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nextMonthStartIso(periodStartIso: string): string {
  return Temporal.Instant.from(periodStartIso)
    .toZonedDateTimeISO("UTC")
    .add({ months: 1 })
    .toInstant()
    .toString();
}

/** The tenant's own `monthlyTranscriptionSeconds` (null when unset). */
export async function tenantTranscriptionLimit(ctx: AiProviderContext): Promise<number | null> {
  const limit = await ctx.config?.(foundationKey("monthlyTranscriptionSeconds", "number"));
  return typeof limit === "number" ? limit : null;
}

async function platformTokenBudget(ctx: AiProviderContext): Promise<PlatformTokenBudget> {
  const periodStartIso = currentCalendarMonthStartIso();
  return {
    limit: await readPlatformLimit(ctx, "platformMonthlyTokens", DEFAULT_PLATFORM_MONTHLY_TOKENS),
    periodStartIso,
    resetsAtIso: nextMonthStartIso(periodStartIso),
    profile: "burstable",
  };
}

// The tenant setting can only lower the platform limit, never raise it.
async function platformTranscriptionBudget(ctx: AiProviderContext): Promise<TranscriptionBudget> {
  const platformLimit = await readPlatformLimit(
    ctx,
    "platformMonthlyTranscriptionSeconds",
    DEFAULT_PLATFORM_MONTHLY_TRANSCRIPTION_SECONDS,
  );
  const tenantLimit = await tenantTranscriptionLimit(ctx);
  return {
    limit: tenantLimit === null ? platformLimit : Math.min(platformLimit, tenantLimit),
    periodStartIso: currentCalendarMonthStartIso(),
  };
}

async function ownKeyTranscriptionBudget(ctx: AiProviderContext): Promise<TranscriptionBudget> {
  return {
    limit: await tenantTranscriptionLimit(ctx),
    periodStartIso: currentCalendarMonthStartIso(),
  };
}

async function platformSpeechBudget(ctx: AiProviderContext): Promise<SpeechBudget> {
  return {
    limit: await readPlatformLimit(
      ctx,
      "platformMonthlySpeechCharacters",
      DEFAULT_PLATFORM_MONTHLY_SPEECH_CHARACTERS,
    ),
    periodStartIso: currentCalendarMonthStartIso(),
  };
}

export function effectivePlatformTokenBudget(
  appResolver: PlatformTokenBudgetResolver | undefined,
): PlatformTokenBudgetResolver {
  return async (ctx) => (await appResolver?.(ctx)) ?? platformTokenBudget(ctx);
}

export function effectiveTranscriptionBudget(
  appResolver: TranscriptionBudgetResolver | undefined,
  options: { readonly usesPlatformKey: boolean },
): TranscriptionBudgetResolver {
  return async (ctx) =>
    (await appResolver?.(ctx)) ??
    (options.usesPlatformKey ? platformTranscriptionBudget(ctx) : ownKeyTranscriptionBudget(ctx));
}

export function effectiveSpeechBudget(
  appResolver: SpeechBudgetResolver | undefined,
  options: { readonly usesPlatformKey: boolean },
): SpeechBudgetResolver {
  return async (ctx) =>
    (await appResolver?.(ctx)) ?? (options.usesPlatformKey ? platformSpeechBudget(ctx) : undefined);
}
