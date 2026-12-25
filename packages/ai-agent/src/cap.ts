import {
  type ChatRequest,
  estimateInputTokens,
  MIN_OUTPUT_TOKENS,
  releaseMonthlyCapReservation,
  reserveMonthlyCap,
  settleMonthlyCapReservation,
  type TokenUsage,
} from "@cosmicdrift/kumiko-ai-foundation";
import type { AiCallSpendMeter } from "@cosmicdrift/kumiko-ai-foundation/ai-calls";
import {
  bookCapUsage,
  CAP_TOLERANCES,
  type CalendarCapUsageReservation,
  CapExceededError,
  calendarMonthPeriodEndIso,
  currentCalendarMonthStartIso,
  enforceCap,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  computeBlindIndex,
  configuredBlindIndexKey,
  subjectKeyForUser,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { ConfigKeyHandle, HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { CAP_NAME, DEFAULT_MONTHLY_TOKEN_LIMIT } from "./access-rules.ts";
import { AGENT_CAP_EXCEEDED_I18N_KEY, AI_AGENT_FEATURE_NAME } from "./constants.ts";
import { ROUND_OUTPUT_RESERVE_TOKENS } from "./types.ts";

export const CAP_BOOKING_FAILED_METRIC = "cap_booking_failed_total";

// Cache reads stay out of the tenant's cap, as they always did for the cached system prompt: they cost
// a tenth of an input token, and counting them would let one long photo conversation eat the month.
export function agentCapAmount(usage: TokenUsage): number {
  return usage.inputTokens + usage.outputTokens + (usage.cacheCreationInputTokens ?? 0);
}

export function tokenUsageAmount(usage: TokenUsage): number {
  return (
    usage.inputTokens +
    usage.outputTokens +
    (usage.cacheCreationInputTokens ?? 0) +
    (usage.cacheReadInputTokens ?? 0)
  );
}

// The provider call is already paid when this runs, so a failed booking must not fail the turn.
export async function bookTokenMeterUsage(
  ctx: HandlerContext,
  capName: string,
  usage: TokenUsage,
): Promise<void> {
  const amount = tokenUsageAmount(usage);
  // skip: bookCapUsage rejects a non-positive amount, and a response without usage has nothing to book.
  if (amount <= 0) return;
  try {
    const booked = await bookCapUsage(ctx, {
      capName,
      periodStartIso: currentCalendarMonthStartIso(),
      amount,
      outsideTransaction: ctx.db.outsideTransaction !== undefined,
    });
    if (!booked.isSuccess) {
      reportCapBookingFailure(ctx, capName, amount, booked.error);
    }
  } catch (error) {
    reportCapBookingFailure(ctx, capName, amount, error);
  }
}

// An unbooked call lets the cap trip late and nobody would notice, so it also counts as a metric.
function reportCapBookingFailure(
  ctx: HandlerContext,
  capName: string,
  amount: number,
  error: unknown,
): void {
  ctx.obs.log.error("[ai-agent] failed to book token meter usage", {
    capName,
    amount,
    tenantId: ctx.user.tenantId,
    error,
  });
  ctx.obs.metricsFor(AI_AGENT_FEATURE_NAME).inc(CAP_BOOKING_FAILED_METRIC, { cap_name: capName });
}

async function bookDirectly(
  ctx: HandlerContext,
  cap: { readonly capName: string; readonly periodStartIso: string; readonly amount: number },
): Promise<void> {
  try {
    const booked = await bookCapUsage(ctx, {
      ...cap,
      outsideTransaction: ctx.db.outsideTransaction !== undefined,
    });
    if (!booked.isSuccess) reportCapBookingFailure(ctx, cap.capName, cap.amount, booked.error);
  } catch (error) {
    reportCapBookingFailure(ctx, cap.capName, cap.amount, error);
  }
}

type UserShareCap = { readonly capName: string; readonly limit: number | undefined };

export type AgentCap = {
  readonly capName: string;
  readonly periodStartIso: string;
  readonly limit: number;
  readonly i18nKey: string;
  /** undefined without a blind-index key: the user's counter is then neither booked nor limited. */
  readonly userShare: UserShareCap | undefined;
};

export type AgentCapConfigKeys = {
  readonly tokenLimit: ConfigKeyHandle<"number">;
  readonly userShareEnabled: ConfigKeyHandle<"boolean">;
  readonly userSharePercent: ConfigKeyHandle<"number">;
};

export const DEFAULT_USER_SHARE_PERCENT = 25;

// capName lands in immutable cap-counter events, so the user part is an HMAC: a plain user id there
// would stay linkable after the user is erased.
function userShareCapName(userId: string): string | undefined {
  const key = configuredBlindIndexKey();
  if (key === undefined) return undefined;
  return `${CAP_NAME}:${computeBlindIndex(key, subjectKeyForUser(userId))}`;
}

export async function resolveAgentCap(
  ctx: HandlerContext,
  keys: AgentCapConfigKeys,
  userId: string,
): Promise<AgentCap> {
  const limit = ctx.config
    ? ((await ctx.config(keys.tokenLimit)) ?? DEFAULT_MONTHLY_TOKEN_LIMIT)
    : DEFAULT_MONTHLY_TOKEN_LIMIT;
  const shareEnabled = ctx.config ? ((await ctx.config(keys.userShareEnabled)) ?? false) : false;
  const sharePercent = ctx.config
    ? ((await ctx.config(keys.userSharePercent)) ?? DEFAULT_USER_SHARE_PERCENT)
    : DEFAULT_USER_SHARE_PERCENT;
  const shareCapName = userShareCapName(userId);
  if (shareCapName === undefined && shareEnabled) {
    ctx.obs.log.warn(
      "[ai-agent] the per-user share is switched on but KUMIKO_BLIND_INDEX_KEY is not set, so it does not limit",
      { tenantId: ctx.user.tenantId },
    );
  }
  return {
    capName: CAP_NAME,
    periodStartIso: currentCalendarMonthStartIso(),
    limit,
    i18nKey: AGENT_CAP_EXCEEDED_I18N_KEY,
    // Always booked per user; the share only limits once the tenant switched it on.
    userShare:
      shareCapName === undefined
        ? undefined
        : {
            capName: shareCapName,
            limit: shareEnabled ? Math.ceil((limit * sharePercent) / 100) : undefined,
          },
  };
}

export async function enforceUserShare(ctx: HandlerContext, cap: AgentCap): Promise<void> {
  if (cap.userShare?.limit === undefined) return;
  await enforceCap(ctx, {
    capName: cap.userShare.capName,
    periodStartIso: cap.periodStartIso,
    limit: cap.userShare.limit,
    profile: "burstable",
    i18nKey: cap.i18nKey,
    scope: "subject",
  });
}

async function bookUserShare(ctx: HandlerContext, cap: AgentCap, amount: number): Promise<void> {
  if (cap.userShare === undefined) return;
  await bookDirectly(ctx, {
    capName: cap.userShare.capName,
    periodStartIso: cap.periodStartIso,
    amount,
  });
}

type UserShareHold = {
  readonly reservation: CalendarCapUsageReservation;
  readonly capName: string;
  readonly limit: number;
};

type OpenCapHold = {
  readonly tenant: CalendarCapUsageReservation;
  readonly user: UserShareHold | undefined;
};

// A reservation refusal on the user's counter must read as the user's own 429, not the tenant's.
async function reserveUserShare(
  ctx: HandlerContext,
  cap: AgentCap,
  amount: number,
): Promise<UserShareHold | undefined> {
  const share = cap.userShare;
  if (share?.limit === undefined) return undefined;
  try {
    const reservation = await reserveMonthlyCap(ctx, {
      capName: share.capName,
      periodStartIso: cap.periodStartIso,
      limit: share.limit,
      i18nKey: cap.i18nKey,
      amount,
      clampToHeadroom: true,
    });
    return { reservation, capName: share.capName, limit: share.limit };
  } catch (error) {
    if (!(error instanceof CapExceededError)) throw error;
    throw new CapExceededError(error.capName, error.limit, error.currentValue, error.tolerance, {
      i18nKey: cap.i18nKey,
      scope: "subject",
      ...(error.resetAt !== undefined && { resetAt: error.resetAt }),
    });
  }
}

async function reserveCapHold(
  ctx: HandlerContext,
  cap: AgentCap,
  amount: number,
): Promise<OpenCapHold> {
  const user = await reserveUserShare(ctx, cap, amount);
  try {
    const tenant = await reserveMonthlyCap(ctx, { ...cap, amount, clampToHeadroom: true });
    return { tenant, user };
  } catch (error) {
    if (user) await releaseMonthlyCapReservation(ctx, user.reservation, user.capName);
    throw error;
  }
}

async function releaseCapHold(ctx: HandlerContext, cap: AgentCap, hold: OpenCapHold) {
  await releaseMonthlyCapReservation(ctx, hold.tenant, cap.capName);
  if (hold.user) await releaseMonthlyCapReservation(ctx, hold.user.reservation, hold.user.capName);
}

async function settleCapHold(
  ctx: HandlerContext,
  cap: AgentCap,
  hold: OpenCapHold,
  usage: TokenUsage,
): Promise<void> {
  const amount = agentCapAmount(usage);
  // skip: the cap-counter settles positive amounts only; a response without usage costs nothing
  if (amount <= 0) {
    await releaseCapHold(ctx, cap, hold);
    return;
  }
  await settleMonthlyCapReservation(ctx, hold.tenant, cap, amount);
  if (hold.user) {
    await settleMonthlyCapReservation(
      ctx,
      hold.user.reservation,
      { capName: hold.user.capName, periodStartIso: cap.periodStartIso },
      amount,
    );
  } else {
    await bookUserShare(ctx, cap, amount);
  }
}

function burstableHardStop(limit: number): number {
  return Math.ceil(limit * CAP_TOLERANCES.burstable.hard);
}

// The refusal names the counter whose headroom was smaller, so a user at their share gets the
// subject 429 while the tenant still has budget.
function headroomRefusal(cap: AgentCap, hold: OpenCapHold): CapExceededError {
  const resetAt = calendarMonthPeriodEndIso(cap.periodStartIso);
  const user = hold.user;
  if (user !== undefined && user.reservation.amount < hold.tenant.amount) {
    return new CapExceededError(
      user.capName,
      user.limit,
      burstableHardStop(user.limit) - user.reservation.amount,
      CAP_TOLERANCES.burstable,
      { i18nKey: cap.i18nKey, resetAt, scope: "subject" },
    );
  }
  return new CapExceededError(
    cap.capName,
    cap.limit,
    burstableHardStop(cap.limit) - hold.tenant.amount,
    CAP_TOLERANCES.burstable,
    { i18nKey: cap.i18nKey, resetAt },
  );
}

// The reservation is clamped to the headroom the caps still have, so what it grants can be less than
// asked. The output ceiling is what the grant leaves after the input; a grant that barely covers the
// input is released and refused, because a call that cannot answer is not worth paying for.
async function reserveWithinHeadroom(
  ctx: HandlerContext,
  cap: AgentCap,
  inputEstimate: number,
  outputWanted: number,
): Promise<{ readonly hold: OpenCapHold; readonly maxTokensCeiling: number }> {
  const hold = await reserveCapHold(ctx, cap, inputEstimate + outputWanted);
  const granted = Math.min(hold.tenant.amount, hold.user?.reservation.amount ?? hold.tenant.amount);
  const maxTokensCeiling = granted - inputEstimate;
  if (maxTokensCeiling < Math.min(MIN_OUTPUT_TOKENS, outputWanted)) {
    await releaseCapHold(ctx, cap, hold);
    throw headroomRefusal(cap, hold);
  }
  return { hold, maxTokensCeiling };
}

export function createNestedAiCallCapMeter(ctx: HandlerContext, cap: AgentCap): AiCallSpendMeter {
  return {
    admit: async (request) => {
      const { hold, maxTokensCeiling } = await reserveWithinHeadroom(
        ctx,
        cap,
        estimateInputTokens(request),
        request.maxTokens ?? ROUND_OUTPUT_RESERVE_TOKENS,
      );
      return {
        maxTokensCeiling,
        book: (usage) => settleCapHold(ctx, cap, hold, usage),
        release: () => releaseCapHold(ctx, cap, hold),
      };
    },
  };
}

export type RoundCapMeter = {
  readonly reserveRound: (
    request: ChatRequest,
  ) => Promise<{ readonly release: () => Promise<void>; readonly maxTokensCeiling: number }>;
  readonly settleRound: (usage: TokenUsage) => Promise<void>;
};

/**
 * Rounds run one after the other, so a single open reservation is enough: each round holds its share
 * of the cap (the tenant's and, with the share on, the user's) before the provider call, and the
 * round's real usage replaces it afterwards.
 */
export function createRoundCapMeter(ctx: HandlerContext, cap: AgentCap): RoundCapMeter {
  let open: OpenCapHold | undefined;
  return {
    async reserveRound(request) {
      const { hold: round, maxTokensCeiling } = await reserveWithinHeadroom(
        ctx,
        cap,
        estimateInputTokens(request),
        ROUND_OUTPUT_RESERVE_TOKENS,
      );
      open = round;
      return {
        // What the reservations leave for output, so the round cannot spend past what it holds.
        maxTokensCeiling,
        release: async () => {
          open = undefined;
          await releaseCapHold(ctx, cap, round);
        },
      };
    },
    async settleRound(usage) {
      const round = open;
      open = undefined;
      if (!round) {
        const amount = agentCapAmount(usage);
        if (amount > 0) {
          await bookDirectly(ctx, {
            capName: cap.capName,
            periodStartIso: cap.periodStartIso,
            amount,
          });
          await bookUserShare(ctx, cap, amount);
        }
        // skip: no open reservation (already released or settled), so there is nothing to settle
        return;
      }
      await settleCapHold(ctx, cap, round, usage);
    },
  };
}
