import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
  type SessionUser,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { RateLimitError } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  burst,
  colleagueOf,
  createBarrier,
  outcomeOf,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type {
  RateLimitConfig,
  RateLimitDecision,
  RateLimitResolver,
} from "@cosmicdrift/kumiko-types/rate-limit-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  CapCounterHandlers,
  ROLLING_INCREMENTED_EVENT_QN,
  ROLLING_RELEASED_EVENT_QN,
} from "../constants.ts";
import {
  calendarMonthPeriodEndIso,
  currentCalendarMonthStartIso,
  type SoftHitNotifier,
} from "../enforce-cap.ts";
import { withCapEnforcement, withRollingCapEnforcement } from "../with-cap-enforcement.ts";
import { capStackForSuite, operator, PERIOD, ROLLING_WINDOW_DAYS } from "./cap-stage.ts";

type HandlerResult = Awaited<ReturnType<WriteHandlerDef["handler"]>>;
const success = { isSuccess: true as const, data: {} };
const behaviours = {
  ok: async (): Promise<HandlerResult> => success,
  throws: async (): Promise<HandlerResult> => {
    throw new Error("handler-boom");
  },
  fails: async (): Promise<HandlerResult> => ({
    isSuccess: false,
    error: {
      code: "slot_rejected",
      httpStatus: 422,
      message: "rejected",
      i18nKey: "errors.slot",
      details: {},
    },
  }),
  meets: async (): Promise<HandlerResult> => {
    await rendezvous.arrive();
    return success;
  },
  takesTime: async (): Promise<HandlerResult> => {
    await Bun.sleep(50);
    return success;
  },
};
let behaviour: keyof typeof behaviours = "ok";
let rendezvous = createBarrier({ expected: 2 });
let runs = 0;
const softHits: string[] = [];
const notify: SoftHitNotifier = ({ capName }) => {
  softHits.push(capName);
};

const sender = (name: string): WriteHandlerDef => ({
  name,
  schema: z.object({}),
  access: { roles: ["TenantAdmin"] },
  handler: () => {
    runs += 1;
    return behaviours[behaviour]();
  },
});

type CalendarCap = ReturnType<Parameters<typeof withCapEnforcement>[1]>;
/** The cap is named after its handler. */
const calendar = (handler: WriteHandlerDef, limit: number, extra: Partial<CalendarCap> = {}) =>
  withCapEnforcement(handler, () => ({
    capName: handler.name,
    periodStartIso: PERIOD,
    limit,
    profile: "hardSlot",
    notify,
    ...extra,
  }));
const rolling = (
  handler: WriteHandlerDef,
  capName: string,
  limit: number,
  profile: "hardSlot" | "burstable" = "hardSlot",
) =>
  withRollingCapEnforcement(handler, () => ({
    capName,
    windowDays: ROLLING_WINDOW_DAYS,
    limit,
    profile,
    notify,
  }));

const amountPayload = z.object({ amount: z.number().int().min(1) });
const gated = withCapEnforcement(
  {
    ...sender("gated"),
    schema: amountPayload,
    rateLimit: { per: "user", limit: 1, windowSeconds: 60 },
  },
  (event) => ({
    capName: "gated",
    periodStartIso: PERIOD,
    limit: 10,
    profile: "burstable",
    amount: amountPayload.parse(event.payload).amount,
    notify,
  }),
);

const composed = calendar(
  rolling(
    {
      ...sender("composed"),
      rateLimit: { per: "tenant+handler", limit: 100, windowSeconds: 60 },
    },
    "composed-inner",
    5,
  ),
  1,
);

const unknownCommit = calendar(sender("unknown-commit"), 5);
const reserveUnknownCommit = unknownCommit.reserveBeforeTransaction;
if (!reserveUnknownCommit) throw new Error("withCapEnforcement must set reserveBeforeTransaction");
let lastReservation: Awaited<ReturnType<typeof reserveUnknownCommit>>;

