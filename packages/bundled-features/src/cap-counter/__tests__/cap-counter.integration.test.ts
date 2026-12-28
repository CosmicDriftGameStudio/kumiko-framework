import { beforeEach, describe, expect, test } from "bun:test";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type HandlerContext,
  type SessionUser,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  burst,
  colleagueOf,
  outcomeOf,
  probeWriteHandler,
  rolesOf,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { CAP_COUNTER_LIST_SCREEN_ID } from "../constants.ts";
// Through the barrel: these are the functions an app calls.
import {
  bookCapUsage,
  CapCounterHandlers,
  CapCounterQueries,
  capCounterAggregateId,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
  enforceCap,
  enforceCapAndMaybeNotify,
  enforceRollingCap,
  enforceRollingCapAndMaybeNotify,
  markCapSoftWarned,
  ROLLING_INCREMENTED_EVENT_QN,
  releaseCapUsage,
  rollingCapAggregateId,
  type SoftHitNotifier,
} from "../index.ts";
import { capStackForSuite, operator, PERIOD } from "./cap-stage.ts";

const profile = z.enum(["burstable", "storage", "hardSlot", "egress"]);
const limits = { capName: z.string(), limit: z.number(), profile };
const calendar = z.object({ ...limits, periodStartIso: z.string() });
const rolling = z.object({ ...limits, windowDays: z.number() });

const notified: Array<Parameters<SoftHitNotifier>[0]> = [];
const notify: SoftHitNotifier = (info) => {
  notified.push(info);
};

const enforceFeature = defineFeature("enforce", (r) => {
  r.writeHandler(probeWriteHandler("calendar", calendar, enforceCap));
  r.writeHandler(probeWriteHandler("rolling", rolling, enforceRollingCap));
  r.writeHandler(
    probeWriteHandler("calendar-notify", calendar, (ctx, cap) =>
      enforceCapAndMaybeNotify(ctx, { ...cap, notify }),
    ),
  );
  r.writeHandler(
    probeWriteHandler("rolling-notify", rolling, (ctx, cap) =>
      enforceRollingCapAndMaybeNotify(ctx, { ...cap, notify }),
    ),
  );
});

const booking = z.object({
  capName: z.string(),
  amount: z.number().optional(),
  outsideTransaction: z.boolean().optional(),
});
/** Returns the booking's own result, so a lost version race surfaces as an HTTP error. */
function bookingHandler(
  name: string,
  run: (
    ctx: HandlerContext,
    cap: z.infer<typeof booking> & { periodStartIso: string },
  ) => ReturnType<WriteHandlerDef["handler"]>,
): WriteHandlerDef {
  return {
    name,
    schema: booking,
    access: { roles: ["TenantAdmin"] },
    handler: (event, ctx) => run(ctx, { ...booking.parse(event.payload), periodStartIso: PERIOD }),
  };
}

const openTransactionsDuringExternalCall: number[] = [];
// Stands in for a minutes-long provider call: the point is what the handler holds while it runs.
const externalCallThenBook = bookingHandler("external-call", async (ctx, cap) => {
  const rows = await asRawClient(stack.db).unsafe<{ count: number }>(
    `SELECT count(*)::int AS count FROM pg_stat_activity
     WHERE datname = current_database() AND state = 'idle in transaction'
       AND pid <> pg_backend_pid()`,
  );
  openTransactionsDuringExternalCall.push(rows[0]?.count ?? 0);
  const outsideTransaction = ctx.db.outsideTransaction !== undefined;
  return bookCapUsage(ctx, { ...cap, outsideTransaction });
});

const foreignUser = userOfNewTenant();
const bookingFeature = defineFeature("booking", (r) => {
  r.writeHandler(bookingHandler("book", bookCapUsage));
  r.writeHandler(bookingHandler("release", releaseCapUsage));
  r.writeHandler(bookingHandler("soft-warn", markCapSoftWarned));
  r.writeHandler(
    bookingHandler("book-then-throw", async (ctx, cap) => {
      await bookCapUsage(ctx, cap);
      throw new Error("boom-after-booking");
    }),
  );
  r.writeHandler(
    bookingHandler("book-for-other-tenant", (ctx, cap) =>
      bookCapUsage({ ...ctx, user: foreignUser }, cap),
    ),
  );
  r.writeHandler(externalCallThenBook);
  r.writeHandler({
    ...externalCallThenBook,
    name: "external-call-per-command",
    transaction: "perCommand",
  });
});

