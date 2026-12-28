// Platform-key token metering. A provider built on the platform API key
// (SystemAdmin-set, shared) is metered per tenant via cap-counter's public
// API; BYOK providers are never wrapped. The budget (limit, period, profile)
// comes from the app's resolver when it returns one, otherwise from the
// SystemAdmin's platform limits (providers/platform-limits.ts). Applied at the
// buildFromPlugin chokepoint, only when the key-source observer saw "system"
// and cap-counter is mounted.

import {
  bookCapUsage,
  CAP_TOLERANCES,
  type CalendarCapDef,
  type CalendarCapUsageReservation,
  CapExceededError,
  enforceCap,
  reserveCalendarCapUsage,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createConfigAccessorFactory } from "@cosmicdrift/kumiko-bundled-features/config";
import type { TenantDb, UncheckedSystemDb } from "@cosmicdrift/kumiko-framework/db";
import { attachOutsideTransaction, createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { AccessDeniedError, KumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  type AiMeteringContext,
  type AiProviderContext,
  hasOutsideTransaction,
} from "../ai-provider-context.ts";
import { AiFoundationI18nKeys } from "../web.ts";
import { releaseMonthlyCapReservation } from "./monthly-cap.ts";
import { reportBudgetBlocked, reportBudgetCrossings } from "./platform-budget-metrics.ts";
import { markCallNotSent, ProviderCallNotSentError } from "./provider-failure.ts";
import { SETTLE_ATTEMPTS, settleWithRetry } from "./reservation-settle.ts";
import {
  outsideTransactionDbForTenant,
  transactionDbForTenant,
} from "./tenant-scoped-system-db.ts";
import {
  type ChatRequest,
  type ChatResponse,
  type ChatStreamDelta,
  type LLMProvider,
  MIN_OUTPUT_TOKENS,
  type TokenUsage,
} from "./types.ts";
import { createUsageTracker, estimateInputTokens, type UsageOutcome } from "./usage-settlement.ts";

export const PLATFORM_TOKENS_CAP_NAME = "ai-foundation.platform-tokens";

export type PlatformTokenBudget = Pick<CalendarCapDef, "periodStartIso" | "profile"> & {
  /** null = count only, no cap; 0 = the platform key is not part of the tier. */
  readonly limit: number | null;
  /** End of the period; feeds Retry-After / resetAt of the 429. */
  readonly resetsAtIso?: string;
};

/** Called with a context pinned to the metered tenant, so a job is measured under that tenant's tier. */
export type PlatformTokenBudgetResolver = (
  ctx: AiMeteringContext,
) => Promise<PlatformTokenBudget | undefined> | PlatformTokenBudget | undefined;

export type PlatformMeteringOptions = {
  readonly tenantId: string;
  readonly resolveBudget: PlatformTokenBudgetResolver;
  /** true when tenants cannot bring their own key; error texts then must not point at one. */
  readonly tenantConfigurationLocked: boolean;
  /** The maxTokens the model-settings layer would send, before the budget ceiling. */
  readonly maxOutputTokensFor: (request: ChatRequest) => number;
};

type BudgetErrorKind = "budgetExceeded" | "budgetExceededNoReset" | "keyNotInTier";

const BUDGET_ERROR_I18N_KEYS = {
  open: {
    budgetExceeded: AiFoundationI18nKeys.platformBudgetExceeded,
    budgetExceededNoReset: AiFoundationI18nKeys.platformBudgetExceededNoReset,
    keyNotInTier: AiFoundationI18nKeys.platformKeyNotInTier,
  },
  locked: {
    budgetExceeded: AiFoundationI18nKeys.platformBudgetExceededLocked,
    budgetExceededNoReset: AiFoundationI18nKeys.platformBudgetExceededNoResetLocked,
    keyNotInTier: AiFoundationI18nKeys.platformKeyNotInTierLocked,
  },
} as const;

const BUDGET_ERROR_I18N_KEY_SET: ReadonlySet<string> = new Set([
  ...Object.values(BUDGET_ERROR_I18N_KEYS.open),
  ...Object.values(BUDGET_ERROR_I18N_KEYS.locked),
]);

/** The call was refused by the tenant's platform budget; its i18nKey is a finished user text. */
export function isPlatformBudgetError(err: unknown): err is KumikoError {
  return err instanceof KumikoError && BUDGET_ERROR_I18N_KEY_SET.has(err.i18nKey);
}

function budgetErrorI18nKey(kind: BudgetErrorKind, options: PlatformMeteringOptions): string {
  return BUDGET_ERROR_I18N_KEYS[options.tenantConfigurationLocked ? "locked" : "open"][kind];
}

// Helper for apps whose tier period is the ISO week.
export function currentIsoWeekStartIso(now: Temporal.Instant = Temporal.Now.instant()): string {
  const zoned = now.toZonedDateTimeISO("UTC");
  return zoned
    .subtract({ days: zoned.dayOfWeek - 1 })
    .startOfDay()
    .toInstant()
    .toString();
}

// RateLimitDetails demands retryAfterSeconds and resetAt; without a period end
// there is nothing honest to put there.
class PlatformBudgetExceededError extends KumikoError {
  readonly code = "platform_budget_exceeded";
  readonly httpStatus = 429;

  constructor(
    details: { readonly bucket: string; readonly limit: number },
    i18nKey: string,
    cause: Error,
  ) {
    super({
      message: `platform token budget used up: ${details.bucket} (limit ${details.limit})`,
      i18nKey,
      details,
      cause,
    });
  }
}

function billableTokens(usage: TokenUsage): number {
  return usage.inputTokens + usage.outputTokens + (usage.cacheCreationInputTokens ?? 0);
}

const TENANT_METERING_REASON =
  "ai-foundation platform metering: resolve the tier and book tokens under the metered tenant";

const tenantMeteringReason = (tenantId: string): string => `${TENANT_METERING_REASON} ${tenantId}`;

type MeteringDb = TenantDb & { readonly outsideTransaction: TenantDb | undefined };

// systemScope handlers expose ctx.db as a throwing proxy, and ctx.systemDb (even after
// assertTenantMatch) reads unfiltered across tenants, so a resolver would see every tenant's
// tier rows. systemScope calls therefore get the declared cross-tenant handle narrowed to a
// tenant-mode db of the metered tenant; a tenant-scoped caller may only meter its own tenant.
// A fresh db per call: outsideTransaction is attached to the db object itself, and the
// resolver-facing db must never carry a handle that is still bound to the caller's tenant or
// unfiltered. Booking gets its own db (bookingContext).
function meteredTenantDb(
  systemDb: UncheckedSystemDb,
  tenantId: string,
  outsideTransaction: TenantDb | undefined,
): MeteringDb {
  const db = transactionDbForTenant(systemDb, tenantId, tenantMeteringReason(tenantId));
  return attachOutsideTransaction(db, outsideTransaction);
}

// The handle cap-counter books through outside the caller's transaction, so tokens stay booked
// when the handler rolls back. Jobs have no outside-tx source and book in place.
export function platformBookingOutsideTransactionDb(
  systemDb: UncheckedSystemDb,
  tenantId: string,
): TenantDb | undefined {
  return outsideTransactionDbForTenant(systemDb, tenantId, tenantMeteringReason(tenantId));
}

function bookingContext(
  ctx: AiProviderContext,
  meteringCtx: AiMeteringContext,
  tenantId: string,
): AiMeteringContext {
  if (!ctx.systemDb) return meteringCtx;
  const handle = platformBookingOutsideTransactionDb(ctx.systemDb, tenantId);
  if (!handle) return meteringCtx;
  return { ...meteringCtx, db: meteredTenantDb(ctx.systemDb, tenantId, handle) };
}

// Job contexts carry no ctx.user and cap-counter books for ctx.user.tenantId; the
// tenant-mode TenantDb bends a foreign tenantId filter/write onto its own tenant, so the
// metered tenant must own db and user together, or a resolver reads the caller's tier.
// Only systemScope may meter another tenant; a tenant-scoped caller naming a foreign
// tenantId would otherwise spend that tenant's budget or read its tier.
function contextForTenant(ctx: AiProviderContext, tenantId: string): AiMeteringContext {
  const callerTenantId = ctx.systemDb
    ? undefined
    : "user" in ctx
      ? ctx.user.tenantId
      : ctx.db.tenantId;
  if (callerTenantId !== undefined && callerTenantId !== tenantId) {
    throw new AccessDeniedError({
      message: "ai-foundation: platform metering for another tenant needs a systemScope caller",
    });
  }
  const callerUser = "user" in ctx ? ctx.user : undefined;
  const user = callerUser?.tenantId === tenantId ? callerUser : createSystemUser(tenantId);
  // The resolver never gets the unfiltered systemDb. A tenant-scoped caller's own config accessor
  // already serves the metered tenant. For systemScope it is rebuilt on the metered tenant's db;
  // ctx.tenants.config is no option there, it demands SystemAdmin from the calling user. Without a
  // wired resolver the caller's accessor is passed through and is not bound to the metered tenant.
  const { systemDb, ...rest } = ctx;
  if (!systemDb) return { ...rest, user };
  const db = meteredTenantDb(systemDb, tenantId, undefined);
  const { configResolver, secrets } = ctx.services;
  const config = configResolver
    ? createConfigAccessorFactory(ctx.registry, configResolver)({ user, db, secrets })
    : ctx.config;
  return { ...rest, ...(config !== undefined && { config }), user, db };
}

async function enforcePlatformBudget(
  meteringCtx: AiMeteringContext,
  budget: PlatformTokenBudget,
  limit: number,
  amount: number,
  options: PlatformMeteringOptions,
): Promise<{ readonly bookedBefore: number }> {
  try {
    const result = await enforceCap(meteringCtx, {
      capName: PLATFORM_TOKENS_CAP_NAME,
      periodStartIso: budget.periodStartIso,
      limit,
      profile: budget.profile,
      amount,
      ...capErrorFields(budget, options),
    });
    // enforceCap reports the counter as the last of `amount` units sees it.
    return { bookedBefore: result.value - amount + 1 };
  } catch (err) {
    if (err instanceof CapExceededError) {
      reportBudgetBlocked(meteringCtx, options.tenantId);
      throw budgetExceededError(err, budget, options);
    }
    throw err;
  }
}

// Without a reset instant enforceCap would fall back to the end of the calendar month, which is
// not this budget's period, so that case reports no reset at all.
function budgetExceededError(
  err: CapExceededError,
  budget: PlatformTokenBudget,
  options: PlatformMeteringOptions,
): KumikoError {
  if (budget.resetsAtIso !== undefined) return err;
  return new PlatformBudgetExceededError(
    { bucket: err.capName, limit: err.limit },
    budgetErrorI18nKey("budgetExceededNoReset", options),
    err,
  );
}

function capErrorFields(budget: PlatformTokenBudget, options: PlatformMeteringOptions) {
  return {
    i18nKey: budgetErrorI18nKey("budgetExceeded", options),
    ...(budget.resetsAtIso !== undefined && { periodEndIso: budget.resetsAtIso }),
  };
}

// Output tokens the hard threshold still leaves after what is already booked
// and this request's input. A call may not spend past it, or a single
// oversized maxTokens could overrun the tier budget by far more than the
// tolerance buffer.
function outputCeiling(
  budget: PlatformTokenBudget,
  limit: number,
  bookedTokens: number,
  inputEstimate: number,
): number {
  const hardThreshold = Math.floor(limit * CAP_TOLERANCES[budget.profile].hard);
  return hardThreshold - bookedTokens - inputEstimate;
}

// Booked outside the caller's transaction when possible: the tokens were spent
// even if the surrounding handler later rolls back. A failed booking must not
// fail a call that already succeeded, so it is logged and swallowed.
async function bookPlatformTokens(
  callerCtx: AiProviderContext,
  buildBookingCtx: () => AiMeteringContext,
  periodStartIso: string,
  usage: TokenUsage,
): Promise<boolean> {
  const amount = billableTokens(usage);
  // skip: bookCapUsage rejects a non-positive amount, and no usage means nothing to book
  if (amount <= 0) return true;
  try {
    // Built inside the try: a throwing foreign-tenant grant must not fail the settled call.
    const bookingCtx = buildBookingCtx();
    const result = await bookCapUsage(bookingCtx, {
      capName: PLATFORM_TOKENS_CAP_NAME,
      periodStartIso,
      amount,
      outsideTransaction: hasOutsideTransaction(bookingCtx),
    });
    if (!result.isSuccess) {
      bookingCtx.obs.log.warn("ai-foundation: booking platform tokens failed", {
        amount,
        code: result.error.code,
      });
    }
    return result.isSuccess;
  } catch (err) {
    callerCtx.obs.log.warn("ai-foundation: booking platform tokens threw", {
      amount,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

type SettleFallback = {
  readonly buildBookingCtx: () => AiMeteringContext;
  readonly periodStartIso: string;
};

// Settle keeps a tombstone per reservation id, so repeating it after a lost ack books nothing twice.
// If every attempt fails, the reserved amount stays booked until the TTL sweep releases it and would
// take the actual usage with it, so the usage is booked directly. Known gap: when the first attempt
// committed but its ack was lost and the remaining attempts failed too (store down), the handle cannot
// tell, and this booking counts the call a second time. That overcounts the tenant, never undercounts it.
// Neither failure may fail a call that already succeeded or mask the error of one that did not.
export async function settleReservation(
  callerCtx: AiProviderContext,
  reservation: CalendarCapUsageReservation,
  usage: TokenUsage | undefined,
  fallback: SettleFallback,
): Promise<void> {
  const attempt = await settleWithRetry(
    reservation,
    usage ? Math.ceil(billableTokens(usage)) : undefined,
  );
  // skip: resolved by an earlier call
  if (attempt.state === "already-resolved") return;
  if (attempt.state === "failed") {
    callerCtx.obs.log.warn("ai-foundation: settling platform token reservation threw", {
      reserved: reservation.amount,
      attempts: SETTLE_ATTEMPTS,
      error: attempt.error instanceof Error ? attempt.error.message : String(attempt.error),
    });
    const booked = usage
      ? await bookPlatformTokens(
          callerCtx,
          fallback.buildBookingCtx,
          fallback.periodStartIso,
          usage,
        )
      : true;
    // The failed settle left the reservation open; without this the call counts twice until the TTL sweep.
    if (booked) {
      await releaseMonthlyCapReservation(callerCtx, reservation, PLATFORM_TOKENS_CAP_NAME);
    }
  }
}

export function withPlatformMetering(
  provider: LLMProvider,
  ctx: AiProviderContext,
  options: PlatformMeteringOptions,
): LLMProvider {
  // Lazy: capabilities-only builds never chat, so a missing foreign-tenant grant must not throw at build.
  let meteringCtx: AiMeteringContext | undefined;
  const meteringContext = (): AiMeteringContext =>
    (meteringCtx ??= contextForTenant(ctx, options.tenantId));

  // reservation is absent for count-only budgets (limit null): those book after the call.
  type CallGate = {
    readonly periodStartIso: string;
    // Counter before this call and the limit, to detect threshold crossings at settlement.
    readonly bookedBefore?: number;
    readonly limit?: number;
    readonly maxTokensCeiling?: number;
    readonly reservation?: CalendarCapUsageReservation;
  };

  // undefined = this call is neither capped nor booked.
  async function beforeCall(request: ChatRequest): Promise<CallGate | undefined> {
    const metering = meteringContext();
    const budget = await options.resolveBudget(metering);
    if (budget === undefined) return undefined;
    if (budget.limit === 0) {
      throw new AccessDeniedError({
        message: "ai-foundation: the platform key is not part of the tenant's tier",
        i18nKey: budgetErrorI18nKey("keyNotInTier", options),
      });
    }
    if (budget.limit === null) return { periodStartIso: budget.periodStartIso };
    const inputEstimate = estimateInputTokens(request);
    const { bookedBefore } = await enforcePlatformBudget(
      metering,
      budget,
      budget.limit,
      inputEstimate + MIN_OUTPUT_TOKENS,
      options,
    );
    const ceiling = outputCeiling(budget, budget.limit, bookedBefore, inputEstimate);
    const outputReserve = Math.max(
      1,
      Math.min(
        options.maxOutputTokensFor(request),
        ceiling,
        request.maxTokensCeiling ?? Number.POSITIVE_INFINITY,
      ),
    );
    // Fail closed: if the booking context cannot be built, the call stops before the provider.
    const bookingCtx = bookingContext(ctx, metering, options.tenantId);
    try {
      const reservation = await reserveCalendarCapUsage(bookingCtx, {
        capName: PLATFORM_TOKENS_CAP_NAME,
        periodStartIso: budget.periodStartIso,
        limit: budget.limit,
        profile: budget.profile,
        amount: inputEstimate + outputReserve,
        outsideTransaction: hasOutsideTransaction(bookingCtx),
        ...capErrorFields(budget, options),
      });
      return {
        periodStartIso: budget.periodStartIso,
        bookedBefore,
        limit: budget.limit,
        maxTokensCeiling: outputReserve,
        reservation,
      };
    } catch (err) {
      if (err instanceof CapExceededError) {
        reportBudgetBlocked(metering, options.tenantId);
        throw budgetExceededError(err, budget, options);
      }
      throw err;
    }
  }

  const gatedRequest = (request: ChatRequest, gate: CallGate | undefined): ChatRequest =>
    gate?.maxTokensCeiling === undefined
      ? request
      : { ...request, maxTokensCeiling: gate.maxTokensCeiling };

  // A tracker per call. Settling is idempotent: a stream can end via done,
  // throw, or a consumer return(), and only one of them may book.
  function settlementFor(request: ChatRequest, gate: CallGate | undefined) {
    const tracker = createUsageTracker(request);
    let settled = false;
    const settle = async (outcome: UsageOutcome): Promise<void> => {
      // skip: already booked once by another end path
      if (settled) return;
      settled = true;
      // skip: no budget period, so the call ran without metering
      if (gate === undefined) return;
      const usage = tracker.settle(outcome)?.usage;
      if (gate.reservation) {
        await settleReservation(ctx, gate.reservation, usage, {
          buildBookingCtx: () => bookingContext(ctx, meteringContext(), options.tenantId),
          periodStartIso: gate.periodStartIso,
        });
        // The real jump happens here, with the actual output tokens; the pre-call estimate only
        // reserves. ponytail: parallel calls of one tenant can count a crossing twice (harmless,
        // the alert sums) or rarely miss one; exact needs a persisted per-period flag.
        if (usage && gate.bookedBefore !== undefined && gate.limit !== undefined) {
          reportBudgetCrossings(
            meteringContext(),
            options.tenantId,
            gate.bookedBefore,
            gate.bookedBefore + Math.ceil(billableTokens(usage)),
            gate.limit,
          );
        }
      } else if (usage)
        await bookPlatformTokens(
          ctx,
          () => bookingContext(ctx, meteringContext(), options.tenantId),
          gate.periodStartIso,
          usage,
        );
    };
    return { tracker, settle };
  }

  // Reserves for one call; every throw from here is from before the provider saw the request.
  async function openCall(request: ChatRequest) {
    const gate = await beforeCall(request).catch((error: unknown) => {
      throw markCallNotSent(error);
    });
    const { tracker, settle } = settlementFor(request, gate);
    if (request.signal?.aborted) {
      // Nothing left the process, so an abort here must release the reservation, not bill the input.
      await settle({ kind: "error", error: new Error("aborted before the provider call") });
      throw new ProviderCallNotSentError(request.signal.reason);
    }
    return { gate, tracker, settle };
  }

  const chat = async (request: ChatRequest): Promise<ChatResponse> => {
    const { gate, settle } = await openCall(request);
    try {
      const response = await provider.chat(gatedRequest(request, gate));
      await settle({ kind: "done", response });
      return response;
    } catch (error) {
      await settle({ kind: "error", error });
      throw error;
    }
  };

  const originalChatStream = provider.chatStream?.bind(provider);
  const chatStream = originalChatStream
    ? async function* (request: ChatRequest): AsyncIterable<ChatStreamDelta> {
        const { gate, tracker, settle } = await openCall(request);
        try {
          for await (const delta of originalChatStream(gatedRequest(request, gate))) {
            tracker.observe(delta);
            if (delta.kind === "done") await settle({ kind: "done", response: delta.response });
            // usage deltas pass through: withProvenance, outside, strips them
            yield delta;
          }
        } catch (error) {
          await settle({ kind: "error", error });
          throw error;
        } finally {
          // A consumer break is a return completion, not a throw: only
          // `finally` sees it, and the tokens up to there were spent.
          await settle({ kind: "aborted" });
        }
      }
    : undefined;

  // Object.create keeps prototype members (capabilities, id) that a spread would drop.
  const wrapped = Object.create(provider) as LLMProvider;
  Object.defineProperty(wrapped, "chat", {
    value: chat,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  if (chatStream) {
    Object.defineProperty(wrapped, "chatStream", {
      value: chatStream,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return wrapped;
}
