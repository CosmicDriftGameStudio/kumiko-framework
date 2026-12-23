// calendarCapReservationHandle over real HTTP: a handler reserves, later requests consume per unit.

import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntityExecutor,
  defineFeature,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  burst,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  calendarCapReservationHandle,
  reserveCalendarCapUsage,
} from "../calendar-cap-usage-reservation.ts";
import { releaseExpiredCapReservations, settleCalendarCapReservation } from "../cap-reservation.ts";
import { CAP_RESERVATION_TTL_MINUTES, CAP_SETTLED_TOMBSTONE_TTL_MINUTES } from "../constants.ts";
import { capCounterEntity } from "../entity.ts";
import { createCapCounterFeature } from "../feature.ts";
import { capReservationsTable } from "../tables.ts";
import { fetchCounterValue } from "./read-counter.ts";

const PERIOD = "2026-09-01T00:00:00Z";

const { table: capCounterTable } = createEntityExecutor(capCounterEntity);

const target = { capName: z.string(), reservationId: z.string() };
const reservePayload = z.object({
  capName: z.string(),
  limit: z.number(),
  amount: z.number().int().min(1),
});
const consumePayload = z.object({ ...target, units: z.number().int().min(1) });
const releasePayload = z.object(target);
const settlePayload = z.object({ ...target, actual: z.number().int().min(0) });
const sweepPayload = z.object({ capName: z.string() });

type HandlerCtx = Parameters<WriteHandlerDef["handler"]>[1];

function handler<S extends z.ZodType>(
  name: string,
  schema: S,
  run: (ctx: HandlerCtx, payload: z.infer<S>) => Promise<object>,
): WriteHandlerDef {
  return {
    name,
    schema,
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const data = await run(ctx, schema.parse(event.payload));
      return { isSuccess: true as const, data };
    },
  };
}

function handleFor(ctx: HandlerCtx, payload: z.infer<typeof releasePayload>) {
  return calendarCapReservationHandle(ctx, payload.reservationId, {
    capName: payload.capName,
    periodStartIso: PERIOD,
  });
}

const capHandleFeature = defineFeature("caphandle", (r) => {
  r.writeHandler(
    handler("reserve", reservePayload, async (ctx, payload) => {
      const reservation = await reserveCalendarCapUsage(ctx, {
        capName: payload.capName,
        periodStartIso: PERIOD,
        limit: payload.limit,
        profile: "hardSlot",
        amount: payload.amount,
      });
      return { reservationId: reservation.reservationId };
    }),
  );
  r.writeHandler(
    handler("consume", consumePayload, async (ctx, payload) => {
      await handleFor(ctx, payload).consume(payload.units);
      return {};
    }),
  );
  r.writeHandler(
    handler("release", releasePayload, async (ctx, payload) => {
      await handleFor(ctx, payload).release();
      return {};
    }),
  );
  r.writeHandler(
    handler("settle", settlePayload, async (ctx, payload) => {
      await settleCalendarCapReservation(ctx, payload.reservationId, {
        capName: payload.capName,
        periodStartIso: PERIOD,
        actualAmount: payload.actual,
      });
      return {};
    }),
  );
  r.writeHandler(
    handler("sweep", sweepPayload, async (ctx, payload) => {
      await releaseExpiredCapReservations(ctx, payload.capName);
      return {};
    }),
  );
});

const RESERVE_QN = "caphandle:write:reserve";
const CONSUME_QN = "caphandle:write:consume";
const RELEASE_QN = "caphandle:write:release";
const SETTLE_QN = "caphandle:write:settle";
const SWEEP_QN = "caphandle:write:sweep";

const stack = setupTestStackForSuite(() => ({
  features: [createCapCounterFeature(), capHandleFeature],
}));

afterEach(() => {
  setSystemTime();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [capCounterTable, eventsTable, capReservationsTable]);
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin"],
  });
}

