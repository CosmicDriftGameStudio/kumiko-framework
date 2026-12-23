import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  attachOutsideTransaction,
  createEntityExecutor,
  createSystemUser,
  defineFeature,
  type HandlerContext,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  burst,
  createBarrier,
  outcomeOf,
  probeWriteHandler,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { bookCapUsage } from "../book-cap-usage.ts";
import {
  calendarCapReservationHandle,
  reserveCalendarCapUsage,
} from "../calendar-cap-usage-reservation.ts";
import {
  releaseCapReservation,
  releaseExpiredCapReservations,
  reserveCalendarCap,
  settleCalendarCapReservation,
} from "../cap-reservation.ts";
import { CAP_RESERVATION_TTL_MINUTES, CAP_SETTLED_TOMBSTONE_TTL_MINUTES } from "../constants.ts";
import type { SoftHitNotifier } from "../enforce-cap.ts";
import { capCounterEntity } from "../entity.ts";
import { capReservationsTable } from "../tables.ts";
import { withCapEnforcement } from "../with-cap-enforcement.ts";
import { capStackForSuite, PERIOD } from "./cap-stage.ts";

const { table: capCounterTable } = createEntityExecutor(capCounterEntity);
const calendarCap = (capName: string) => ({ capName, periodStartIso: PERIOD });
const hardSlot = (capName: string) => ({ ...calendarCap(capName), profile: "hardSlot" as const });

// Runs between reserve and settle, so a test can look at the open row or have it swept.
let whileReserved: (() => Promise<void>) | undefined;

const reservePayload = z.object({
  capName: z.string(),
  amount: z.number().int().min(1),
  limit: z.number().default(100),
  /** Without it the reservation stays open for later requests. */
  actual: z.number().int().min(0).optional(),
  outsideTransaction: z.boolean().optional(),
  reservationId: z.string().optional(),
});
const reserveHandler = probeWriteHandler("reserve", reservePayload, async (ctx, payload) => {
  const { actual, capName, ...spec } = payload;
  const reservation = await reserveCalendarCapUsage(ctx, { ...hardSlot(capName), ...spec });
  if (actual !== undefined) {
    const hook = whileReserved;
    // One request only: the hook itself reserves through this handler.
    whileReserved = undefined;
    await hook?.();
    await reservation.settle(actual);
  }
  return { reservationId: reservation.reservationId };
});

const stepPayload = z.object({
  capName: z.string(),
  reservationId: z.string(),
  action: z.enum(["consume", "settle", "release", "sweep"]),
  amount: z.number().int().min(0),
});
const stepHandler = probeWriteHandler("step", stepPayload, async (ctx, payload) => {
  const { capName, reservationId, action, amount } = payload;
  const cap = calendarCap(capName);
  const handle = calendarCapReservationHandle(ctx, reservationId, cap);
  await {
    consume: () => handle.consume(amount),
    settle: () =>
      settleCalendarCapReservation(ctx, reservationId, { ...cap, actualAmount: amount }),
    release: () => handle.release(),
    sweep: () => releaseExpiredCapReservations(ctx, capName),
  }[action]();
});

let settleBarrier = createBarrier({ expected: 1 });
const lifecycleStep = z.enum(["settle", "settle-twice", "release", "handle-release", "barrier"]);
type LifecycleStep = z.infer<typeof lifecycleStep>;
const lifecyclePayload = z.object({
  capName: z.string(),
  amount: z.number().int().min(1),
  actual: z.number().int().min(0),
  steps: z.array(lifecycleStep),
});
// Drives the low-level settle and release: the handle's in-memory state would reject a second
// settle before it reaches the row logic under test.
const lifecycleHandler = probeWriteHandler("lifecycle", lifecyclePayload, async (ctx, payload) => {
  const { capName, amount, actual, steps } = payload;
  const cap = calendarCap(capName);
  const reservation = await reserveCalendarCap(ctx, { ...cap, amount });
  const { reservationId } = reservation;
  const settle = () =>
    settleCalendarCapReservation(ctx, reservationId, { ...cap, actualAmount: actual });
  const run: Record<LifecycleStep, () => Promise<unknown>> = {
    settle,
    "settle-twice": () => Promise.all([settle(), settle()]),
    release: () => releaseCapReservation(ctx, reservationId),
    "handle-release": () => reservation.release(),
    barrier: () => settleBarrier.arrive(),
  };
  for (const step of steps) await run[step]();
});