const commitProbeEntity = createEntity({
  name: "commit-probe",
  table: "cap_commit_probes",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const commitProbe = createEntityExecutor(commitProbeEntity);

const nested = (target: string): WriteHandlerDef => ({
  ...sender(`${target}-nested`),
  handler: (_event, ctx) => ctx.dispatch.write(`capped:write:${target}`, {}),
});

const monthStart = currentCalendarMonthStartIso();
const OVERRIDE_SECONDS = 2 * 60 * 60;
const overrideEnd = Temporal.Now.instant().add({ seconds: OVERRIDE_SECONDS }).toString();

const cappedFeature = defineFeature("capped", (r) => {
  r.entity(commitProbeEntity);
  r.writeHandler(calendar(sender("send"), 5, { profile: "burstable" }));
  r.writeHandler(rolling(sender("rolling-send"), "rolling-send", 5, "burstable"));
  r.writeHandler(calendar(sender("send-ten"), 10, { profile: "burstable" }));
  r.writeHandler(calendar(sender("slot"), 3));
  r.writeHandler(nested("slot"));
  r.writeHandler(rolling(sender("rolling-slot"), "rolling-slot", 3));
  r.writeHandler(nested("rolling-slot"));
  r.writeHandler(calendar(sender("wide"), 1000));
  r.writeHandler(gated);
  r.writeHandler(composed);
  r.writeHandler({
    ...unknownCommit,
    reserveBeforeTransaction: async (event, ctx) => {
      lastReservation = await reserveUnknownCommit(event, ctx);
      return lastReservation;
    },
  });
  // The handler succeeds; the deferred trigger from beforeAll rejects the row only at COMMIT.
  const failingAtCommit: WriteHandlerDef = {
    ...sender("commit-fails"),
    handler: (event, ctx) =>
      commitProbe.executor.create({ label: "commit-fails" }, event.user, ctx.db),
  };
  r.writeHandler(calendar(failingAtCommit, 3));
  const month = { periodStartIso: monthStart };
  r.writeHandler(calendar(sender("monthly"), 1, { ...month, i18nKey: "probe:errors.cap" }));
  r.writeHandler(calendar(sender("override"), 1, { ...month, periodEndIso: overrideEnd }));
});

const rateLimitBuckets = new Map<string, number>();
const rateLimitCharges: string[] = [];
const decisionFor = (config: RateLimitConfig, used: number): RateLimitDecision => ({
  allowed: used <= config.limit,
  limit: config.limit,
  remaining: Math.max(0, config.limit - used),
  retryAfterSeconds: 1,
  windowSeconds: config.windowSeconds,
  resetAt: Temporal.Instant.fromEpochMilliseconds(0),
});
const rateLimit: RateLimitResolver = {
  check: async (_bucket, config) => decisionFor(config, 0),
  peek: async (_bucket, config) => decisionFor(config, 0),
  enforce: async (bucket, config) => {
    rateLimitCharges.push(bucket);
    const used = (rateLimitBuckets.get(bucket) ?? 0) + 1;
    rateLimitBuckets.set(bucket, used);
    const decision = decisionFor(config, used);
    if (decision.allowed) return decision;
    throw new RateLimitError({ ...decision, bucket, resetAt: decision.resetAt.toString() });
  },
  enforceAll: (requests) =>
    Promise.all(requests.map(({ bucket, config }) => rateLimit.enforce(bucket, config))),
};

const stage = capStackForSuite(() => ({ features: [cappedFeature], extraContext: { rateLimit } }));
const { stack, counter, counterRow, rollingUsage, reservations } = stage;
const NO_RESERVATION = { open: [], settled: 0 };

beforeAll(async () => {
  await asRawClient(stack.db).unsafe(`
    CREATE FUNCTION cap_commit_probe_reject_at_commit() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'rejected at commit';
    END;
    $$ LANGUAGE plpgsql`);
  await asRawClient(stack.db).unsafe(`
    CREATE CONSTRAINT TRIGGER cap_commit_probe_commit_gate
    AFTER INSERT ON "${commitProbe.table.tableName}"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION cap_commit_probe_reject_at_commit()`);
});

beforeEach(() => {
  behaviour = "ok";
  rendezvous = createBarrier({ expected: 2 });
  runs = 0;
  softHits.length = 0;
  rateLimitBuckets.clear();
  rateLimitCharges.length = 0;
});

const write = (user: SessionUser, handler: string, payload: object = {}) =>
  stack.http.write(`capped:write:${handler}`, payload, user);
const send = async (user: SessionUser, handler: string, payload: object = {}) =>
  outcomeOf(await write(user, handler, payload));
async function sendOk(user: SessionUser, handler: string, times: number) {
  for (let i = 0; i < times; i++) expect(await send(user, handler)).toBe("200");
}

// All callers are plain TenantAdmins without an escapeHatch: dispatching the SystemAdmin-only
// increment handlers from the wrapper would answer them with access_denied.
describe.each([
  { kind: "calendar", prefix: "", used: counter, unused: undefined },
  { kind: "rolling", prefix: "rolling-", used: rollingUsage, unused: 0 },
])("$kind cap", ({ prefix, used, unused }) => {
  // Limit 5 burstable is hard at 6, with no whole number in the soft zone.
  const SEND = `${prefix}send`;
  // Limit 3 hardSlot.
  const SLOT = `${prefix}slot`;

  test("under the cap every success runs the handler and counts 1", async () => {
    const user = userOfNewTenant();
    await sendOk(user, SEND, 3);
    expect(await used(user, SEND)).toBe(3);
    expect({ runs, softHits }).toEqual({ runs: 3, softHits: [] });
    expect(await reservations(user)).toEqual(NO_RESERVATION);
  });
  test("at the hard cap the handler does not run and nothing is counted", async () => {
    const user = userOfNewTenant();
    await sendOk(user, SEND, 6);
    expect(await used(user, SEND)).toBe(6);
    expect(await send(user, SEND)).toBe("429 cap_exceeded");
    expect(await used(user, SEND)).toBe(6);
    expect(runs).toBe(6);
  });
  test("a failed send uses no quota: exactly five more fit after one success", async () => {
    const user = userOfNewTenant();
    await sendOk(user, SEND, 1);
    behaviour = "throws";
    expect(await send(user, SEND)).toStartWith("500");
    expect(await used(user, SEND)).toBe(1);
    behaviour = "ok";
    await sendOk(user, SEND, 5);
    expect(await send(user, SEND)).toBe("429 cap_exceeded");
    expect(runs).toBe(7);
  });
  test("another tenant's usage stays untouched", async () => {
    const [sending, other] = [userOfNewTenant(), userOfNewTenant()];
    await sendOk(sending, SEND, 3);
    expect(await used(sending, SEND)).toBe(3);
    expect(await used(other, SEND)).toBe(unused);
  });

  test("hardSlot blocks right at the limit", async () => {
    const user = userOfNewTenant();
    await sendOk(user, SLOT, 3);
    expect(await send(user, SLOT)).toBe("429 cap_exceeded");
    expect(await used(user, SLOT)).toBe(3);
  });
  test("parallel calls book exactly the limit, also racing on the first create", async () => {
    const user = userOfNewTenant();
    const { statuses } = await burst(stack, 6, () => write(user, SLOT));
    expect(statuses).toEqual({ 200: 3, 429: 3 });
    expect(runs).toBe(3);
    expect(await used(user, SLOT)).toBe(3);
    expect(await reservations(user)).toEqual(NO_RESERVATION);
  });
  test.each([
    ["throws", "500 internal_error"],
    ["fails", "422 slot_rejected"],
  ] as const)("a handler that %s gives the reservation back", async (failure, outcome) => {
    const user = userOfNewTenant();
    behaviour = failure;
    expect(await send(user, SLOT)).toBe(outcome);
    expect(runs).toBe(1);
    expect(await used(user, SLOT)).toBe(0);
    expect(await reservations(user)).toEqual(NO_RESERVATION);
    behaviour = "ok";
    await sendOk(user, SLOT, 3);
  });
  test("a nested ctx.dispatch.write is rejected instead of running unreserved", async () => {
    const user = userOfNewTenant();
    expect(await send(user, `${SLOT}-nested`)).toStartWith("500");
    expect(runs).toBe(0);
    expect(await used(user, SLOT)).toBe(unused);
    expect(await reservations(user)).toEqual(NO_RESERVATION);
  });
});

describe("reservation around the handler", () => {
  test("crossing the soft threshold sets the warn flag, the hard cap blocks", async () => {
    const user = userOfNewTenant();
    // Limit 10 burstable: the 12th call sees 11 (soft), the 13th sees 12 (hard).
    await sendOk(user, "send-ten", 12);
    expect(await counterRow(user, "send-ten")).toMatchObject({
      value: 12,
      lastSoftWarnedAt: expect.any(String),
    });
    expect(await send(user, "send-ten")).toBe("429 cap_exceeded");
  });
  test("two calls on one counter can be inside the handler at the same time", async () => {
    const user = userOfNewTenant();
    behaviour = "meets";
    const { statuses } = await burst(stack, 2, () => write(user, "slot"));
    expect(statuses).toEqual({ 200: 2 });
    expect(rendezvous.arrived).toBe(2);
  });
  test.each([
    ["re-entering the capped handler is rejected and releases", "slot-nested", 500, 0],
    ["with the capped handler twice reserves per command", "slot", 200, 2],
  ])("a batch %s", async (_name, second, status, booked) => {
    const user = userOfNewTenant();
    const commands = ["slot", second].map((name) => ({
      type: `capped:write:${name}`,
      payload: {},
    }));
    expect((await stack.http.batch(commands, user)).status).toBe(status);
    expect(await counter(user, "slot")).toBe(booked);
  });
  test("a failed COMMIT after a successful handler gives the reservation back", async () => {
    const user = userOfNewTenant();
    expect((await write(user, "commit-fails")).status).toBeGreaterThanOrEqual(500);
    expect(await counter(user, "commit-fails")).toBe(0);
  });
  test("more requests than pool connections complete: the handler holds none", async () => {
    const user = userOfNewTenant();
    const requests = stack.dbPoolMax + 2;
    behaviour = "takesTime";
    const outcomes = await Promise.all(Array.from({ length: requests }, () => send(user, "wide")));
    expect(outcomes).toEqual(Array(requests).fill("200"));
    expect(await counter(user, "wide")).toBe(requests);
  });
  test("rolling: a failed write nets out as one more increment and one release", async () => {
    const user = userOfNewTenant();
    await sendOk(user, "rolling-slot", 1);
    behaviour = "fails";
    expect(await send(user, "rolling-slot")).toBe("422 slot_rejected");
    expect(await rollingUsage(user, "rolling-slot")).toBe(1);
    expect(await reservations(user)).toEqual(NO_RESERVATION);
    const events = await selectMany(stack.db, eventsTable, { tenantId: user.tenantId });
    expect(events.map((event) => event["type"]).sort()).toEqual([
      ROLLING_INCREMENTED_EVENT_QN,
      ROLLING_INCREMENTED_EVENT_QN,
      ROLLING_RELEASED_EVENT_QN,
    ]);
  });
  test("releasing a reservation whose confirm committed changes nothing", async () => {
    const user = userOfNewTenant();
    await sendOk(user, "unknown-commit", 1);
    expect(await counter(user, "unknown-commit")).toBe(1);
    expect(await reservations(user)).toEqual(NO_RESERVATION);
    // The dispatcher releases when it cannot tell whether COMMIT went through.
    if (typeof lastReservation !== "object") throw new Error("expected a reservation handle");
    await lastReservation.release();
    expect(await counter(user, "unknown-commit")).toBe(1);
  });
});

describe("gates run before the reservation", () => {
  test.each<[string, number, (seeder: SessionUser) => SessionUser, string]>([
    ["a rate-limited caller", 1, (seeder) => seeder, "429 rate_limited"],
    ["no access", 1, (seeder) => colleagueOf(seeder, ["Viewer"]), "403 access_denied"],
    ["an invalid payload", 0, (seeder) => colleagueOf(seeder), "400 validation_error"],
  ])("%s uses no quota and triggers no soft-warn", async (_name, amount, caller, refusal) => {
    const seeder = userOfNewTenant();
    // 11 is the soft threshold of limit 10 burstable.
    expect(await send(seeder, "gated", { amount: 11 })).toBe("200");
    expect(await send(caller(seeder), "gated", { amount })).toBe(refusal);
    expect(await counterRow(seeder, "gated")).toMatchObject({ value: 11, lastSoftWarnedAt: null });
    expect({ runs, softHits }).toEqual({ runs: 1, softHits: [] });
    expect(await reservations(seeder)).toEqual(NO_RESERVATION);
  });
  test("control: an accepted caller at the soft threshold triggers soft-warn", async () => {
    const seeder = userOfNewTenant();
    expect(await send(seeder, "gated", { amount: 11 })).toBe("200");
    expect(softHits).toEqual([]);
    expect(await send(colleagueOf(seeder), "gated", { amount: 1 })).toBe("200");
    expect(softHits).toEqual(["gated"]);
    expect(await counterRow(seeder, "gated")).toMatchObject({
      value: 12,
      lastSoftWarnedAt: expect.any(String),
    });
  });
});

describe("wrapped around another capped handler", () => {
  const usage = async (user: SessionUser) => ({
    inner: await rollingUsage(user, "composed-inner"),
    outer: await counter(user, "composed"),
  });
  test("both caps are booked, the inner rate limit still applies", async () => {
    const user = userOfNewTenant();
    await sendOk(user, "composed", 1);
    expect(await usage(user)).toEqual({ inner: 1, outer: 1 });
    expect(rateLimitCharges).toEqual([`tenant+handler:${user.tenantId}:capped:write:composed`]);
  });
  test("an outer rejection gives the inner reservation back", async () => {
    const user = userOfNewTenant();
    await sendOk(user, "composed", 1);
    expect(await send(user, "composed")).toBe("429 cap_exceeded");
    expect(runs).toBe(1);
    expect(await usage(user)).toEqual({ inner: 1, outer: 1 });
    expect(await reservations(user)).toEqual(NO_RESERVATION);
  });
});

// A crashed process leaves its booking and the reservation row behind.
describe("the next reserve sweeps orphaned reservations", () => {
  test("calendar: an expired one is given back, a live one stays", async () => {
    const user = operator();
    const orphans = { capName: "gated", periodStartIso: PERIOD, amount: 3 };
    await stack.http.writeOk(CapCounterHandlers.increment, orphans, user);
    await stage.insertReservation(user, { capName: "gated", kind: "calendar", amount: 2 }, -1);
    await stage.insertReservation(user, { capName: "gated", kind: "calendar", amount: 1 }, 30);
    expect(await send(colleagueOf(user), "gated", { amount: 1 })).toBe("200");
    // 3 orphaned - 2 expired + 1 new
    expect(await counter(user, "gated")).toBe(2);
    expect(await reservations(user)).toEqual({ open: [1], settled: 0 });
  });
  test("rolling: the release names the time of the increment it undoes", async () => {
    const user = operator();
    const orphan = { capName: "rolling-slot", amount: 2 };
    await stack.http.writeOk(CapCounterHandlers.incrementRolling, orphan, user);
    const row = await stage.insertReservation(user, { ...orphan, kind: "rolling" }, -1);
    expect(await rollingUsage(user, "rolling-slot")).toBe(2);
    await sendOk(colleagueOf(user), "rolling-slot", 1);
    // 2 orphaned - 2 expired + 1 new
    expect(await rollingUsage(user, "rolling-slot")).toBe(1);
    expect(await reservations(user)).toEqual(NO_RESERVATION);
    const released = { tenantId: user.tenantId, type: ROLLING_RELEASED_EVENT_QN };
    expect(await selectMany(stack.db, eventsTable, released)).toMatchObject([
      { payload: { incrementedAt: row.createdAt.toString() } },
    ]);
  });
});

describe("cap_exceeded carries the period end", () => {
  const monthEnd = calendarMonthPeriodEndIso(monthStart);
  test.each([
    ["monthly", monthEnd, "probe:errors.cap", 31 * 24 * 60 * 60],
    ["override", overrideEnd, "errors.cap.exceeded", OVERRIDE_SECONDS],
  ])("%s: resetAt and Retry-After match", async (handler, resetAt, i18nKey, maxSeconds) => {
    const user = userOfNewTenant();
    await sendOk(user, handler, 1);
    const response = await write(user, handler);
    expect(response.status).toBe(429);
    const retryAfterSeconds = Number(response.headers.get("Retry-After"));
    expect(await response.json()).toMatchObject({
      error: { code: "cap_exceeded", i18nKey, details: { resetAt, retryAfterSeconds } },
    });
    expect(Number.isInteger(retryAfterSeconds)).toBe(true);
    expect(retryAfterSeconds).toBeGreaterThan(0);
    expect(retryAfterSeconds).toBeLessThanOrEqual(maxSeconds);
    const secondsToReset = (Temporal.Instant.from(resetAt).epochMilliseconds - Date.now()) / 1000;
    // Only the second rounding and the request latency may separate header and clock.
    expect(Math.abs(retryAfterSeconds - secondsToReset)).toBeLessThan(10);
  });
});
