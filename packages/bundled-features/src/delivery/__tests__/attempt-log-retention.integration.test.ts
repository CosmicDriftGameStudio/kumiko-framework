import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { ConsumerLagError } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { createConfigFeature, createConfigResolver } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { runAttemptLogRetention } from "../attempt-log-retention.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import type { DeliveryService } from "../types.ts";

const SECURITY_TYPE = "retention:notify:sign-in";
const RENAMED_SECURITY_TYPE = "retention:notify:old-sign-in";
const NOTICE_TYPE = "retention:notify:news";
const PROOF_TYPE = "retention:notify:contract";
const RENAMED_PROOF_TYPE = "retention:notify:old-contract";
const LONG_PROOF_TYPE = "retention:notify:long-contract";

const catalogNotice = (category: string, extra = {}) => ({
  kind: "notice" as const,
  category,
  channels: { inApp: "on" as const },
  timeToLiveMinutes: 60,
  ...extra,
});

const retentionFeature = defineFeature("retention", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "sign-in",
    renamedFrom: [RENAMED_SECURITY_TYPE],
    catalog: { ...catalogNotice("sign-in"), kind: "security" },
  });
  const proofChannels = { inApp: "on" as const, email: "on" as const };
  r.notification({
    name: "contract",
    renamedFrom: [RENAMED_PROOF_TYPE],
    catalog: catalogNotice("contracts", { channels: proofChannels, proof: {} }),
  });
  r.notification({
    name: "long-contract",
    catalog: catalogNotice("contracts", { channels: proofChannels, proof: { keepDays: 2000 } }),
  });
  r.notification({ name: "news", catalog: catalogNotice("news") });
});
let deliveryService: DeliveryService;

const admin = TestUsers.admin;
const ONE_DAY_HOURS = 24;

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createTenantFeature(),
    createDeliveryFeature(),
    createChannelInAppFeature(),
    retentionFeature,
  ],
  extraContext: { configResolver: createConfigResolver() },
}));

beforeAll(() => {
  deliveryService = createDeliveryService({
    db: stack.db,
    registry: stack.registry,
    channels: collectChannels(stack.registry),
  });
});

beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable, deliveryAttemptsTable]);
});

// Event consumers (e.g. the SSE broadcast) must have processed the attempts before they may be pruned.
async function letConsumersCatchUp(): Promise<void> {
  await stack.eventDispatcher?.runOnce();
}

async function attemptCounts(): Promise<{ events: number; rows: number }> {
  const events = await selectMany(stack.db, eventsTable, { aggregateType: "deliveryAttempt" });
  const rows = await selectMany(stack.db, deliveryAttemptsTable, {});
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

const notifyTwice = () => notifyAs(["example:notify:first", "example:notify:second"]);

const inDays = (days: number) => Temporal.Now.instant().add({ hours: days * ONE_DAY_HOURS });

async function pruneByKind(
  types: readonly string[],
  daysLater: number,
  olderThanDays = 90,
): Promise<void> {
  await notifyAs(types);
  await letConsumersCatchUp();
  await runAttemptLogRetention(stack.db, {
    olderThanDays,
    registry: stack.registry,
    now: inDays(daysLater),
  });
}

async function remainingTypes(): Promise<string[]> {
  const rows = await selectMany<{ notificationType: string }>(stack.db, deliveryAttemptsTable, {});
  return rows.map((row) => row.notificationType).sort();
}

describe("runAttemptLogRetention by kind", () => {
  test("a security message outlives the period of the app, a notice does not", async () => {
    await pruneByKind([SECURITY_TYPE, RENAMED_SECURITY_TYPE, NOTICE_TYPE], 100);

    expect(await remainingTypes()).toEqual([RENAMED_SECURITY_TYPE, SECURITY_TYPE].sort());
    expect(await attemptCounts()).toEqual({ events: 2, rows: 2 });
  });

  test("a security message goes after 3 years", async () => {
    await pruneByKind([SECURITY_TYPE, NOTICE_TYPE], 1096);

    expect(await attemptCounts()).toEqual({ events: 0, rows: 0 });
  });

  test("a period of the app longer than 3 years also holds for security messages", async () => {
    await pruneByKind([SECURITY_TYPE], 1096, 1200);

    expect(await attemptCounts()).toEqual({ events: 1, rows: 1 });
  });
});

describe("runAttemptLogRetention for messages with a proof", () => {
  test("a proof message keeps its log line for 3 years, also under a former name", async () => {
    await pruneByKind([PROOF_TYPE, RENAMED_PROOF_TYPE, NOTICE_TYPE], 100);

    const remaining = await remainingTypes();
    expect(remaining).toContain(PROOF_TYPE);
    expect(remaining).toContain(RENAMED_PROOF_TYPE);
    expect(remaining).not.toContain(NOTICE_TYPE);
  });

  test("a proof message goes after its own period, default earlier than keepDays", async () => {
    await pruneByKind([PROOF_TYPE, LONG_PROOF_TYPE], 1096);

    const remaining = await remainingTypes();
    expect(remaining).toContain(LONG_PROOF_TYPE);
    expect(remaining).not.toContain(PROOF_TYPE);
  });

  test("a period of the app longer than the proof period wins", async () => {
    await pruneByKind([PROOF_TYPE], 1096, 1200);

    expect(await remainingTypes()).toEqual([PROOF_TYPE]);
  });
});

describe("runAttemptLogRetention", () => {
  test("keeps attempts younger than the cutoff", async () => {
    await notifyTwice();

    const result = await runAttemptLogRetention(stack.db, { olderThanDays: 90 });

    expect(result).toEqual({ deletedEvents: 0, deletedRows: 0 });
    expect(await attemptCounts()).toEqual({ events: 2, rows: 2 });
  });

  test("prunes attempt events and projection rows older than the cutoff", async () => {
    await notifyTwice();
    await letConsumersCatchUp();

    const result = await runAttemptLogRetention(stack.db, { olderThan: inDays(1) });

    expect(result).toEqual({ deletedEvents: 2, deletedRows: 2 });
    expect(await attemptCounts()).toEqual({ events: 0, rows: 0 });
  });

  test("an attempt event that never got its projection row is pruned as well", async () => {
    await notifyTwice();
    await letConsumersCatchUp();
    await resetTestTables(stack.db, [deliveryAttemptsTable]);

    await runAttemptLogRetention(stack.db, { olderThan: inDays(1) });

    expect(await attemptCounts()).toEqual({ events: 0, rows: 0 });
  });

  test("refuses to prune while an event consumer lags and deletes nothing", async () => {
    await notifyTwice();

    await expect(runAttemptLogRetention(stack.db, { olderThan: inDays(1) })).rejects.toThrow(
      ConsumerLagError,
    );
    expect(await attemptCounts()).toEqual({ events: 2, rows: 2 });
  });
});
