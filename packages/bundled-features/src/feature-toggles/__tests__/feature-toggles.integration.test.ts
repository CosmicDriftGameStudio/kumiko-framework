import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  entityEventName,
  integer,
  table as pgTable,
  selectMany,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createDefaultCacheSyncBus } from "@cosmicdrift/kumiko-framework/redis";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  rolesOf,
  seedRow,
  setupTestStackForSuite,
  storedEvents,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { createFeatureTogglesFeature } from "../feature.ts";
import { globalFeatureStateTable } from "../global-feature-state-table.ts";
import {
  createFeatureToggleRuntime,
  GlobalFeatureToggleRuntime,
  type ToggleSyncSignal,
} from "../toggle-runtime.ts";
import { createRedisToggleSyncSignal } from "../toggle-sync-signal.ts";
import {
  FEATURE_TOGGLE_SET_EVENT_NAME,
  FeatureToggleHandlers,
  FeatureToggleQueries,
  TOGGLE_ADMIN_SCREEN_ID,
} from "../web/constants.ts";

const PROJECTION_ONLY = {
  projectionOnly: "fixture plants a projection row without its event",
} as const;

const nameField = createTextField({
  required: true,
  maxLength: 100,
  personal: false,
  reason: "technical_reference",
});

const widgetEntity = createEntity({
  name: "widget",
  table: "read_widgets",
  fields: { name: nameField, active: createBooleanField({ default: true }) },
});
const widgetTable = buildEntityTable(widgetEntity);
const widgetCrud = createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });

const widgetFeature = defineFeature("widget", (r) => {
  r.systemScope();
  r.toggleable({ default: true });
  r.entity(widgetEntity);
  // Writes through the executor: a direct DB write would skip the postSave hooks under test.
  r.writeHandler({
    name: "widget:create",
    schema: z.object({ name: z.string().min(1).max(100), active: z.boolean().optional() }),
    handler: async (event, ctx) => {
      if (!ctx.systemDb) {
        throw new InternalError({
          message: "widget:create requires ctx.systemDb — is r.systemScope() still set?",
        });
      }
      const db = ctx.systemDb.acknowledgeCrossTenant("widget catalog is system-wide in this test");
      return widgetCrud.create(event.payload, event.user, db);
    },
    access: { roles: ["SystemAdmin"] },
  });
});

const widgetAuditEntity = createEntity({
  name: "widget-audit",
  table: "widget_audits",
  fields: { widgetName: nameField },
});
const widgetAuditTable = buildEntityTable(widgetAuditEntity);

const widgetAuditFeature = defineFeature("widget-audit", (r) => {
  r.systemScope();
  r.toggleable({ default: true });
  r.entity(widgetAuditEntity);
  r.hook({
    type: "postSave",
    target: { allOf: "widget" },
    handler: async (result, ctx) => {
      if (result.kind !== "save" || !result.isNew || !ctx.systemDb) return;
      const db = ctx.systemDb.acknowledgeCrossTenant(
        "widget audit sink is system-wide in this test",
      );
      const row = {
        id: generateId(),
        widgetName: result.changes["name"],
        version: 1,
        tenantId: SYSTEM_TENANT_ID,
        createdAt: Temporal.Now.instant(),
        modifiedAt: Temporal.Now.instant(),
      };
      await seedRow(db, widgetAuditTable, row, PROJECTION_ONLY);
    },
  });
});

const widgetTrackerTable = pgTable("widget_tracker", {
  tenantId: uuid("tenant_id").primaryKey(),
  count: integer("count").notNull().default(0),
});

const widgetTrackerFeature = defineFeature("widget-tracker", (r) => {
  r.systemScope();
  r.toggleable({ default: true });
  r.requires({ features: ["widget"] });
  r.multiStreamProjection({
    name: "tracker",
    table: widgetTrackerTable,
    apply: {
      [entityEventName("widget", "created")]: async (event, tx) => {
        await asRawClient(tx).unsafe(
          `INSERT INTO "widget_tracker" (tenant_id, count) VALUES ($1::uuid, 1) ON CONFLICT (tenant_id) DO UPDATE SET count = widget_tracker.count + 1`,
          [event.tenantId],
        );
      },
    },
  });
});

// The runtime needs the registry the stack builds, so the stack reads it late. Each test gets a
// fresh one; a test about several instances puts its own instance behind the HTTP handlers.
let runtime: GlobalFeatureToggleRuntime | undefined;
const served = (): GlobalFeatureToggleRuntime => {
  if (!runtime) throw new Error("the toggle runtime is read before the stack has started");
  return runtime;
};

