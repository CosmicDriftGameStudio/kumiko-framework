import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createManualClock,
  type ManualClock,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileTable,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  DELIVERY_CHANNEL_EXTENSION,
} from "../../delivery/index.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../../delivery/tables.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import { LifecycleMailsJobs } from "../constants.ts";
import { createLifecycleMailsFeature } from "../feature.ts";
import { lifecycleMailStepTable } from "../state-table.ts";
import { lifecycleMailStepDeleteHook, lifecycleMailStepExportHook } from "../user-data-hooks.ts";

const TENANT: TenantId = testTenantId(960);
const OWNER_EMAIL = "owner@lifecycle.test";
const SECOND_OWNER_EMAIL = "second@lifecycle.test";

const WELCOME = "mailer:notify:welcome";
const TIPS = "mailer:notify:tips";
const OFFER = "mailer:notify:offer";
const NOTICE = "mailer:notify:notice";
const NOTICE_STEP = "announcement:new-sub-processor";

const mailer = defineFeature("mailer", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "welcome" });
  r.notification({ name: "tips", requiresOptIn: true, unsubscribe: true });
  r.notification({ name: "notice" });
  r.notification({ name: "offer", requiresOptIn: true, unsubscribe: true });
});

type SentMail = {
  readonly to: string;
  readonly subject: string;
  readonly data: Readonly<Record<string, unknown>> | undefined;
  readonly locale: string | undefined;
};
const sent: SentMail[] = [];

// A capturing channel instead of real mail rendering: the test looks at the data the job passed.
const captureEmailFeature = defineFeature("channel-email", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "inline",
    resolve: async (userId) => {
      if (userId === ownerId) return OWNER_EMAIL;
      if (userId === germanOwnerId) return "de@lifecycle.test";
      return userId === secondOwnerId && secondOwnerReachable ? SECOND_OWNER_EMAIL : null;
    },
    send: async (address, message) => {
      sent.push({
        to: address,
        subject: message.notificationType,
        data: message.data,
        locale: message.locale,
      });
      return { status: "sent" };
    },
  });
});
// Moved to the tenant's creation time once it is seeded.
const clock: ManualClock = createManualClock(Temporal.Instant.from("2030-01-01T00:00:00Z"));
let stopped = false;
let channelKilled = false;
let secondOwnerReachable = true;
let germanOwnerId: string | undefined;
let ownerId = "";
let secondOwnerId = "";
let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createDeliveryFeature(),
      captureEmailFeature,
      mailer,
      createLifecycleMailsFeature({
        startDate: "2000-01-01",
        steps: [
          { id: "welcome", afterDays: 0, notificationType: WELCOME },
          { id: "tips", afterDays: 4, notificationType: TIPS },
          { id: "offer", afterDays: 30, notificationType: OFFER },
        ],
        announcements: [
          {
            id: "new-sub-processor",
            sendFrom: "2101-01-01",
            sendUntil: "2101-02-01",
            notificationType: NOTICE,
          },
        ],
        stopWhen: async () => stopped,
        appName: "Acme",
        data: async () => ({ replyTo: "help@acme.test", app: "ignored", tenant: "ignored" }),
      }),
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps, {
        idempotencyRedis: deps.redis,
        isChannelKilled: async () => channelKilled,
      }),
      clock,
    }),
    jobs: { consumerLane: "worker" },
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    notificationPreferencesTable,
    lifecycleMailStepTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

let createdAt: Temporal.Instant;

