// Pure unit tests for the enforce-cap helpers. Mocks ctx.db's
// select-chains via tiny in-memory stubs so we hit every branch
// without spinning up the test-stack — the real event-store +
// dispatcher integration is exercised in cap-counter.integration.ts.

import { describe, expect, mock, test } from "bun:test";
// Temporal: rely on the global ambient declaration from temporal-spec.
// The framework polyfill is loaded by setupTestStack, but pure unit
// tests (no stack) need a manual polyfill — vitest.setup.ts does that.
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ROLLING_INCREMENTED_EVENT_QN } from "../constants.ts";
import {
  assertBelowHardCap,
  CAP_TOLERANCES,
  CapExceededError,
  calendarMonthPeriodEndIso,
  currentCalendarMonthStartIso,
  enforceCap,
  enforceCapAndMaybeNotify,
  enforceRollingCap,
  enforceRollingCapAndMaybeNotify,
} from "../enforce-cap.ts";

// Test-mock: ctx.db exposes TenantDb-style selectMany (production path)
// plus legacy drizzle .select().from().where() chain stubs.

function makeMockDb(rows: unknown[]) {
  // Honors the event `type` filter (rolling usage reads incremented and released events
  // separately); every other filter is ignored, as before.
  const selectMany = async (
    _table: unknown,
    where?: { type?: string },
    options?: { limit?: number },
  ) => {
    const matching =
      where?.type === undefined
        ? rows
        : rows.filter((row) => (row as { type?: string }).type === where.type);
    return options?.limit !== undefined ? matching.slice(0, options.limit) : matching;
  };
  return {
    unsafe: async () => rows,
    selectMany,
    begin: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({ unsafe: async () => rows, selectMany, begin: async () => undefined }),
    select: () => ({
      from: () => ({
        where: Object.assign(async () => rows, {
          // calendar path also chains .limit(1) after .where()
          limit: async () => rows,
        }),
      }),
    }),
  };
}

function stubCalendarCtx(rows: { value: number; lastSoftWarnedAt: unknown }[]) {
  const ctx = {
    db: makeMockDb(rows),
    user: { tenantId: "tenant-test" },
  };
  return ctx as unknown as Parameters<typeof enforceCap>[0];
}

function stubRollingCtx(eventPayloads: { amount: number }[], omitUser = false) {
  const rows = eventPayloads.map((p) => ({ payload: p, type: ROLLING_INCREMENTED_EVENT_QN }));
  const ctx = {
    db: makeMockDb(rows),
    ...(omitUser ? {} : { user: { tenantId: "tenant-test" } }),
  };
  return ctx as unknown as Parameters<typeof enforceRollingCap>[0];
}

const PERIOD = "2026-05-01T00:00:00Z";

// =============================================================================
// enforceCap — calendar-period
// =============================================================================