const stack = setupTestStackForSuite(() => ({
  features: [
    widgetFeature,
    widgetAuditFeature,
    widgetTrackerFeature,
    createFeatureTogglesFeature({ getRuntime: served }),
  ],
  effectiveFeatures: () => runtime?.effectiveFeatures() ?? new Set(),
  systemHooks: [],
}));

async function instance(signal?: ToggleSyncSignal): Promise<GlobalFeatureToggleRuntime> {
  const started = new GlobalFeatureToggleRuntime(stack.db, stack.registry, signal);
  await started.initialize();
  return started;
}

emptyStackBeforeEachTest(stack);
beforeEach(async () => {
  runtime = await instance();
});

const admin = createTestUser({
  id: "11111111-1111-1111-1111-111111111111",
  tenantId: SYSTEM_TENANT_ID,
  roles: ["SystemAdmin"],
});

const isOn = (feature: string, at = served()): boolean => at.effectiveFeatures().has(feature);
const set = (featureName: string, enabled: boolean) =>
  stack.http.writeOk<{ enabled: boolean; previousEnabled: boolean | null }>(
    FeatureToggleHandlers.set,
    { featureName, enabled },
    admin,
  );
const createWidget = async (name: string): Promise<string> =>
  outcomeOf(await stack.http.write("widget:write:widget:create", { name }, admin));
const drain = () => stack.eventDispatcher?.runOnce();

async function rowCounts(): Promise<{ widgets: number; audits: number }> {
  const widgets = await selectMany(stack.db, widgetTable);
  const audits = await selectMany(stack.db, widgetAuditTable);
  return { widgets: widgets.length, audits: audits.length };
}

async function trackerCount(): Promise<number> {
  const [row] = await selectMany<{ readonly count: number }>(stack.db, widgetTrackerTable);
  return row?.count ?? 0;
}

async function trackerCursor(): Promise<number> {
  const rows = (await asRawClient(stack.db).unsafe(
    `SELECT last_processed_event_id FROM kumiko_event_consumers WHERE name LIKE '%tracker%' LIMIT 1`,
  )) as unknown as readonly { last_processed_event_id: number | string }[];
  return Number(rows[0]?.last_processed_event_id ?? 0);
}

describe("the toggle snapshot in memory", () => {
  test("apply() takes effect at once and cascades to a feature that requires the flipped one", () => {
    const warm = served().effectiveFeatures();
    expect(served().effectiveFeatures()).toBe(warm);
    expect([isOn("widget"), isOn("widget-tracker")]).toEqual([true, true]);

    served().apply("widget", false);
    expect([isOn("widget"), isOn("widget-tracker")]).toEqual([false, false]);

    served().apply("widget", true);
    expect([isOn("widget"), isOn("widget-tracker")]).toEqual([true, true]);
  });

  test("refresh() re-reads the stored overrides", async () => {
    served().apply("widget", true);
    expect(isOn("widget")).toBe(true);
    const row = { featureName: "widget", enabled: false, version: 1, updatedBy: "test" };
    await seedRow(stack.db, globalFeatureStateTable, row, PROJECTION_ONLY);
    await served().refresh();
    expect(isOn("widget")).toBe(false);
  });

  test("a flip signalled while the snapshot loads is not overwritten by the older rows", async () => {
    await set("widget", true);
    let deliver: ((featureName: string, enabled: boolean) => void) | undefined;
    const starting = new GlobalFeatureToggleRuntime(stack.db, stack.registry, {
      publish() {},
      onMessage(listener) {
        deliver = listener;
      },
    });
    const loading = starting.initialize();
    deliver?.("widget", false);
    await loading;
    expect(starting.readOverride("widget")).toBe(false);
  });
});