const softHits: string[] = [];
const notify: SoftHitNotifier = ({ tenantId, capName }) => {
  softHits.push(`${tenantId}:${capName}`);
};
const storagePayload = z.object({ amount: z.number().int().min(1) });
const storageHandler = withCapEnforcement(
  probeWriteHandler("storage", storagePayload, async () => ({})),
  (event) => ({
    ...calendarCap("storage"),
    limit: 100,
    profile: "storage",
    amount: storagePayload.parse(event.payload).amount,
    notify,
  }),
);

// The context a metering caller builds: another tenant's user on the caller's system-mode dbs.
function contextOf(ctx: HandlerContext, otherTenantId: string): HandlerContext {
  if (!ctx.systemDb) throw new Error("expected a systemScope handler");
  const { systemDb, ...rest } = ctx;
  return {
    ...rest,
    user: createSystemUser(otherTenantId as TenantId),
    db: attachOutsideTransaction(
      systemDb.acknowledgeCrossTenant("cap-counter reservation test"),
      systemDb.outsideTransaction.acknowledgeCrossTenant("cap-counter reservation test"),
    ),
  };
}
const otherTenant = z.object({ otherTenantId: z.string(), capName: z.string() });
const foreignRow = otherTenant.extend({ reservationId: z.string() });

const tenantFeature = defineFeature("tenantcap", (r) => {
  r.writeHandler(reserveHandler);
  r.writeHandler(stepHandler);
  r.writeHandler(lifecycleHandler);
});
const systemFeature = defineFeature("systemcap", (r) => {
  r.systemScope();
  r.writeHandler(reserveHandler);
  r.writeHandler(storageHandler);
  r.writeHandler(
    probeWriteHandler("reserve-for-other", otherTenant, async (ctx, { otherTenantId, capName }) => {
      const spec = { ...hardSlot(capName), limit: 100, amount: 2 };
      await reserveCalendarCapUsage(contextOf(ctx, otherTenantId), spec);
    }),
  );
  r.writeHandler(
    probeWriteHandler("settle-foreign-row", foreignRow, async (ctx, payload) => {
      const other = contextOf(ctx, payload.otherTenantId);
      await releaseCapReservation(other, payload.reservationId);
      const settled = { ...calendarCap(payload.capName), actualAmount: 1 };
      await settleCalendarCapReservation(other, payload.reservationId, settled);
    }),
  );
  // The metering shape: the job's context spread into a handler-shaped one for another tenant.
  r.job({
    name: "meter-other",
    trigger: { manual: true },
    handler: async (rawPayload, ctx) => {
      const { otherTenantId, capName } = otherTenant.parse(rawPayload);
      if (!ctx.systemDb) throw new Error("expected a systemScope job");
      const { systemDb, ...rest } = ctx;
      const metering = {
        ...rest,
        user: createSystemUser(otherTenantId as TenantId),
        db: systemDb.acknowledgeCrossTenant("cap-counter metering job test"),
      };
      const inPlace = { ...hardSlot(capName), outsideTransaction: false };
      await bookCapUsage(metering, { ...inPlace, amount: 2 });
      const spec = { ...inPlace, limit: 100, amount: 1 };
      await (await reserveCalendarCapUsage(metering, spec)).settle(3);
    },
  });
});
const jobFeature = defineFeature("jobcap", (r) => {
  r.job({
    name: "reserve-settle",
    trigger: { manual: true },
    handler: async (rawPayload, ctx) => {
      const { capName, amount, limit, actual = 0 } = reservePayload.parse(rawPayload);
      const spec = { ...hardSlot(capName), limit, amount };
      await (await reserveCalendarCapUsage(ctx, spec)).settle(actual);
    },
  });
});

const stage = capStackForSuite(() => ({
  features: [tenantFeature, systemFeature, jobFeature],
  jobs: { consumerLane: "worker" },
}));
const { stack, counter, counterRow, reservations } = stage;