describe("enforceCap — burstable profile (mails / tokens)", () => {
  const opts = {
    capName: "mails-per-month",
    periodStartIso: PERIOD,
    limit: 1000,
    profile: "burstable" as const,
  };
  const ctxAt = (value: number, lastSoftWarnedAt: string | null = null) =>
    stubCalendarCtx([{ value, lastSoftWarnedAt }]);

  test("value below soft-threshold → ok", async () => {
    expect(await enforceCap(ctxAt(500), opts)).toMatchObject({ state: "ok", value: 500 });
  });

  test("no row exists yet → value=0, ok", async () => {
    const result = await enforceCap(stubCalendarCtx([]), opts);
    expect(result).toMatchObject({ state: "ok", value: 0 });
  });

  test("value at soft-threshold (1100, soft=1.1) → soft-hit, crossed=true on first warn", async () => {
    const result = await enforceCap(ctxAt(1100), opts);
    expect(result).toMatchObject({ state: "soft-hit", value: 1100, crossed: true });
  });

  test("value past soft, already warned → soft-hit, crossed=false (no re-notification)", async () => {
    const result = await enforceCap(ctxAt(1150, "2026-05-15T12:00:00Z"), opts);
    expect(result).toMatchObject({ state: "soft-hit", crossed: false });
  });

  test("value at hard-threshold (1200, hard=1.2) → throws CapExceededError", async () => {
    await expect(enforceCap(ctxAt(1200), opts)).rejects.toThrow(CapExceededError);
  });

  test("amount checks the last of the booked units: 1190 + 10 units passes, + 11 throws", async () => {
    const ctx = ctxAt(1190);
    const passing = await enforceCap(ctx, { ...opts, amount: 10 });
    expect(passing).toEqual({ state: "soft-hit", value: 1199, crossed: true });
    await expect(enforceCap(ctx, { ...opts, amount: 11 })).rejects.toThrow(CapExceededError);
  });

  test.each([0, -1, 1.5])("amount %p is rejected instead of bypassing the cap", async (amount) => {
    await expect(enforceCap(ctxAt(1200), { ...opts, amount })).rejects.toThrow(/positive integer/);
  });

  test("CapExceededError carries cap-name + limit + currentValue", async () => {
    const error = await enforceCap(ctxAt(1500), opts).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CapExceededError);
    expect(error).toMatchObject({
      code: "cap_exceeded",
      capName: "mails-per-month",
      limit: 1000,
      currentValue: 1500,
    });
  });
});

describe("enforceCap — storage profile (DB / files)", () => {
  const opts = {
    capName: "db-storage-mb",
    periodStartIso: PERIOD,
    limit: 10240,
    profile: "storage" as const,
  };

  test("storage profile is stricter — soft@100% hard@105%", async () => {
    expect(CAP_TOLERANCES.storage.soft).toBe(1.0);
    expect(CAP_TOLERANCES.storage.hard).toBe(1.05);
  });

  test("at exactly limit (storage soft=1.0) → soft-hit", async () => {
    const ctx = stubCalendarCtx([{ value: 10240, lastSoftWarnedAt: null }]);
    expect((await enforceCap(ctx, opts)).state).toBe("soft-hit");
  });

  test("at 1.05× limit (storage hard) → throws", async () => {
    const ctx = stubCalendarCtx([{ value: 10752, lastSoftWarnedAt: null }]);
    await expect(enforceCap(ctx, opts)).rejects.toThrow(CapExceededError);
  });
});

describe("enforceCap — hardSlot profile (apps-count)", () => {
  test("hardSlot has zero buffer — hard@100%", async () => {
    expect(CAP_TOLERANCES.hardSlot.hard).toBe(1.0);
  });

  test("at exactly limit → throws (hardSlot is hard)", async () => {
    const ctx = stubCalendarCtx([{ value: 5, lastSoftWarnedAt: null }]);
    const opts = {
      capName: "apps-count",
      periodStartIso: PERIOD,
      limit: 5,
      profile: "hardSlot" as const,
    };
    await expect(enforceCap(ctx, opts)).rejects.toThrow(CapExceededError);
  });
});

describe("enforceCap — egress profile", () => {
  test("egress has the largest hard-buffer (130%) — bursty traffic legitimate", async () => {
    expect(CAP_TOLERANCES.egress.hard).toBe(1.3);
  });
});

// =============================================================================
// enforceRollingCap — window-based reads over increment events
// =============================================================================