const { stack, counter, counterRow } = capStackForSuite(() => ({
  features: [enforceFeature, bookingFeature],
}));

beforeEach(() => {
  notified.length = 0;
  openTransactionsDuringExternalCall.length = 0;
});

const increment = (user: SessionUser, capName: string, amount: number, periodStartIso = PERIOD) =>
  stack.http.writeOk(CapCounterHandlers.increment, { capName, amount, periodStartIso }, user);
async function incrementRolling(user: SessionUser, capName: string, ...amounts: number[]) {
  for (const amount of amounts) {
    await stack.http.writeOk(CapCounterHandlers.incrementRolling, { capName, amount }, user);
  }
}

/** The state enforceCap returned, or the details of its refusal. */
async function enforce(handler: string, user: SessionUser, cap: object) {
  const response = await stack.http.write(`enforce:write:${handler}`, cap, user);
  const body: { data?: object; error?: { code: string; details: object } } = await response.json();
  return { status: response.status, code: body.error?.code, ...body.error?.details, ...body.data };
}
// Burstable: soft at 1100, hard at 1200.
const CALENDAR = {
  capName: "mails",
  periodStartIso: PERIOD,
  limit: 1000,
  profile: "burstable",
};
// Burstable: soft at 11000, hard at 12000.
const ROLLING = { capName: "ai-tokens", windowDays: 7, limit: 10_000, profile: "burstable" };

describe("calendar counter", () => {
  test("the first increment creates the row with value = amount", async () => {
    const user = operator();
    await increment(user, "mails", 1);
    expect(await counterRow(user, "mails")).toMatchObject({ capName: "mails", value: 1 });
  });
  test("later increments add up", async () => {
    const user = operator();
    for (const amount of [100, 50, 25]) await increment(user, "tokens", amount);
    expect(await counter(user, "tokens")).toBe(175);
  });
  test("get-counter returns null without an increment in this period", async () => {
    expect(await counterRow(operator(), "never-touched")).toBeNull();
  });
  test("two tenants count apart", async () => {
    const [first, second] = [operator(), operator()];
    await increment(first, "mails", 500);
    await increment(second, "mails", 50);
    expect([await counter(first, "mails"), await counter(second, "mails")]).toStrictEqual([
      500, 50,
    ]);
  });
  test("a new periodStart is a separate counter", async () => {
    const user = operator();
    const [april, may] = ["2026-04-01T00:00:00Z", "2026-05-01T00:00:00Z"];
    await increment(user, "mails", 800, april);
    await increment(user, "mails", 200, may);
    expect([await counter(user, "mails", april), await counter(user, "mails", may)]).toStrictEqual([
      800, 200,
    ]);
  });
  test("currentCalendarMonthStartIso returns a usable period key", () => {
    expect(currentCalendarMonthStartIso()).toMatch(/^\d{4}-\d{2}-01T00:00:00/);
  });
});

const REFUSED = { status: 429, code: "cap_exceeded" };

describe("enforceCap", () => {
  test.each<[string, number, object]>([
    ["under soft", 100, { status: 200, state: "ok", value: 100 }],
    ["at soft (1100)", 1100, { status: 200, state: "soft-hit", crossed: true }],
    ["at hard (1200)", 1200, { ...REFUSED, currentValue: 1200, limit: 1000 }],
  ])("%s", async (_name, amount, expected) => {
    const user = operator();
    await increment(user, "mails", amount);
    expect(await enforce("calendar", user, CALENDAR)).toMatchObject(expected);
  });

  // The first soft hit sets lastSoftWarnedAt, so the second call in the period stays silent.
  test("a soft hit notifies once, the database flag stops the second", async () => {
    const user = operator();
    await increment(user, "mails", 1100);
    const call = () => enforce("calendar-notify", user, CALENDAR);
    expect(await call()).toMatchObject({ state: "soft-hit", crossed: true });
    expect(notified).toMatchObject([{ capName: "mails", value: 1100, limit: 1000 }]);
    expect(await call()).toMatchObject({ state: "soft-hit", crossed: false });
    expect(notified).toHaveLength(1);
  });
  test("two parallel calls over the soft threshold notify once", async () => {
    const user = operator();
    await increment(user, "mails", 1100);
    const { statuses } = await burst(stack, 2, () =>
      stack.http.write("enforce:write:calendar-notify", CALENDAR, user),
    );
    expect(statuses).toEqual({ 200: 2 });
    expect(notified).toHaveLength(1);
  });
  test.each<[string, number, object]>([
    ["in the ok range", 100, { status: 200, state: "ok" }],
    ["at the hard cap, which throws first", 1200, REFUSED],
  ])("no notification %s", async (_name, amount, expected) => {
    const user = operator();
    await increment(user, "mails", amount);
    expect(await enforce("calendar-notify", user, CALENDAR)).toMatchObject(expected);
    expect(notified).toEqual([]);
  });
});