beforeEach(() => {
  whileReserved = undefined;
  softHits.length = 0;
});
afterEach(() => {
  setSystemTime();
});

const advanceClock = (minutes: number) =>
  setSystemTime(Temporal.Now.instant().add({ minutes }).epochMilliseconds);
const reserve = (user: SessionUser, payload: object) =>
  stack.http.writeOk<{ reservationId: string }>("tenantcap:write:reserve", payload, user);
const reserveResponse = (user: SessionUser, payload: object) =>
  stack.http.write("tenantcap:write:reserve", payload, user);

describe("reserveCalendarCapUsage", () => {
  test.each<[string, number, object, number, number, number[]]>([
    ["reserve and settle in one request", 8, { limit: 3, amount: 1, actual: 1 }, 3, 3, []],
    ["two open reservations just below the hard cap", 2, { limit: 10, amount: 9 }, 1, 9, [9]],
  ])("the limit is exact in parallel: %s", async (_name, requests, cap, fitting, booked, open) => {
    const user = userOfNewTenant();
    const { responses } = await burst(stack, requests, () =>
      reserveResponse(user, { capName: "parallel", ...cap }),
    );
    const outcomes = await Promise.all(responses.map(outcomeOf));
    expect(outcomes.sort()).toEqual([
      ...Array(fitting).fill("200"),
      ...Array(requests - fitting).fill("429 cap_exceeded"),
    ]);
    expect(await counter(user, "parallel")).toBe(booked);
    expect((await reservations(user)).open).toEqual(open);
  });
  test("settle books the actual amount, above and below the reservation", async () => {
    const user = userOfNewTenant();
    const counts: unknown[] = [];
    for (const [amount, actual] of [
      [3, 5],
      [4, 1],
      [2, 0],
    ]) {
      await reserve(user, { capName: "settle", amount, actual });
      counts.push(await counter(user, "settle"));
    }
    expect(counts).toEqual([5, 6, 6]);
    expect((await reservations(user)).open).toEqual([]);
  });
  test("a reservation id passed by the caller is the id of the row", async () => {
    const user = userOfNewTenant();
    const reservationId = generateId();
    let openRows: readonly unknown[] = [];
    whileReserved = async () => {
      openRows = await selectMany(stack.db, capReservationsTable, { tenantId: user.tenantId });
    };
    const reserved = await reserve(user, {
      capName: "own-id",
      amount: 1,
      actual: 1,
      reservationId,
    });
    expect(reserved).toMatchObject({ reservationId });
    expect(openRows).toMatchObject([{ id: reservationId }]);
  });
  test("settle after the row was swept books the full actual amount once", async () => {
    const user = userOfNewTenant();
    whileReserved = async () => {
      await stage.expireReservations(user, "swept");
      await reserve(user, { capName: "swept", amount: 1, actual: 1 });
    };
    await reserve(user, { capName: "swept", amount: 3, actual: 2 });
    // 3 reserved, swept back to 0, nested call +1, own settle +2
    expect(await counter(user, "swept")).toBe(3);
    expect((await reservations(user)).open).toEqual([]);
  });
  test("an in-place reservation on the handler's transaction-bound db is rejected", async () => {
    const user = userOfNewTenant();
    const inPlace = { capName: "in-place", amount: 1, actual: 1, outsideTransaction: false };
    expect((await reserveResponse(user, inPlace)).status).toBeGreaterThanOrEqual(400);
    expect(await counter(user, "in-place")).toBeUndefined();
  });
});

