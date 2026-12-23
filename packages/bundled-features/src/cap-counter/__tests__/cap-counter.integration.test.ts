// Full-stack integration test for cap-counter. Drives the increment
// + get + enforceCap path through the dispatcher + real DB.
//
// **Test-Probe-Pattern:** a tiny one-off feature with a write-handler
// that calls enforceCap → returns the result-state so the test can
// assert. Mirrors the mail-foundation / file-foundation integration
// test pattern.

import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntityExecutor,
  defineFeature,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { rollingCapAggregateId } from "../aggregate-id.ts";
import { CapCounterHandlers, ROLLING_INCREMENTED_EVENT_QN } from "../constants.ts";
import {
  CapExceededError,
  currentCalendarMonthStartIso,
  enforceCap,
  enforceCapAndMaybeNotify,
  enforceRollingCap,
  enforceRollingCapAndMaybeNotify,
  type SoftHitNotifier,
} from "../enforce-cap.ts";
import { capCounterEntity } from "../entity.ts";
import { createCapCounterFeature } from "../feature.ts";
import { fetchCounterRow } from "./read-counter.ts";

// --- Test-Probe-Feature: drives enforceCap from inside a real handler ---

type ProbeCtx = Parameters<WriteHandlerDef["handler"]>[1];

const profileSchema = z.enum(["burstable", "storage", "hardSlot", "egress"]);
const calendarSchema = z.object({
  capName: z.string(),
  periodStartIso: z.string(),
  limit: z.number(),
  profile: profileSchema,
});
const rollingSchema = z.object({
  capName: z.string(),
  windowDays: z.number(),
  limit: z.number(),
  profile: profileSchema,
});

// Direct WriteHandlerDef: the defineWriteHandler factory's type inference clashes with the
// cross-package HandlerContext generic in this file. Same runtime contract.
function probe(
  name: string,
  schema: WriteHandlerDef["schema"],
  run: (ctx: ProbeCtx, payload: unknown) => Promise<object>,
): WriteHandlerDef {
  return {
    name,
    schema,
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    handler: async (event, ctx) => {
      try {
        const result = await run(ctx, event.payload);
        return { isSuccess: true as const, data: { ok: true, ...result } };
      } catch (e) {
        if (e instanceof CapExceededError) {
          return {
            isSuccess: true as const,
            data: { ok: false, code: e.code, currentValue: e.currentValue, limit: e.limit },
          };
        }
        throw e;
      }
    },
  };
}

// Captures real notifier firings behind a real dispatched mark-soft-warned write.
const recordedNotifications: Array<Parameters<SoftHitNotifier>[0]> = [];
const recordingNotifier: SoftHitNotifier = (info) => {
  recordedNotifications.push(info);
};

const ENFORCE_PROBE_QN = "cap-test:write:enforce";
const ENFORCE_ROLLING_PROBE_QN = "cap-test:write:enforce-rolling";
const ENFORCE_NOTIFY_PROBE_QN = "cap-test:write:enforce-and-notify";
const ENFORCE_ROLLING_NOTIFY_PROBE_QN = "cap-test:write:enforce-rolling-and-notify";

const enforceProbeFeature = defineFeature("cap-test", (r) => {
  r.writeHandler(
    probe("enforce", calendarSchema, (ctx, payload) =>
      enforceCap(ctx, payload as Parameters<typeof enforceCap>[1]),
    ),
  );
  r.writeHandler(
    probe("enforce-rolling", rollingSchema, (ctx, payload) =>
      enforceRollingCap(ctx, payload as Parameters<typeof enforceRollingCap>[1]),
    ),
  );
  r.writeHandler(
    probe("enforce-and-notify", calendarSchema, (ctx, payload) =>
      enforceCapAndMaybeNotify(ctx, {
        ...(payload as Omit<Parameters<typeof enforceCapAndMaybeNotify>[1], "notify">),
        notify: recordingNotifier,
      }),
    ),
  );
  r.writeHandler(
    probe("enforce-rolling-and-notify", rollingSchema, (ctx, payload) =>
      enforceRollingCapAndMaybeNotify(ctx, {
        ...(payload as Omit<Parameters<typeof enforceRollingCapAndMaybeNotify>[1], "notify">),
        notify: recordingNotifier,
      }),
    ),
  );
});

// --- Setup ---
const stack = setupTestStackForSuite(() => ({
  features: [createCapCounterFeature(), enforceProbeFeature],
}));
const PERIOD = "2026-05-01T00:00:00Z";
const { table: capCounterTable } = createEntityExecutor(capCounterEntity);

beforeEach(async () => {
  recordedNotifications.length = 0;
  await resetTestTables(stack.db, [capCounterTable, eventsTable]);
});

const sysadmin = TestUsers.systemAdmin;

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

type Admin = ReturnType<typeof adminFor>;

async function increment(user: Admin, capName: string, amount: number, periodStartIso = PERIOD) {
  await stack.http.writeOk(CapCounterHandlers.increment, { capName, amount, periodStartIso }, user);
}