describe("enforceRollingCap — burstable profile (KI-tokens-7d)", () => {
  // `limit=10000` keeps 10000 × 1.1 = 11000 and × 1.2 = 12000 as
  // exact integers in floating-point arithmetic (50000 × 1.1 would be
  // 55000.00000000001).
  const opts = {
    capName: "ai-tokens-7d",
    windowDays: 7,
    limit: 10000,
    profile: "burstable" as const,
  };
  const usage = (...amounts: number[]) => stubRollingCtx(amounts.map((amount) => ({ amount })));

  test.each([
    ["no events in window → value=0, ok", [], 0],
    ["sums amounts across multiple events", [1000, 2500, 500], 4000],
  ])("%s", async (_, amounts, value) => {
    const result = await enforceRollingCap(usage(...amounts), opts);
    expect(result).toMatchObject({ state: "ok", value });
  });

  test("sum at soft-threshold (11000, soft=1.1×10000) → soft-hit, crossed=false", async () => {
    const result = await enforceRollingCap(usage(6000, 5000), opts);
    // The rolling counter does not track lastSoftWarnedAt, so crossed is always false.
    expect(result).toMatchObject({ state: "soft-hit", value: 11000, crossed: false });
  });

  test("sum at hard-threshold (12000, hard=1.2×10000) → throws CapExceededError", async () => {
    await expect(enforceRollingCap(usage(6000, 6000), opts)).rejects.toThrow(CapExceededError);
  });

  test("ignores malformed payloads (no `amount` field) — defensive against schema-drift", async () => {
    // Sums only the well-formed events. If a future event-shape lands
    // with a different field name, we don't blow up — just under-count.
    const ctx = stubRollingCtx([
      { amount: 1000 },
      // @ts-expect-error — testing defensive read
      { other: 9999 },
      { amount: 2000 },
    ]);
    expect(await enforceRollingCap(ctx, opts)).toMatchObject({ state: "ok", value: 3000 });
  });
});

describe("enforceRollingCap — input validation", () => {
  const opts = { capName: "x", windowDays: 7, limit: 1, profile: "burstable" as const };

  test("missing ctx.db → throws clear error", async () => {
    const ctx = { user: { tenantId: "t" } } as unknown as Parameters<typeof enforceRollingCap>[0];
    await expect(enforceRollingCap(ctx, opts)).rejects.toThrow(/ctx\.db missing/);
  });

  test("missing ctx.user.tenantId → throws clear error", async () => {
    const ctx = stubRollingCtx([], true);
    await expect(enforceRollingCap(ctx, opts)).rejects.toThrow(/tenantId missing/);
  });
});

// =============================================================================
// enforceCapAndMaybeNotify — Calendar + Notification-Wiring
// =============================================================================

describe("enforceCapAndMaybeNotify — calendar", () => {
  const baseOpts = {
    capName: "mails-per-month",
    periodStartIso: PERIOD,
    limit: 1000,
    profile: "burstable" as const,
  };

  // soft-hit crossed=true (notify payload + DB flag flip) needs the real
  // event-store executor, so it lives in cap-counter.integration.test.ts
  // scenario 6 instead of a mock-ctx test here.
  test.each<[string, number, string | null, "ok" | "soft-hit"]>([
    ["ok → notifier not called", 100, null, "ok"],
    [
      "soft-hit, crossed=false (already warned) → notifier not called again",
      1150,
      "2026-05-15T12:00:00Z",
      "soft-hit",
    ],
  ])("%s", async (_, value, lastSoftWarnedAt, state) => {
    const ctx = stubCalendarCtx([{ value, lastSoftWarnedAt }]);
    const notify = mock();
    const result = await enforceCapAndMaybeNotify(ctx, { ...baseOpts, notify });
    expect(result.state).toBe(state);
    expect(notify).not.toHaveBeenCalled();
  });

  test("hard-hit → throws CapExceededError BEVOR notifier feuert", async () => {
    const ctx = stubCalendarCtx([{ value: 1500, lastSoftWarnedAt: null }]);
    const notify = mock();
    await expect(enforceCapAndMaybeNotify(ctx, { ...baseOpts, notify })).rejects.toThrow(
      CapExceededError,
    );
    expect(notify).not.toHaveBeenCalled();
  });
});

// =============================================================================
// enforceRollingCapAndMaybeNotify — Rolling + Notification (no dedup)
// =============================================================================