describe("calendarCapReservationHandle across requests", () => {
  type Action = z.infer<typeof stepPayload>["action"];
  async function openReservation(user: SessionUser, capName: string, amount: number) {
    const { reservationId } = await reserve(user, { capName, limit: 10, amount });
    return (action: Action, stepAmount = 0) =>
      stack.http.write(
        "tenantcap:write:step",
        { capName, reservationId, action, amount: stepAmount },
        user,
      );
  }
  const AFTER_TTL = CAP_RESERVATION_TTL_MINUTES + 1;

  // [action, amount, counter afterwards]; a refused step also names its refusal.
  // The amount of a sweep or wait is the minutes the clock moves on before it.
  type Step = [Action | "wait", number, number | string];
  type Send = Awaited<ReturnType<typeof openReservation>>;
  async function play(user: SessionUser, send: Send, steps: readonly Step[]): Promise<Step[]> {
    const played: Step[] = [];
    for (const [action, amount] of steps) {
      if (action === "wait" || action === "sweep") advanceClock(amount);
      const outcome = action === "wait" ? "200" : await outcomeOf(await send(action, amount));
      const value = (await counter(user, "handle")) ?? "no counter";
      played.push([action, amount, outcome === "200" ? value : `${outcome}: ${value}`]);
    }
    return played;
  }
  const OVER_CONSUMED = "422 cap_reservation_over_consumed";
  const SETTLED = "422 cap_reservation_settled";
  const BELOW_CONSUMED = "422 cap_settle_below_consumed";
  test.each<[string, number, Step[]]>([
    [
      "release keeps only the consumed units",
      5,
      [
        ["consume", 1, 5],
        ["consume", 1, 5],
        ["release", 0, 2],
        ["release", 0, 2],
      ],
    ],
    [
      "consume beyond the reserved rest changes nothing",
      3,
      [
        ["consume", 2, 3],
        ["consume", 2, `${OVER_CONSUMED}: 3`],
        ["consume", 1, 3],
        ["release", 0, 3],
      ],
    ],
    [
      "after a settle consume is refused and release gives nothing back",
      4,
      [
        ["settle", 2, 2],
        ["consume", 1, `${SETTLED}: 2`],
        ["release", 0, 2],
      ],
    ],
    [
      "settle after a partial consume books the total once, never less than consumed",
      5,
      [
        ["consume", 3, 5],
        ["settle", 2, `${BELOW_CONSUMED}: 5`],
        ["settle", 5, 5],
      ],
    ],
    [
      "settle after a sweep of a partly consumed reservation books the total once",
      5,
      [
        ["consume", 2, 5],
        ["sweep", AFTER_TTL, 2],
        ["settle", 5, 5],
        ["settle", 5, 5],
      ],
    ],
    [
      "release after a sweep gives nothing back twice",
      5,
      [
        ["consume", 2, 5],
        ["sweep", AFTER_TTL, 2],
        ["release", 0, 2],
        ["release", 0, 2],
      ],
    ],
    [
      "consume after a sweep is remembered by the later settle",
      5,
      [
        ["consume", 2, 5],
        ["sweep", AFTER_TTL, 2],
        ["consume", 1, 3],
        ["settle", 5, 5],
      ],
    ],
    [
      "a consume just before the tombstone expires keeps it for the later settle",
      5,
      [
        ["consume", 2, 5],
        ["sweep", AFTER_TTL, 2],
        ["wait", CAP_SETTLED_TOMBSTONE_TTL_MINUTES - 1, 2],
        ["consume", 1, 3],
        ["sweep", 6, 3],
        ["settle", 5, 5],
      ],
    ],
    [
      "settle below the units consumed before a sweep is refused",
      5,
      [
        ["consume", 2, 5],
        ["sweep", AFTER_TTL, 2],
        ["settle", 1, `${BELOW_CONSUMED}: 2`],
      ],
    ],
    [
      "consume and settle after a sweep of an unconsumed reservation count once",
      5,
      [
        ["sweep", AFTER_TTL, 0],
        ["consume", 2, 2],
        ["settle", 5, 5],
        ["settle", 5, 5],
      ],
    ],
  ])("%s", async (_name, reserved, steps) => {
    const user = userOfNewTenant();
    const step = await openReservation(user, "handle", reserved);
    expect(await counter(user, "handle")).toBe(reserved);
    expect(await play(user, step, steps)).toEqual(steps);
  });

  test("consume after a TTL sweep books on top of the freed capacity", async () => {
    const user = userOfNewTenant();
    const step = await openReservation(user, "ttl", 3);
    await stage.expireReservations(user, "ttl");
    await reserve(user, { capName: "ttl", limit: 10, amount: 1 });
    expect(await counter(user, "ttl")).toBe(1);
    for (const _unit of [1, 2]) expect((await step("consume", 1)).status).toBe(200);
    expect(await counter(user, "ttl")).toBe(3);
  });

  const ROUNDS = ["round-1", "round-2", "round-3", "round-4", "round-5"];
  test("parallel consume and settle on a swept reservation end at the settled amount", async () => {
    const user = userOfNewTenant();
    for (const capName of ROUNDS) {
      const step = await openReservation(user, capName, 5);
      advanceClock(AFTER_TTL);
      expect((await step("sweep")).status).toBe(200);
      const [consumed, settled] = await Promise.all([step("consume", 2), step("settle", 5)]);
      expect(settled.status).toBe(200);
      // Settle winning first leaves a settled tombstone, so the consume is refused.
      expect(["200", SETTLED]).toContain(await outcomeOf(consumed));
      expect(await counter(user, capName)).toBe(5);
    }
  });
  test("parallel consumes on a swept reservation both book their units", async () => {
    const user = userOfNewTenant();
    for (const capName of ROUNDS) {
      const step = await openReservation(user, capName, 5);
      advanceClock(AFTER_TTL);
      expect((await step("sweep")).status).toBe(200);
      const { statuses } = await burst(stack, 2, () => step("consume", 2));
      expect(statuses).toEqual({ 200: 2 });
      expect(await counter(user, capName)).toBe(4);
    }
  });
});

