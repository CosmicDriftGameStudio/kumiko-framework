import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  DELIVERY_CHANNEL_EXTENSION,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { LifecycleMailsJobs } from "@cosmicdrift/kumiko-bundled-features/lifecycle-mails";
import { createTenantFeature, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  createOnboardingLifecycleMails,
  NEW_SUB_PROCESSOR,
  onboardingFeature,
  SETUP_HELP,
  UPGRADE_OFFER,
} from "../feature.ts";

const TENANT = testTenantId(970);
const OWNER_ID = "00000000-0000-4000-8000-000000000970";
const SECOND_OWNER_ID = "00000000-0000-4000-8000-000000000971";
const HOURS_PER_DAY = 24;

const clock = createManualClock(Temporal.Instant.from("2030-01-01T00:00:00Z"));
const mailed: string[] = [];

// A capturing channel stands in for SMTP so the test sees what delivery let through.
const captureChannelFeature = defineFeature("capture-channel", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "inline",
    resolve: async (userId) => `${userId}@acme.test`,
    send: async (address, message) => {
      mailed.push(`${message.notificationType} -> ${address}`);
      return { status: "sent" };
    },
  });
});

let stack: TestStack;
let tenantCreatedAt: Temporal.Instant;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createDeliveryFeature(),
      captureChannelFeature,
      onboardingFeature,
      createOnboardingLifecycleMails("2000-01-01"),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps, { idempotencyRedis: deps.redis }),
      clock,
    }),
    jobs: { consumerLane: "worker" },
  });
  await unsafePushTables(stack.db, { configValuesTable, notificationPreferencesTable });
  await seedTenant(stack.db, { id: TENANT, key: "acme", name: "Acme Corp" });
  await seedTenantMembership(stack.db, { userId: OWNER_ID, tenantId: TENANT, roles: ["Admin"] });
  const [row] = await selectMany<{ insertedAt: Temporal.Instant }>(stack.db, tenantTable, {
    id: TENANT,
  });
  if (!row) throw new Error("seeded tenant row missing");
  tenantCreatedAt = row.insertedAt;
});

afterAll(async () => {
  await stack.cleanup();
});

async function runDailyJob(): Promise<void> {
  await stack.jobRunner?.dispatch(LifecycleMailsJobs.sendDue, {});
  await stack.drainJobs();
}

const afterDays = (days: number) => tenantCreatedAt.add({ hours: days * HOURS_PER_DAY });

describe("lifecycle-mails recipe", () => {
  test("the service step reaches the owner once it is due", async () => {
    clock.set(afterDays(1));
    await runDailyJob();
    expect(mailed).toEqual([]);

    clock.set(afterDays(3));
    await runDailyJob();
    await runDailyJob();
    expect(mailed).toEqual([`${SETUP_HELP} -> ${OWNER_ID}@acme.test`]);
  });

  test("the marketing step is sent once the owner has consented before the run", async () => {
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: UPGRADE_OFFER, channel: "email", enabled: true },
      createTestUser({ id: OWNER_ID, tenantId: TENANT }),
    );
    clock.set(afterDays(21));
    await runDailyJob();
    expect(mailed).toEqual([
      `${SETUP_HELP} -> ${OWNER_ID}@acme.test`,
      `${UPGRADE_OFFER} -> ${OWNER_ID}@acme.test`,
    ]);
  });

  test("an owner without opt-in gets no marketing mail", async () => {
    await seedTenantMembership(stack.db, {
      userId: SECOND_OWNER_ID,
      tenantId: TENANT,
      roles: ["Admin"],
    });
    mailed.length = 0;
    await runDailyJob();
    expect(mailed).toEqual([]);
  });

  test("an announcement reaches every owner once, with or without opt-in", async () => {
    clock.set(Temporal.Instant.from("2100-01-01T06:00:00Z"));
    await runDailyJob();
    await runDailyJob();
    expect(mailed.sort()).toEqual([
      `${NEW_SUB_PROCESSOR} -> ${OWNER_ID}@acme.test`,
      `${NEW_SUB_PROCESSOR} -> ${SECOND_OWNER_ID}@acme.test`,
    ]);
  });
});