async function incrementRolling(user: Admin, capName: string, ...amounts: number[]) {
  for (const amount of amounts) {
    await stack.http.writeOk(CapCounterHandlers.incrementRolling, { capName, amount }, user);
  }
}

function readCounter(user: Admin, capName: string, periodStartIso = PERIOD) {
  return fetchCounterRow(stack, user, capName, periodStartIso);
}

/** Calendar probes run against limit 1000 / burstable: soft at 1100, hard at 1200. */
function enforce(qn: string, user: Admin, capName: string, periodStartIso = PERIOD) {
  return stack.http.writeOk<Record<string, unknown>>(
    qn,
    { capName, periodStartIso, limit: 1000, profile: "burstable" },
    user,
  );
}

/** Rolling probes default to 7 days, limit 10000 / burstable: soft at 11000, hard at 12000. */
function enforceRolling(
  qn: string,
  user: Admin,
  capName: string,
  overrides: { windowDays?: number; limit?: number; profile?: string } = {},
) {
  return stack.http.writeOk<Record<string, unknown>>(
    qn,
    { capName, windowDays: 7, limit: 10000, profile: "burstable", ...overrides },
    user,
  );
}

describe("scenario 1: increment + read", () => {
  test("first increment creates the counter row with value=amount", async () => {
    await increment(sysadmin, "cap-1-mails", 1);

    const row = await readCounter(sysadmin, "cap-1-mails");
    expect(row).not.toBeNull();
    expect(row!["value"]).toBe(1);
    expect(row!["capName"]).toBe("cap-1-mails");
  });

  test("subsequent increments add to the existing value", async () => {
    await increment(sysadmin, "cap-1-tokens", 100);
    await increment(sysadmin, "cap-1-tokens", 50);
    await increment(sysadmin, "cap-1-tokens", 25);

    expect((await readCounter(sysadmin, "cap-1-tokens"))!["value"]).toBe(175);
  });

  test("get-counter returns null when no increment happened in this period", async () => {
    expect(await readCounter(sysadmin, "cap-1-never-touched")).toBeNull();
  });
});

describe("scenario 2: enforceCap through dispatcher", () => {
  test.each<[string, number, number, Record<string, unknown>]>([
    ["under-soft → ok", 601, 100, { ok: true, state: "ok", value: 100 }],
    ["at soft (1100) → soft-hit, crossed", 602, 1100, { state: "soft-hit", crossed: true }],
    [
      "at hard (1200) → cap_exceeded",
      603,
      1200,
      { ok: false, code: "cap_exceeded", currentValue: 1200, limit: 1000 },
    ],
  ])("%s", async (_name, tenant, amount, expected) => {
    const admin = adminFor(tenant);
    await increment(admin, "cap-2-mails", amount);
    expect(await enforce(ENFORCE_PROBE_QN, admin, "cap-2-mails")).toMatchObject(expected);
  });
});

describe("scenario 3: tenant isolation", () => {
  test("tenant A's counter doesn't bleed into tenant B's read", async () => {
    const adminA = adminFor(701);
    const adminB = adminFor(702);
    await increment(adminA, "iso-test", 500);
    await increment(adminB, "iso-test", 50);

    expect((await readCounter(adminA, "iso-test"))!["value"]).toBe(500);
    expect((await readCounter(adminB, "iso-test"))!["value"]).toBe(50);
  });
});

describe("scenario 4: period transition", () => {
  test("new periodStart creates a separate counter aggregate", async () => {
    const admin = adminFor(801);
    const monthA = "2026-04-01T00:00:00Z";
    const monthB = "2026-05-01T00:00:00Z";
    await increment(admin, "monthly-mails", 800, monthA);
    await increment(admin, "monthly-mails", 200, monthB);

    expect((await readCounter(admin, "monthly-mails", monthA))!["value"]).toBe(800);
    expect((await readCounter(admin, "monthly-mails", monthB))!["value"]).toBe(200);
  });

  test("currentCalendarMonthStartIso returns a usable period-key", () => {
    expect(currentCalendarMonthStartIso()).toMatch(/^\d{4}-\d{2}-01T00:00:00/);
  });
});