describe("a disabled feature", () => {
  test("refuses its writes and works again once it is back on", async () => {
    expect(await createWidget("alpha")).toBe("200");
    expect(await rowCounts()).toEqual({ widgets: 1, audits: 1 });

    served().apply("widget", false);
    const refusal = await stack.http.writeErr("widget:write:widget:create", { name: "b" }, admin);
    expect(refusal.code).toBe("feature_disabled");
    expect(refusal.details).toMatchObject({ reason: "feature_disabled", feature: "widget" });
    expect(await rowCounts()).toEqual({ widgets: 1, audits: 1 });

    served().apply("widget", true);
    expect(await createWidget("gamma")).toBe("200");
    expect(await rowCounts()).toEqual({ widgets: 2, audits: 2 });
  });

  test("no longer hooks into another feature, which keeps working", async () => {
    await createWidget("delta");
    expect(await rowCounts()).toEqual({ widgets: 1, audits: 1 });

    served().apply("widget-audit", false);
    expect(await createWidget("epsilon")).toBe("200");
    expect(await rowCounts()).toEqual({ widgets: 2, audits: 1 });

    served().apply("widget-audit", true);
    await createWidget("zeta");
    expect(await rowCounts()).toEqual({ widgets: 3, audits: 2 });
  });

  test("pauses its consumer, which catches up from the same cursor once it is back on", async () => {
    await createWidget("delta");
    await drain();
    expect(await trackerCount()).toBe(1);
    const cursor = await trackerCursor();

    served().apply("widget-tracker", false);
    await createWidget("epsilon");
    await createWidget("zeta");
    await drain();
    expect(await trackerCount()).toBe(1);
    expect(await trackerCursor()).toBe(cursor);

    served().apply("widget-tracker", true);
    await drain();
    expect(await trackerCount()).toBe(3);
  });

  test("set over HTTP, pauses the consumer of a feature that requires it", async () => {
    await createWidget("alpha");
    await drain();
    const cursor = await trackerCursor();
    expect(await trackerCount()).toBe(1);
    expect(cursor).toBeGreaterThan(0);

    // Rewound by one, the same event is pending again although widget can write no new one.
    await asRawClient(stack.db).unsafe(
      `UPDATE kumiko_event_consumers SET last_processed_event_id = $1 WHERE name LIKE '%tracker%'`,
      [cursor - 1],
    );
    await set("widget", false);
    expect(await createWidget("beta")).toBe("403 feature_disabled");
    await drain();
    expect(await trackerCursor()).toBe(cursor - 1);

    await set("widget", true);
    await drain();
    // The rewound event plus the two toggle-set events.
    expect(await trackerCursor()).toBe(cursor + 2);
    expect(await trackerCount()).toBe(2);
  });
});

describe("the set handler and the queries", () => {
  test("set stores the override, records one event and gates the next write", async () => {
    expect(await set("widget", false)).toMatchObject({ enabled: false, previousEnabled: null });
    expect(await selectMany(stack.db, globalFeatureStateTable)).toHaveLength(1);
    const events = await storedEvents(stack.db, { type: FEATURE_TOGGLE_SET_EVENT_NAME });
    expect(events.map((event) => event.payload)).toEqual([
      expect.objectContaining({ featureName: "widget", enabled: false, previousEnabled: null }),
    ]);
    const list = await stack.http.queryOk<{ items: unknown[] }>(
      FeatureToggleQueries.list,
      {},
      admin,
    );
    expect(list.items).toEqual([
      expect.objectContaining({ featureName: "widget", enabled: false, version: 1 }),
    ]);
    expect(await createWidget("iota")).toBe("403 feature_disabled");

    // The instance consumes its own event on the next tick and stays off.
    await drain();
    expect(isOn("widget")).toBe(false);

    await set("widget", true);
    expect(await createWidget("kappa")).toBe("200");
  });

  test.each([
    ["feature-toggles", false, "feature_not_toggleable"],
    ["does-not-exist", true, "unknown_feature"],
  ])("set refuses %s", async (featureName, enabled, reason) => {
    const payload = { featureName, enabled };
    const refusal = await stack.http.writeErr(FeatureToggleHandlers.set, payload, admin);
    expect(refusal.details).toMatchObject({ reason });
  });

  test("registered reports default and effective state of every feature", async () => {
    served().apply("widget", false);
    const { rows } = await stack.http.queryOk<{ rows: { name: string }[] }>(
      FeatureToggleQueries.registered,
      {},
      admin,
    );
    const row = (name: string) => rows.find((candidate) => candidate.name === name);
    expect(row("widget")).toMatchObject({ toggleable: true, default: true, effective: false });
    expect(row("widget")).toMatchObject({
      defaultLabel: "on",
      overrideLabel: "inherit",
      effectiveLabel: "off",
      nextEnabled: true,
    });
    expect(row("feature-toggles")).toMatchObject({
      toggleable: false,
      default: null,
      effective: true,
    });
  });
});

