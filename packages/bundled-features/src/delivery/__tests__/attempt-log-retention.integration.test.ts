import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { ConsumerLagError } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature, createConfigResolver } from "../../config/index.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature, tenantEntity } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { runAttemptLogRetention } from "../attempt-log-retention.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../tables.ts";
import type { DeliveryService } from "../types.ts";

const SECURITY_TYPE = "retention:notify:sign-in";
const RENAMED_SECURITY_TYPE = "retention:notify:old-sign-in";
const NOTICE_TYPE = "retention:notify:news";
const PROOF_TYPE = "retention:notify:contract";
const RENAMED_PROOF_TYPE = "retention:notify:old-contract";
const LONG_PROOF_TYPE = "retention:notify:long-contract";

const retentionFeature = defineFeature("retention", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "sign-in",
    renamedFrom: [RENAMED_SECURITY_TYPE],
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "contract",
    renamedFrom: [RENAMED_PROOF_TYPE],
    catalog: {
      kind: "notice",
      category: "contracts",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 60,
      proof: {},
    },
  });
  r.notification({
    name: "long-contract",
    catalog: {
      kind: "notice",
      category: "contracts",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 60,
      proof: { keepDays: 2000 },
    },
  });
  r.notification({
    name: "news",
    catalog: {
      kind: "notice",
      category: "news",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

let stack: TestStack;
let db: DbConnection;
let deliveryService: DeliveryService;

const admin = TestUsers.admin;
const ONE_DAY_HOURS = 24;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      retentionFeature,
    ],
    extraContext: { configResolver: createConfigResolver() },
  });
  db = stack.db;
  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafePushTables(db, {
    configValuesTable,
    tenantMembershipsTable,
    inAppMessagesTable,
    notificationPreferencesTable,
  });
  deliveryService = createDeliveryService({
    db,
    registry: stack.registry,
    channels: collectChannels(stack.registry),
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(db, [eventsTable, deliveryAttemptsTable]);
});

async function notifyTwice(): Promise<void> {
  for (const notificationType of ["example:notify:first", "example:notify:second"]) {
    await deliveryService.notify(
      notificationType,
      { to: admin.id, data: { title: "T", body: "B" } },
      admin,
      admin.tenantId,
    );
  }
}

// Event consumers (e.g. the SSE broadcast) must have processed the attempts before they may be pruned.
async function letConsumersCatchUp(): Promise<void> {
  await stack.eventDispatcher?.runOnce();
}

async function attemptCounts(): Promise<{ events: number; rows: number }> {
  const events = await selectMany(db, eventsTable, { aggregateType: "deliveryAttempt" });
  const rows = await selectMany(db, deliveryAttemptsTable, {});
  return { events: events.length, rows: rows.length };
}

async function notifyAs(types: readonly string[]): Promise<void> {
  for (const notificationType of types) {
    await deliveryService.notify(
      notificationType,
      { to: admin.id, data: { title: "T", body: "B" } },
      admin,
      admin.tenantId,
    );
  }
}

async function remainingTypes(): Promise<string[]> {
  const rows = await selectMany<{ notificationType: string }>(db, deliveryAttemptsTable, {});
  return rows.map((row) => row.notificationType).sort();
}

describe("runAttemptLogRetention by kind", () => {
  test("a security message outlives the period of the app, a notice does not", async () => {
    await notifyAs([SECURITY_TYPE, RENAMED_SECURITY_TYPE, NOTICE_TYPE]);
    await letConsumersCatchUp();
    const hundredDaysLater = Temporal.Now.instant().add({ hours: 100 * ONE_DAY_HOURS });

    await runAttemptLogRetention(db, {
      olderThanDays: 90,
      registry: stack.registry,
      now: hundredDaysLater,
    });

    expect(await remainingTypes()).toEqual([RENAMED_SECURITY_TYPE, SECURITY_TYPE].sort());
    expect(await attemptCounts()).toEqual({ events: 2, rows: 2 });
  });

  test("a security message goes after 3 years", async () => {
    await notifyAs([SECURITY_TYPE, NOTICE_TYPE]);
    await letConsumersCatchUp();
    const later = Temporal.Now.instant().add({ hours: 1096 * ONE_DAY_HOURS });

    await runAttemptLogRetention(db, { olderThanDays: 90, registry: stack.registry, now: later });

    expect(await attemptCounts()).toEqual({ events: 0, rows: 0 });
  });

  test("a period of the app longer than 3 years also holds for security messages", async () => {
    await notifyAs([SECURITY_TYPE]);
    await letConsumersCatchUp();
    const later = Temporal.Now.instant().add({ hours: 1096 * ONE_DAY_HOURS });

    await runAttemptLogRetention(db, {
      olderThanDays: 1200,
      registry: stack.registry,
      now: later,
    });

    expect(await attemptCounts()).toEqual({ events: 1, rows: 1 });
  });
});