// incrementRolling appends an event; enforceRollingCap sums the events inside the window.
describe("scenario 5: rolling-window through dispatcher", () => {
  test("incrementRolling appends an event without creating a projection row", async () => {
    const admin = adminFor(901);
    await incrementRolling(admin, "ai-tokens-7d", 1500);

    const events = await selectMany(stack.db, eventsTable, {
      aggregateId: rollingCapAggregateId(admin.tenantId, "ai-tokens-7d"),
    });
    expect(events.map((e) => e["type"])).toEqual([ROLLING_INCREMENTED_EVENT_QN]);
    expect(events[0]?.["payload"]).toMatchObject({ capName: "ai-tokens-7d", amount: 1500 });
    // Drift pin: the rolling path must not touch the calendar counter.
    expect(await readCounter(admin, "ai-tokens-7d")).toBeNull();
  });

  // The rolling counter has no projection row, so `crossed` is always false.
  test.each<[string, number, number[], Record<string, unknown>]>([
    ["sums several events", 902, [1000, 2500, 500], { ok: true, state: "ok", value: 4000 }],
    [
      "at soft (11000) → soft-hit, crossed=false",
      903,
      [6000, 5000],
      { state: "soft-hit", value: 11000, crossed: false },
    ],
    [
      "at hard (12000) → cap_exceeded",
      904,
      [6000, 6000],
      { ok: false, code: "cap_exceeded", currentValue: 12000 },
    ],
  ])("%s", async (_name, tenant, amounts, expected) => {
    const admin = adminFor(tenant);
    await incrementRolling(admin, "ai-tokens-7d", ...amounts);
    const result = await enforceRolling(ENFORCE_ROLLING_PROBE_QN, admin, "ai-tokens-7d");
    expect(result).toMatchObject(expected);
  });

  test("the stream is isolated per capName: a different cap does not count", async () => {
    const admin = adminFor(905);
    await incrementRolling(admin, "ai-tokens-7d", 9999);
    await incrementRolling(admin, "egress-bytes-24h", 100);

    const result = await enforceRolling(ENFORCE_ROLLING_PROBE_QN, admin, "egress-bytes-24h", {
      windowDays: 1,
      limit: 1000,
      profile: "egress",
    });
    expect(result).toMatchObject({ state: "ok", value: 100 });
  });

  test("the stream is tenant-isolated: tenant A's increments do not leak to tenant B", async () => {
    const adminA = adminFor(906);
    const adminB = adminFor(907);
    await incrementRolling(adminA, "rolling-iso", 5000);
    await incrementRolling(adminB, "rolling-iso", 100);

    const resultB = await enforceRolling(ENFORCE_ROLLING_PROBE_QN, adminB, "rolling-iso");
    expect(resultB).toMatchObject({ state: "ok", value: 100 });
  });
});

// The first soft-hit sets `lastSoftWarnedAt` through `mark-soft-warned`, so the second call in the
// same period returns crossed=false and does not notify.
describe("scenario 6: notification-wiring (calendar)", () => {
  const NOTIFY_PERIOD = "2026-06-01T00:00:00Z";

  test("soft-hit crossing → notifier fires once and the DB flag stops the second", async () => {
    const admin = adminFor(1001);
    await increment(admin, "cap-notify-mails", 1100, NOTIFY_PERIOD);
    const call = () => enforce(ENFORCE_NOTIFY_PROBE_QN, admin, "cap-notify-mails", NOTIFY_PERIOD);

    expect(await call()).toMatchObject({ state: "soft-hit", crossed: true });
    expect(recordedNotifications).toHaveLength(1);
    expect(recordedNotifications[0]).toMatchObject({
      capName: "cap-notify-mails",
      value: 1100,
      limit: 1000,
    });
    expect(await call()).toMatchObject({ state: "soft-hit", crossed: false });
    expect(recordedNotifications).toHaveLength(1); // unchanged
  });

  test("two parallel bookings crossing the soft threshold notify exactly once", async () => {
    const admin = adminFor(1004);
    await increment(admin, "cap-notify-parallel", 1100, NOTIFY_PERIOD);
    const call = () =>
      enforce(ENFORCE_NOTIFY_PROBE_QN, admin, "cap-notify-parallel", NOTIFY_PERIOD);

    await Promise.all([call(), call()]);

    expect(recordedNotifications).toHaveLength(1);
  });

  test.each<[string, number, string, number, Record<string, unknown>]>([
    ["ok range", 1002, "cap-notify-quiet", 100, { state: "ok" }],
    ["hard-hit (throws first)", 1003, "cap-notify-hard", 1200, { ok: false, code: "cap_exceeded" }],
  ])("%s → notifier does not fire", async (_name, tenant, capName, amount, expected) => {
    const admin = adminFor(tenant);
    await increment(admin, capName, amount);
    expect(await enforce(ENFORCE_NOTIFY_PROBE_QN, admin, capName)).toMatchObject(expected);
    expect(recordedNotifications).toHaveLength(0);
  });
});

describe("scenario 7: notification-wiring (rolling, no dedup)", () => {
  test("rolling soft-hit fires the notifier on EVERY call: no lastSoftWarnedAt", async () => {
    const admin = adminFor(1101);
    await incrementRolling(admin, "cap-notify-rolling", 6000, 5000);
    const call = () => enforceRolling(ENFORCE_ROLLING_NOTIFY_PROBE_QN, admin, "cap-notify-rolling");

    expect(await call()).toMatchObject({ ok: true });
    expect(await call()).toMatchObject({ ok: true });
    // Drift pin: deduplicating this needs somewhere to store the flag first.
    expect(recordedNotifications).toHaveLength(2);
  });
});