async function reserve(tenantNumber: number, capName: string, amount: number) {
  const user = adminFor(tenantNumber);
  const { reservationId } = await stack.http.writeOk<{ reservationId: string }>(
    RESERVE_QN,
    { capName, limit: 10, amount },
    user,
  );
  const id = { capName, reservationId };
  return {
    user,
    reservationId,
    counter: () => fetchCounterValue(stack, user, capName, PERIOD),
    consume: (units: number) => stack.http.writeOk(CONSUME_QN, { ...id, units }, user),
    consumeErr: (units: number) => stack.http.writeErr(CONSUME_QN, { ...id, units }, user),
    release: () => stack.http.writeOk(RELEASE_QN, id, user),
    settle: (actual: number) => stack.http.writeOk(SETTLE_QN, { ...id, actual }, user),
    settleErr: (actual: number) => stack.http.writeErr(SETTLE_QN, { ...id, actual }, user),
    sweep: () => stack.http.writeOk(SWEEP_QN, { capName }, user),
    async sweepAfterTtl() {
      setSystemTime(
        Temporal.Now.instant().add({ minutes: CAP_RESERVATION_TTL_MINUTES + 1 }).epochMilliseconds,
      );
      await stack.http.writeOk(SWEEP_QN, { capName }, user);
    },
  };
}