describe("settle tombstone", () => {
  const lifecycle = (user: SessionUser, amount: number, actual: number, steps: LifecycleStep[]) =>
    stack.http.write(
      "tenantcap:write:lifecycle",
      { capName: "tombstone", amount, actual, steps },
      user,
    );

  test.each<[string, number, LifecycleStep[]]>([
    ["a repeated settle books once", 5, ["settle", "settle"]],
    ["two parallel settles book once", 5, ["settle-twice"]],
    ["two parallel settles after a release book once", 2, ["release", "settle-twice"]],
    ["a release after a settle gives nothing back", 4, ["settle", "handle-release", "release"]],
    ["after a release only the first settle books", 2, ["release", "settle", "settle"]],
  ])("%s and leaves one settled row", async (_name, actual, steps) => {
    const user = userOfNewTenant();
    expect((await lifecycle(user, 3, actual, steps)).status).toBe(200);
    expect(await counter(user, "tombstone")).toBe(actual);
    expect(await reservations(user)).toEqual({ open: [], settled: 1 });
  });
  test("settles of released reservations that lose the counter race still book", async () => {
    const user = userOfNewTenant();
    settleBarrier = createBarrier({ expected: 4 });
    const { statuses } = await burst(stack, 4, () =>
      lifecycle(user, 1, 1, ["release", "barrier", "settle", "settle"]),
    );
    expect(statuses).toEqual({ 200: 4 });
    expect(await counter(user, "tombstone")).toBe(4);
    expect(await reservations(user)).toEqual({ open: [], settled: 4 });
  });
  test("the sweep deletes an expired tombstone without giving its amount back", async () => {
    const user = userOfNewTenant();
    const tombstoneIds = async () =>
      (
        await selectMany<{ id: string }>(stack.db, capReservationsTable, {
          tenantId: user.tenantId,
          settledAt: { ne: null },
        })
      ).map((row) => row.id);
    expect((await lifecycle(user, 3, 3, ["settle"])).status).toBe(200);
    const [expired] = await tombstoneIds();
    expect(expired).toBeString();
    await stage.expireReservations(user, "tombstone");
    const { reservationId } = await reserve(user, { capName: "tombstone", amount: 1, actual: 1 });
    expect(await tombstoneIds()).toEqual([reservationId]);
    expect(reservationId).not.toBe(String(expired));
    expect(await counter(user, "tombstone")).toBe(4);
  });
});