// incrementRolling appends an event; enforceRollingCap sums the events inside the window.
describe("rolling window", () => {
  test("incrementRolling appends an event and leaves the calendar counter alone", async () => {
    const user = operator();
    await incrementRolling(user, "ai-tokens", 1500);
    const aggregateId = rollingCapAggregateId(user.tenantId, "ai-tokens");
    expect(await selectMany(stack.db, eventsTable, { aggregateId })).toMatchObject([
      { type: ROLLING_INCREMENTED_EVENT_QN, payload: { capName: "ai-tokens", amount: 1500 } },
    ]);
    expect(await counterRow(user, "ai-tokens")).toBeNull();
  });

  // Without a projection row there is no flag, so `crossed` is always false.
  test.each<[string, number[], object]>([
    ["sums several events", [1000, 2500, 500], { status: 200, state: "ok", value: 4000 }],
    ["at soft (11000)", [6000, 5000], { state: "soft-hit", value: 11_000, crossed: false }],
    ["at hard (12000)", [6000, 6000], { ...REFUSED, currentValue: 12_000 }],
  ])("%s", async (_name, amounts, expected) => {
    const user = operator();
    await incrementRolling(user, "ai-tokens", ...amounts);
    expect(await enforce("rolling", user, ROLLING)).toMatchObject(expected);
  });
  test("another cap of the tenant does not count", async () => {
    const user = operator();
    await incrementRolling(user, "ai-tokens", 9999);
    await incrementRolling(user, "egress-bytes", 100);
    const egress = { capName: "egress-bytes", windowDays: 1, limit: 1000, profile: "egress" };
    expect(await enforce("rolling", user, egress)).toMatchObject({ state: "ok", value: 100 });
  });
  test("another tenant's increments do not count", async () => {
    const [first, second] = [operator(), operator()];
    await incrementRolling(first, "ai-tokens", 5000);
    await incrementRolling(second, "ai-tokens", 100);
    expect(await enforce("rolling", second, ROLLING)).toMatchObject({ state: "ok", value: 100 });
  });
  // Drift pin: deduplicating this needs somewhere to store the flag first.
  test("a soft hit notifies on every call", async () => {
    const user = operator();
    await incrementRolling(user, "ai-tokens", 6000, 5000);
    for (const _call of [1, 2]) {
      expect(await enforce("rolling-notify", user, ROLLING)).toMatchObject({ status: 200 });
    }
    expect(notified).toHaveLength(2);
  });
});

describe("cap list access", () => {
  const systemAdmin = () => userOfNewTenant(["SystemAdmin"]);

  test("screen and list query are SystemAdmin-only", () => {
    const query = stack.registry.getQueryHandler(CapCounterQueries.list);
    expect(rolesOf(query?.access)).toEqual(["SystemAdmin"]);
    expect(createCapCounterFeature().screens[CAP_COUNTER_LIST_SCREEN_ID]).toMatchObject({
      access: { roles: ["SystemAdmin"] },
    });
  });
  test("a SystemAdmin can list counters", async () => {
    const list = await stack.http.queryOk<object>(CapCounterQueries.list, {}, systemAdmin());
    expect(list).toMatchObject({ rows: expect.any(Array) });
  });
  test("a SystemAdmin of a third tenant sees the rows of both tenants", async () => {
    const [first, second] = [systemAdmin(), systemAdmin()];
    await increment(first, "cross-tenant", 11);
    await increment(second, "cross-tenant", 22);
    const { rows } = await stack.http.queryOk<{ rows: { tenantId: string; value: number }[] }>(
      CapCounterQueries.list,
      { filter: { field: "capName", op: "eq", value: "cross-tenant" } },
      systemAdmin(),
    );
    expect(new Map(rows.map((row) => [row.tenantId, row.value]))).toEqual(
      new Map([
        [String(first.tenantId), 11],
        [String(second.tenantId), 22],
      ]),
    );
  });
  test.each<[string, number[]]>([
    ["without counters", []],
    ["with a counter of its own", [11]],
  ])("a TenantAdmin %s gets 403", async (_name, amounts) => {
    const seeder = systemAdmin();
    for (const amount of amounts) await increment(seeder, "own", amount);
    const response = await stack.http.query(CapCounterQueries.list, {}, colleagueOf(seeder));
    expect(response.status).toBe(403);
  });
});