beforeEach(async () => {
  await resetTestTables(stack.db, [
    tenantTable,
    tenantMembershipsTable,
    tenantComplianceProfileTable,
    lifecycleMailStepTable,
    deliveryAttemptsTable,
    notificationPreferencesTable,
    eventsTable,
  ]);
  await stack.redis.flushNamespace();
  sent.length = 0;
  stopped = false;
  channelKilled = false;
  secondOwnerReachable = true;
  germanOwnerId = undefined;
  await seedTenant(stack.db, { id: TENANT, key: "acme-lifecycle", name: "Acme Corp" });
  ownerId = (await seedUser(stack.db, { email: OWNER_EMAIL, displayName: "Owner" })).id;
  secondOwnerId = (
    await seedUser(stack.db, { email: SECOND_OWNER_EMAIL, displayName: "Second owner" })
  ).id;
  await seedTenantMembership(stack.db, { userId: ownerId, tenantId: TENANT, roles: ["Admin"] });
  const [row] = await selectMany<{ insertedAt: Temporal.Instant }>(stack.db, tenantTable, {
    id: TENANT,
  });
  if (!row) throw new Error("seeded tenant row missing");
  createdAt = row.insertedAt;
  clock.set(createdAt);
});

async function optIn(...notificationTypes: string[]): Promise<void> {
  for (const notificationType of notificationTypes) {
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType, channel: "email", enabled: true },
      createTestUser({ id: ownerId, tenantId: TENANT }),
    );
  }
}

async function runJob(): Promise<void> {
  await stack.jobRunner?.dispatch(LifecycleMailsJobs.sendDue, {});
  await stack.drainJobs();
}

async function stepStatuses(): Promise<Record<string, string>> {
  const rows = await selectMany<{ stepId: string; status: string }>(
    stack.db,
    lifecycleMailStepTable,
    { tenantId: TENANT, userId: ownerId },
  );
  return Object.fromEntries(rows.map((row) => [row.stepId, row.status]));
}

const sentSubjects = () => sent.map((mail) => mail.subject);