describe("enforceRollingCapAndMaybeNotify — rolling", () => {
  const baseOpts = {
    capName: "ai-tokens-7d",
    windowDays: 7,
    limit: 10000,
    profile: "burstable" as const,
  };

  test("ok → notifier not called", async () => {
    const ctx = stubRollingCtx([{ amount: 100 }]);
    const notify = mock();
    const result = await enforceRollingCapAndMaybeNotify(ctx, { ...baseOpts, notify });
    expect(result.state).toBe("ok");
    expect(notify).not.toHaveBeenCalled();
  });

  test("soft-hit → notifier fires (no deduplication, caller responsibility)", async () => {
    const ctx = stubRollingCtx([{ amount: 6000 }, { amount: 5000 }]);
    const notify = mock();
    const result = await enforceRollingCapAndMaybeNotify(ctx, { ...baseOpts, notify });
    expect(result.state).toBe("soft-hit");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({
      capName: "ai-tokens-7d",
      value: 11000,
      limit: 10000,
      tenantId: "tenant-test",
    });
  });

  test("two consecutive soft-hit calls → notifier 2× (no deduplication)", async () => {
    // The caller must deduplicate notifications itself (cache entry, hourly cron). This
    // detects a refactor that adds deduplication without a projection row.
    const ctx = stubRollingCtx([{ amount: 11000 }]);
    const notify = mock();
    await enforceRollingCapAndMaybeNotify(ctx, { ...baseOpts, notify });
    await enforceRollingCapAndMaybeNotify(ctx, { ...baseOpts, notify });
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

// =============================================================================
// Period-Helpers
// =============================================================================

describe("currentCalendarMonthStartIso", () => {
  test("returns 1st of month at 00:00 UTC, ISO format", () => {
    const midMay = Temporal.Instant.from("2026-05-15T14:32:11Z");
    expect(currentCalendarMonthStartIso(midMay)).toBe("2026-05-01T00:00:00Z");
  });

  test.each([
    [
      "the last millisecond of a month still belongs to that month",
      "2026-11-30T23:59:59.999Z",
      "2026-11-01T00:00:00Z",
      "2026-12-01T00:00:00Z",
    ],
    [
      "the first instant of a month opens the new period",
      "2026-12-01T00:00:00Z",
      "2026-12-01T00:00:00Z",
      "2027-01-01T00:00:00Z",
    ],
    [
      "the last millisecond of December ends the period on Jan 1 of the next year",
      "2026-12-31T23:59:59.999Z",
      "2026-12-01T00:00:00Z",
      "2027-01-01T00:00:00Z",
    ],
  ])("%s", (_, instant, startIso, endIso) => {
    const start = currentCalendarMonthStartIso(Temporal.Instant.from(instant));
    expect(start).toBe(startIso);
    expect(calendarMonthPeriodEndIso(start)).toBe(endIso);
  });
});

// =============================================================================
// Aggregate-ID drift pins — changing the namespace would completely re-key
// tenant-stored counter history. These tests pin the UUIDs.
// =============================================================================

describe("aggregate-id namespaces — drift-pin", () => {
  test("calendar capCounterAggregateId stable for (tenant, capName, period)", async () => {
    const { capCounterAggregateId } = await import("../aggregate-id.ts");
    expect(capCounterAggregateId("tenant-1", "cap-x", "2026-05-01T00:00:00Z")).toBe(
      "2e74a706-7cc1-51ca-a1a7-89e5c5bccb7e",
    );
  });

  test("rolling rollingCapAggregateId stable for (tenant, capName)", async () => {
    const { rollingCapAggregateId } = await import("../aggregate-id.ts");
    expect(rollingCapAggregateId("tenant-1", "ai-tokens-7d")).toBe(
      "7d3dc5df-561f-555f-96d7-e9542d0de679",
    );
  });

  test("calendar and rolling produce DIFFERENT UUIDs for the same tuple", async () => {
    const { capCounterAggregateId, rollingCapAggregateId } = await import("../aggregate-id.ts");
    // Even with "1970-01-01..." as periodStart the calendar UUID must not collide with the
    // rolling one; otherwise the two streams would merge and counters would be incorrect.
    const calendarId = capCounterAggregateId("tenant-1", "ai-tokens-7d", "1970-01-01T00:00:00Z");
    const rollingId = rollingCapAggregateId("tenant-1", "ai-tokens-7d");
    expect(calendarId).not.toBe(rollingId);
  });
});

describe("calendarMonthPeriodEndIso", () => {
  test.each([
    ["adds one calendar month in UTC", "2026-07-01T00:00:00Z", "2026-08-01T00:00:00Z"],
    ["rolls December over into January", "2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z"],
  ])("%s", (_, startIso, endIso) => {
    expect(calendarMonthPeriodEndIso(startIso)).toBe(endIso);
  });
});

describe("CapExceededError reset info", () => {
  const now = Temporal.Instant.from("2026-07-10T00:00:00Z");
  const tolerance = CAP_TOLERANCES.hardSlot;
  const julyCap = {
    capName: "c",
    limit: 1,
    profile: "hardSlot" as const,
    periodStartIso: "2026-07-01T00:00:00Z",
  };
  const errorWith = (info?: ConstructorParameters<typeof CapExceededError>[4]) =>
    new CapExceededError("c", 1, 1, tolerance, info);

  test("resetAt and retryAfterSeconds are derived from the period end", () => {
    const err = errorWith({ resetAt: "2026-08-01T00:00:00Z", now });
    const reset = { resetAt: "2026-08-01T00:00:00Z", retryAfterSeconds: 22 * 24 * 3600 };
    expect(err.resetAt).toBe(reset.resetAt);
    expect(err.retryAfterSeconds).toBe(reset.retryAfterSeconds);
    expect(err.details).toMatchObject(reset);
    expect(err.i18nParams?.["resetAt"]).toBe("2026-08-01T00:00:00Z");
    expect(err.message).toContain("Resets at 2026-08-01T00:00:00Z");
    expect(err.i18nKey).toBe("errors.cap.exceeded");
  });

  test("retryAfterSeconds rounds up and never goes negative", () => {
    expect(errorWith({ resetAt: "2026-07-10T00:00:00.500Z", now }).retryAfterSeconds).toBe(1);
    expect(errorWith({ resetAt: "2026-07-01T00:00:00Z", now }).retryAfterSeconds).toBe(0);
  });

  test("custom i18nKey replaces the default", () => {
    expect(errorWith({ i18nKey: "x:errors.cap" }).i18nKey).toBe("x:errors.cap");
  });

  test("without resetAt (rolling cap) there is no retry info", () => {
    const err = errorWith();
    expect(err.resetAt).toBeUndefined();
    expect(err.retryAfterSeconds).toBeUndefined();
  });

  test("assertBelowHardCap defaults to the month end, honors periodEndIso, rejects an end before the start", () => {
    expect(() => assertBelowHardCap(1, julyCap)).toThrow(
      expect.objectContaining({ resetAt: "2026-08-01T00:00:00Z" }),
    );
    expect(() =>
      assertBelowHardCap(1, { ...julyCap, periodEndIso: "2026-07-15T00:00:00Z" }),
    ).toThrow(expect.objectContaining({ resetAt: "2026-07-15T00:00:00Z" }));
    expect(() =>
      assertBelowHardCap(1, { ...julyCap, periodEndIso: "2026-07-01T00:00:00Z" }),
    ).toThrow(/must be after periodStartIso/);
  });

  test("a subject-scoped cap reports its scope in the error details, a tenant cap reports none", () => {
    expect(() => assertBelowHardCap(1, { ...julyCap, scope: "subject" })).toThrow(
      expect.objectContaining({ details: expect.objectContaining({ scope: "subject" }) }),
    );
    expect(() => assertBelowHardCap(1, julyCap)).toThrow(
      expect.objectContaining({
        details: expect.not.objectContaining({ scope: expect.anything() }),
      }),
    );
  });

  test("assertBelowHardCap rejects a misconfigured period even below the limit", () => {
    const cap = { ...julyCap, limit: 10 };
    expect(() => assertBelowHardCap(0, { ...cap, periodEndIso: "2026-07-01T00:00:00Z" })).toThrow(
      /must be after periodStartIso/,
    );
    expect(() => assertBelowHardCap(0, { ...cap, periodEndIso: "not-a-date" })).toThrow();
    expect(() => assertBelowHardCap(0, cap)).not.toThrow();
  });
});