describe("calendarCapReservationHandle", () => {
  test("two parallel reservations just below the hard cap yield exactly one cap_exceeded", async () => {
    const user = adminFor(3201);

    const outcomes = await Promise.all(
      Array.from({ length: 2 }, async () => {
        const response = await stack.http.write(
          RESERVE_QN,
          { capName: "race-cap", limit: 10, amount: 9 },
          user,
        );
        const body = (await response.json()) as { error?: { code: string } };
        return { status: response.status, code: body.error?.code };
      }),
    );

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([200, 429]);
    expect(outcomes.filter((outcome) => outcome.code === "cap_exceeded")).toHaveLength(1);
    expect(await fetchCounterValue(stack, user, "race-cap", PERIOD)).toBe(9);
  });

  test("partial consume then release raises the counter only by the consumed units", async () => {
    const cap = await reserve(3202, "partial-cap", 5);
    expect(await cap.counter()).toBe(5);

    await cap.consume(1);
    await cap.consume(1);
    expect(await cap.counter()).toBe(5);

    await cap.release();
    expect(await cap.counter()).toBe(2);

    await cap.release();
    expect(await cap.counter()).toBe(2);
  });

  test("consume beyond the reserved rest is rejected and changes nothing", async () => {
    const cap = await reserve(3203, "over-cap", 3);
    await cap.consume(2);

    const rejected = await cap.consumeErr(2);

    expect(rejected.httpStatus).toBe(422);
    expect(await cap.counter()).toBe(3);
    await cap.consume(1);
    await cap.release();
    expect(await cap.counter()).toBe(3);
  });

  test("consume after the TTL sweep books the units on top of the freed capacity", async () => {
    const cap = await reserve(3204, "ttl-cap", 3);
    await updateMany(
      stack.db,
      capReservationsTable,
      { expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }) },
      { tenantId: testTenantId(3204), capName: "ttl-cap" },
    );
    await reserve(3204, "ttl-cap", 1);
    expect(await cap.counter()).toBe(1);

    await cap.consume(1);
    await cap.consume(1);

    expect(await cap.counter()).toBe(3);
  });

  test("consume after a settle is rejected, release gives nothing back", async () => {
    const cap = await reserve(3205, "settled-cap", 4);
    await cap.settle(2);
    expect(await cap.counter()).toBe(2);

    const rejected = await cap.consumeErr(1);
    await cap.release();

    expect(rejected.httpStatus).toBe(422);
    expect(await cap.counter()).toBe(2);
  });

  test("settle after a partial consume books the total once and rejects less than consumed", async () => {
    const cap = await reserve(3206, "total-cap", 5);
    await cap.consume(3);

    const tooLow = await cap.settleErr(2);
    expect(tooLow.httpStatus).toBe(422);
    expect(await cap.counter()).toBe(5);

    await cap.settle(5);
    expect(await cap.counter()).toBe(5);
  });

  test("settle after a sweep of a partly consumed reservation books the total exactly once", async () => {
    const cap = await reserve(3207, "sweep-settle-cap", 5);
    await cap.consume(2);

    await cap.sweepAfterTtl();
    expect(await cap.counter()).toBe(2);

    await cap.settle(5);
    expect(await cap.counter()).toBe(5);

    await cap.settle(5);
    expect(await cap.counter()).toBe(5);
  });

  test("release after a sweep of a partly consumed reservation gives nothing back twice", async () => {
    const cap = await reserve(3208, "sweep-release-cap", 5);
    await cap.consume(2);

    await cap.sweepAfterTtl();
    await cap.release();
    expect(await cap.counter()).toBe(2);

    await cap.release();
    expect(await cap.counter()).toBe(2);
  });

  test("consume after a sweep is remembered so the later settle does not count it twice", async () => {
    const cap = await reserve(3209, "sweep-consume-cap", 5);
    await cap.consume(2);
    await cap.sweepAfterTtl();

    await cap.consume(1);
    expect(await cap.counter()).toBe(3);

    await cap.settle(5);
    expect(await cap.counter()).toBe(5);
  });

  test("a consume just before the tombstone expires keeps it, so the later settle books the total once", async () => {
    const cap = await reserve(3216, "tombstone-ttl-cap", 5);
    await cap.consume(2);
    const sweptAt = Temporal.Now.instant().add({ minutes: CAP_RESERVATION_TTL_MINUTES + 1 });
    setSystemTime(sweptAt.epochMilliseconds);
    await cap.sweep();

    const justBeforeExpiry = sweptAt.add({ minutes: CAP_SETTLED_TOMBSTONE_TTL_MINUTES - 1 });
    setSystemTime(justBeforeExpiry.epochMilliseconds);
    await cap.consume(1);

    setSystemTime(
      sweptAt.add({ minutes: CAP_SETTLED_TOMBSTONE_TTL_MINUTES + 5 }).epochMilliseconds,
    );
    await cap.sweep();
    await cap.settle(5);

    expect(await cap.counter()).toBe(5);
  });

  test("settle below the units consumed before a sweep is rejected and changes nothing", async () => {
    const cap = await reserve(3210, "sweep-low-cap", 5);
    await cap.consume(2);
    await cap.sweepAfterTtl();

    const rejected = await cap.settleErr(1);

    expect(rejected.httpStatus).toBe(422);
    expect(rejected.details).toMatchObject({ reason: "cap_settle_below_consumed" });
    expect(await cap.counter()).toBe(2);
  });

  test("consume and settle after a sweep of an unconsumed reservation count the total exactly once", async () => {
    const cap = await reserve(3211, "sweep-unused-cap", 5);

    await cap.sweepAfterTtl();
    expect(await cap.counter()).toBe(0);

    await cap.consume(2);
    expect(await cap.counter()).toBe(2);

    await cap.settle(5);
    expect(await cap.counter()).toBe(5);

    await cap.settle(5);
    expect(await cap.counter()).toBe(5);
  });

  test("parallel consume and settle on a swept, deleted reservation end at the settled amount", async () => {
    const ROUNDS = 5;
    for (let round = 0; round < ROUNDS; round++) {
      const capName = `sweep-race-cap-${round}`;
      const cap = await reserve(3212, capName, 5);
      await cap.sweepAfterTtl();
      const id = { capName, reservationId: cap.reservationId };

      const { responses } = await burst(stack, 2, (index) =>
        index === 0
          ? stack.http.write(CONSUME_QN, { ...id, units: 2 }, cap.user)
          : stack.http.write(SETTLE_QN, { ...id, actual: 5 }, cap.user),
      );
      const [consumeResponse, settleResponse] = responses;

      expect(settleResponse?.status).toBe(200);
      // Settle winning first leaves a settled tombstone, so the consume is refused.
      if (consumeResponse?.status !== 200) {
        expect(consumeResponse?.status).toBe(422);
        const body = (await consumeResponse?.json()) as {
          error?: { details?: { reason?: string } };
        };
        expect(body.error?.details?.reason).toBe("cap_reservation_settled");
      }
      expect(await cap.counter()).toBe(5);
    }
  });

  test("parallel consumes on a swept, deleted reservation both book their units", async () => {
    const ROUNDS = 5;
    for (let round = 0; round < ROUNDS; round++) {
      const capName = `sweep-consume-race-cap-${round}`;
      const cap = await reserve(3213, capName, 5);
      await cap.sweepAfterTtl();
      const payload = { capName, reservationId: cap.reservationId, units: 2 };

      const { responses } = await burst(stack, 2, () =>
        stack.http.write(CONSUME_QN, payload, cap.user),
      );

      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      expect(await cap.counter()).toBe(4);
    }
  });
});