describe("lifecycle-mails", () => {
  test("a new tenant gets step 0, and a second run sends nothing twice", async () => {
    await runJob();
    expect(sentSubjects()).toEqual([WELCOME]);
    expect(await stepStatuses()).toEqual({ welcome: "sent" });

    await runJob();
    expect(sent).toHaveLength(1);
  });

  test("after 40 days only the newest due step goes out, the older ones are skipped", async () => {
    await optIn(TIPS, OFFER);
    clock.set(createdAt.add({ hours: 40 * 24 }));
    await runJob();
    expect(sentSubjects()).toEqual([OFFER]);
    expect(await stepStatuses()).toEqual({ welcome: "skipped", tips: "skipped", offer: "sent" });

    await runJob();
    expect(sent).toHaveLength(1);
  });

  test("a marketing step without the owner's opt-in sends no mail but counts as handled", async () => {
    clock.set(createdAt.add({ hours: 40 * 24 }));
    await runJob();
    expect(sent).toHaveLength(0);
    expect((await stepStatuses())["offer"]).toBe("skipped");
  });

  test("stopWhen holds every step back", async () => {
    stopped = true;
    await runJob();
    expect(sent).toHaveLength(0);
    expect(await stepStatuses()).toEqual({});
  });

  test("a killed channel records nothing, the next run sends", async () => {
    channelKilled = true;
    await runJob();
    expect(sent).toHaveLength(0);
    expect(await stepStatuses()).toEqual({});

    channelKilled = false;
    await runJob();
    expect(sentSubjects()).toEqual([WELCOME]);
    expect(await stepStatuses()).toEqual({ welcome: "sent" });
  });

  test("a transient failure for one owner leaves only that owner's step open", async () => {
    await seedTenantMembership(stack.db, {
      userId: secondOwnerId,
      tenantId: TENANT,
      roles: ["Admin"],
    });
    secondOwnerReachable = false;
    await runJob();
    expect(sent.map((mail) => mail.to)).toEqual([OWNER_EMAIL]);

    secondOwnerReachable = true;
    await runJob();
    expect(sent.map((mail) => mail.to)).toEqual([OWNER_EMAIL, SECOND_OWNER_EMAIL]);

    await runJob();
    expect(sent).toHaveLength(2);
  });

  test("the mail is written in the owner's own locale", async () => {
    const german = await seedUser(stack.db, {
      email: "de@lifecycle.test",
      displayName: "Deutsch",
      locale: "de",
    });
    germanOwnerId = german.id;
    await seedTenantMembership(stack.db, { userId: german.id, tenantId: TENANT, roles: ["Admin"] });
    await runJob();
    expect(sent.find((mail) => mail.to === "de@lifecycle.test")?.locale).toBe("de");
    expect(sent.find((mail) => mail.to === OWNER_EMAIL)?.locale).toBeUndefined();
  });

  test("app data reaches the mail and cannot override app or tenant", async () => {
    await runJob();
    expect(sent[0]?.data?.["replyTo"]).toBe("help@acme.test");
    expect(sent[0]?.data?.["app"]).toBe("Acme");
    expect(sent[0]?.data?.["tenant"]).toBe("Acme Corp");
  });

  test("an announcement reaches each owner once, even when the series is stopped or mails are disabled", async () => {
    stopped = true;
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: NOTICE, channel: "email", enabled: false },
      createTestUser({ id: ownerId, tenantId: TENANT }),
    );
    clock.set(Temporal.Instant.from("2100-12-31T23:00:00Z"));
    await runJob();
    expect(sent).toHaveLength(0);

    clock.set(Temporal.Instant.from("2101-01-01T01:00:00Z"));
    await runJob();
    await runJob();
    expect(sentSubjects()).toEqual([NOTICE]);
    expect(await stepStatuses()).toEqual({ [NOTICE_STEP]: "sent" });
  });

  test("an owner the announcement could not reach gets it on a later run, but not after the window", async () => {
    stopped = true;
    await seedTenantMembership(stack.db, {
      userId: secondOwnerId,
      tenantId: TENANT,
      roles: ["Admin"],
    });
    secondOwnerReachable = false;
    clock.set(Temporal.Instant.from("2101-01-01T01:00:00Z"));
    await runJob();
    expect(sent.map((mail) => mail.to)).toEqual([OWNER_EMAIL]);

    secondOwnerReachable = true;
    clock.set(Temporal.Instant.from("2101-02-01T00:00:00Z"));
    await runJob();
    expect(sent).toHaveLength(1);

    clock.set(Temporal.Instant.from("2101-01-02T01:00:00Z"));
    await runJob();
    expect(sent.map((mail) => mail.to)).toEqual([OWNER_EMAIL, SECOND_OWNER_EMAIL]);
  });

  describe("per-person export and deletion", () => {
    const hookCtx = (userId: string) => ({
      db: createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" }),
      registry: stack.registry,
      tenantId: TENANT,
      userId,
    });

    async function seedSteps(): Promise<void> {
      const db = createTenantDb({ db: stack.db, tenantId: TENANT, mode: "tenant" });
      const at = Temporal.Instant.from("2030-01-02T00:00:00Z");
      await db.insertOne(lifecycleMailStepTable, {
        tenantId: TENANT,
        userId: ownerId,
        stepId: "welcome",
        status: "sent",
        at,
      });
      await db.insertOne(lifecycleMailStepTable, {
        tenantId: TENANT,
        userId: secondOwnerId,
        stepId: "welcome",
        status: "skipped",
        at,
      });
    }

    test("export lists step, status and time of the person only", async () => {
      await seedSteps();
      const result = await lifecycleMailStepExportHook(hookCtx(ownerId));
      expect(result?.entity).toBe("lifecycle-mail-step");
      expect(result?.rows).toHaveLength(1);
      expect(result?.rows[0]).toMatchObject({ stepId: "welcome", status: "sent" });
      expect(result?.rows[0]?.["at"]).toBeDefined();
      const stranger = hookCtx("00000000-0000-4000-8000-000000000999");
      expect(await lifecycleMailStepExportHook(stranger)).toBeNull();
    });

    test("deletion removes the person's rows and keeps the other owner's", async () => {
      await seedSteps();
      await lifecycleMailStepDeleteHook(hookCtx(ownerId), "delete");
      const rows = await selectMany<{ userId: string }>(stack.db, lifecycleMailStepTable, {
        tenantId: TENANT,
      });
      expect(rows.map((row) => row.userId)).toEqual([secondOwnerId]);
    });
  });
});