// Plain TenantAdmins: booking must not dispatch the SystemAdmin-only increment handler.
describe("booking from inside a handler", () => {
  const PARALLEL = 6;
  const book = (user: SessionUser, handler: string, cap: object = {}) =>
    stack.http.write(`booking:write:${handler}`, { capName: "usage", ...cap }, user);

  test.each([
    ["gives a booked amount back", 5, 2, 3],
    ["never drops the counter below 0", 2, 9, 0],
  ])("releaseCapUsage %s", async (_name, booked, released, left) => {
    const user = userOfNewTenant();
    expect((await book(user, "book", { amount: booked })).status).toBe(200);
    expect((await book(user, "release", { amount: released })).status).toBe(200);
    expect(await counter(user, "usage")).toBe(left);
  });

  test("releaseCapUsage without a counter opens none", async () => {
    const user = userOfNewTenant();
    expect((await book(user, "release", { amount: 4 })).status).toBe(200);
    expect(await counter(user, "usage")).toBeUndefined();
  });

  test("usage cannot be booked for another tenant's user", async () => {
    const user = userOfNewTenant();
    expect(await outcomeOf(await book(user, "book-for-other-tenant"))).toBe("403 access_denied");
    expect(await counter(user, "usage")).toBeUndefined();
    expect(await counter(foreignUser, "usage")).toBeUndefined();
  });

  // Outside the transaction a request holds two connections, so PARALLEL stays below the pool max.
  test.each([
    ["inside", false],
    ["outside", true],
  ])("parallel bookings %s the transaction all count", async (_name, outsideTransaction) => {
    const user = userOfNewTenant();
    // The first round races on the create, the second on the update.
    for (const total of [PARALLEL, PARALLEL * 2]) {
      const { statuses } = await burst(stack, PARALLEL, () =>
        book(user, "book", { outsideTransaction }),
      );
      expect(statuses).toEqual({ 200: PARALLEL });
      expect(await counter(user, "usage")).toBe(total);
    }
  });
  test("a booking outside the transaction survives the handler's rollback", async () => {
    const user = userOfNewTenant();
    const response = await book(user, "book-then-throw", { outsideTransaction: true });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await counter(user, "usage")).toBe(1);
  });

  test("parallel soft-warn marks all succeed and write one event", async () => {
    const seeder = operator();
    const user = colleagueOf(seeder);
    await increment(seeder, "usage", 1);
    expect((await counterRow(user, "usage"))?.lastSoftWarnedAt).toBeNull();
    const { statuses } = await burst(stack, PARALLEL, () => book(user, "soft-warn"));
    expect(statuses).toEqual({ 200: PARALLEL });
    expect((await counterRow(user, "usage"))?.lastSoftWarnedAt).toEqual(expect.any(String));
    // Losers of the version race see the flag on retry: one create plus the winning mark.
    const aggregateId = capCounterAggregateId(user.tenantId, "usage", PERIOD);
    expect(await selectMany(stack.db, eventsTable, { aggregateId })).toHaveLength(2);
  });

  test("perCommand holds no transaction during an external call and still books", async () => {
    const user = userOfNewTenant();
    expect((await book(user, "external-call-per-command")).status).toBe(200);
    expect(openTransactionsDuringExternalCall).toEqual([0]);
    expect(await counter(user, "usage")).toBe(1);
  });
  test("control: a regular handler holds its transaction during the same call", async () => {
    expect((await book(userOfNewTenant(), "external-call")).status).toBe(200);
    expect(openTransactionsDuringExternalCall[0]).toBeGreaterThanOrEqual(1);
  });
});