describe("systemScope handlers", () => {
  const storage = async (user: SessionUser, amount: number) =>
    outcomeOf(await stack.http.write("systemcap:write:storage", { amount }, user));

  test("the public API reserves and settles", async () => {
    const user = userOfNewTenant();
    const cap = { capName: "system", amount: 3, actual: 2 };
    await stack.http.writeOk("systemcap:write:reserve", cap, user);
    expect(await counter(user, "system")).toBe(2);
    expect((await reservations(user)).open).toEqual([]);
  });
  test("withCapEnforcement enforces, notifies and reserves", async () => {
    const user = userOfNewTenant();
    expect([await storage(user, 100), await storage(user, 1)]).toEqual(["200", "200"]);
    expect(softHits).toEqual([`${user.tenantId}:storage`]);
    expect(await counterRow(user, "storage")).toMatchObject({
      value: 101,
      lastSoftWarnedAt: expect.any(String),
    });
  });
  test("an amount that would cross the hard cap leaves the counter untouched", async () => {
    const user = userOfNewTenant();
    expect(await storage(user, 100)).toBe("200");
    // The storage profile is hard at 105 for limit 100.
    expect(await storage(user, 6)).toBe("429 cap_exceeded");
    expect(await counter(user, "storage")).toBe(100);
    expect(await storage(user, 5)).toBe("200");
    expect(await counter(user, "storage")).toBe(105);
  });
  test("a context for another tenant stamps reservation and counter with that tenant", async () => {
    const [caller, other] = [userOfNewTenant(), userOfNewTenant()];
    const { tenantId } = other;
    const payload = { otherTenantId: tenantId, capName: "stamped" };
    const stamped = async () => ({
      rows: await selectMany(stack.db, capReservationsTable, { capName: "stamped" }),
      counters: await selectMany(stack.db, capCounterTable, { capName: "stamped" }),
    });
    await stack.http.writeOk("systemcap:write:reserve-for-other", payload, caller);
    const onlyOther = { rows: [{ tenantId, amount: 2 }], counters: [{ tenantId, value: 2 }] };
    expect(await stamped()).toMatchObject(onlyOther);
    await stage.expireReservations(other, "stamped");
    await stack.http.writeOk("systemcap:write:reserve-for-other", payload, caller);
    // The sweep of the other tenant gave the expired 2 back before booking the new 2.
    expect(await stamped()).toMatchObject(onlyOther);
  });
  test("release and settle never touch another tenant's reservation row", async () => {
    const [caller, owner, other] = [userOfNewTenant(), userOfNewTenant(), userOfNewTenant()];
    const row = { capName: "foreign", kind: "calendar" as const, amount: 4 };
    const { id } = await stage.insertReservation(owner, row, 30);
    // The owner's row holds the id, so the other tenant's tombstone cannot be created.
    await stack.http.writeErr(
      "systemcap:write:settle-foreign-row",
      { otherTenantId: other.tenantId, reservationId: id, capName: "foreign" },
      caller,
    );
    const owned = { tenantId: owner.tenantId };
    expect(await selectMany(stack.db, capReservationsTable, owned)).toMatchObject([{ id }]);
    expect(await counter(owner, "foreign")).toBeUndefined();
    expect(await counter(other, "foreign")).toBeUndefined();
  });
});

describe("job context", () => {
  async function runJob(job: string, user: SessionUser, payload: object) {
    if (!stack.jobRunner) throw new Error("setupTestStack({ jobs }) did not wire a jobRunner");
    await stack.jobRunner.dispatch(job, { _tenantId: user.tenantId, ...payload });
    await stack.drainJobs();
  }
  test("a job reserves and settles in place", async () => {
    const user = userOfNewTenant();
    await runJob("jobcap:job:reserve-settle", user, { capName: "job", amount: 3, actual: 2 });
    expect(await counter(user, "job")).toBe(2);
    expect((await reservations(user)).open).toEqual([]);
  });
  test("a job context spread for another tenant's user books on that tenant", async () => {
    const [user, other] = [userOfNewTenant(), userOfNewTenant()];
    const payload = { otherTenantId: other.tenantId, capName: "metered" };
    await runJob("systemcap:job:meter-other", user, payload);
    expect(await counter(other, "metered")).toBe(5);
    expect(await counter(user, "metered")).toBeUndefined();
    expect((await reservations(other)).open).toEqual([]);
  });
});