describe("runAttemptLogRetention for messages with a proof", () => {
  test("a proof message keeps its log line for 3 years, also under a former name", async () => {
    await notifyAs([PROOF_TYPE, RENAMED_PROOF_TYPE, NOTICE_TYPE]);
    await letConsumersCatchUp();
    const hundredDaysLater = Temporal.Now.instant().add({ hours: 100 * ONE_DAY_HOURS });

    await runAttemptLogRetention(db, {
      olderThanDays: 90,
      registry: stack.registry,
      now: hundredDaysLater,
    });

    const remaining = await remainingTypes();
    expect(remaining).toContain(PROOF_TYPE);
    expect(remaining).toContain(RENAMED_PROOF_TYPE);
    expect(remaining).not.toContain(NOTICE_TYPE);
  });

  test("a proof message goes after its own period, the default one earlier than keepDays", async () => {
    await notifyAs([PROOF_TYPE, LONG_PROOF_TYPE]);
    await letConsumersCatchUp();
    const later = Temporal.Now.instant().add({ hours: 1096 * ONE_DAY_HOURS });

    await runAttemptLogRetention(db, { olderThanDays: 90, registry: stack.registry, now: later });

    const remaining = await remainingTypes();
    expect(remaining).toContain(LONG_PROOF_TYPE);
    expect(remaining).not.toContain(PROOF_TYPE);
  });

  test("a period of the app longer than the proof period wins", async () => {
    await notifyAs([PROOF_TYPE]);
    await letConsumersCatchUp();
    const later = Temporal.Now.instant().add({ hours: 1096 * ONE_DAY_HOURS });

    await runAttemptLogRetention(db, {
      olderThanDays: 1200,
      registry: stack.registry,
      now: later,
    });

    expect(await remainingTypes()).toEqual([PROOF_TYPE]);
  });
});

describe("runAttemptLogRetention", () => {
  test("keeps attempts younger than the cutoff", async () => {
    await notifyTwice();

    const result = await runAttemptLogRetention(db, { olderThanDays: 90 });

    expect(result).toEqual({ deletedEvents: 0, deletedRows: 0 });
    expect(await attemptCounts()).toEqual({ events: 2, rows: 2 });
  });

  test("prunes attempt events and projection rows older than the cutoff", async () => {
    await notifyTwice();
    await letConsumersCatchUp();
    const tomorrow = Temporal.Now.instant().add({ hours: ONE_DAY_HOURS });

    const result = await runAttemptLogRetention(db, { olderThan: tomorrow });

    expect(result).toEqual({ deletedEvents: 2, deletedRows: 2 });
    expect(await attemptCounts()).toEqual({ events: 0, rows: 0 });
  });

  test("an attempt event that never got its projection row is pruned as well", async () => {
    await notifyTwice();
    await letConsumersCatchUp();
    await resetTestTables(db, [deliveryAttemptsTable]);
    const tomorrow = Temporal.Now.instant().add({ hours: ONE_DAY_HOURS });

    await runAttemptLogRetention(db, { olderThan: tomorrow });

    expect(await attemptCounts()).toEqual({ events: 0, rows: 0 });
  });

  test("refuses to prune while an event consumer lags and deletes nothing", async () => {
    await notifyTwice();
    const tomorrow = Temporal.Now.instant().add({ hours: ONE_DAY_HOURS });

    await expect(runAttemptLogRetention(db, { olderThan: tomorrow })).rejects.toThrow(
      ConsumerLagError,
    );
    expect(await attemptCounts()).toEqual({ events: 2, rows: 2 });
  });
});