describe("access", () => {
  test("queries, set and screen name SystemAdmin only", () => {
    const { registry } = stack;
    const screen = createFeatureTogglesFeature().screens[TOGGLE_ADMIN_SCREEN_ID];
    expect(screen).toMatchObject({ type: "projectionList", access: { roles: ["SystemAdmin"] } });
    for (const access of [
      registry.getQueryHandler(FeatureToggleQueries.list)?.access,
      registry.getQueryHandler(FeatureToggleQueries.registered)?.access,
      registry.getWriteHandler(FeatureToggleHandlers.set)?.access,
    ]) {
      expect(rolesOf(access)).toEqual(["SystemAdmin"]);
    }
  });

  test("a SystemAdmin of any tenant reads both queries, a TenantAdmin gets 403 everywhere", async () => {
    const operator = userOfNewTenant(["SystemAdmin"]);
    const tenantAdmin = userOfNewTenant(["TenantAdmin"]);
    const { list, registered } = FeatureToggleQueries;
    expect(await stack.http.queryOk(list, {}, operator)).toEqual({ items: [] });
    expect(await stack.http.queryOk(registered, {}, operator)).toMatchObject({
      rows: expect.arrayContaining([expect.objectContaining({ name: "widget" })]),
    });
    expect((await stack.http.query(list, {}, tenantAdmin)).status).toBe(403);
    expect((await stack.http.query(registered, {}, tenantAdmin)).status).toBe(403);
    const flip = { featureName: "widget", enabled: true };
    const refused = await stack.http.write(FeatureToggleHandlers.set, flip, tenantAdmin);
    expect(refused.status).toBe(403);
  });
});

describe("a flip reaches the other running instances", () => {
  let testRedis: TestRedis;
  beforeAll(async () => {
    testRedis = await createTestRedis();
  });
  afterAll(() => testRedis?.cleanup());

  async function withRedisInstances(
    run: (a: GlobalFeatureToggleRuntime, b: GlobalFeatureToggleRuntime) => Promise<void>,
  ): Promise<void> {
    const signalA = createRedisToggleSyncSignal(testRedis.redisUrl);
    const signalB = createRedisToggleSyncSignal(testRedis.redisUrl);
    try {
      await run(await instance(signalA), await instance(signalB));
    } finally {
      await Promise.all([signalA.close(), signalB.close()]);
    }
  }

  // Sent again on every try: the receiver's subscription may not be confirmed yet.
  const converge = (
    from: GlobalFeatureToggleRuntime,
    to: GlobalFeatureToggleRuntime,
    enabled: boolean,
  ) =>
    waitFor(() => {
      from.broadcastToggle("widget", enabled);
      return isOn("widget", to) === enabled;
    });

  test("over a Redis signal, off and on again", () =>
    withRedisInstances(async (a, b) => {
      expect([isOn("widget", a), isOn("widget", b)]).toEqual([true, true]);
      await converge(a, b, false);
      await converge(a, b, true);
    }));

  test("over the default bus when no signal is given", async () => {
    expect(process.env["REDIS_URL"]).toBeDefined();
    const a = await createFeatureToggleRuntime(stack.db, stack.registry);
    const b = await createFeatureToggleRuntime(stack.db, stack.registry);
    try {
      await converge(a, b, false);
      expect(isOn("widget", a)).toBe(false);
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });

  test("over a shared bus, which stays open when one of its runtimes closes", async () => {
    const bus = createDefaultCacheSyncBus();
    const onBus = () => createFeatureToggleRuntime(stack.db, stack.registry, undefined, bus);
    const [closing, sender, receiver] = [await onBus(), await onBus(), await onBus()];
    try {
      await closing.close();
      await converge(sender, receiver, false);
      expect(isOn("widget", receiver)).toBe(false);
    } finally {
      await Promise.all([sender.close(), receiver.close()]);
      await bus.close();
    }
  });

  test("set over HTTP: at once on the serving instance, on the other after the dispatcher tick", () =>
    withRedisInstances(async (a, b) => {
      runtime = a;
      // A throwaway name confirms B's subscription, so the flip below is published exactly once.
      await waitFor(() => {
        a.broadcastToggle("subscription-probe", true);
        return b.readOverride("subscription-probe") === true;
      });
      await set("widget", false);
      expect([isOn("widget", a), isOn("widget", b)]).toEqual([false, true]);

      await drain();
      await waitFor(() => !isOn("widget", b));
    }));
});
