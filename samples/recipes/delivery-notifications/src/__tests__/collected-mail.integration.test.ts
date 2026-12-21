// A person chooses "Collected" for a kind of notice.
// 1. Two normal notices and one critical one are reported for the person
// 2. The critical one is mailed at once, the two others wait and the log says "collected"
// 3. After the next collection time the job sends ONE mail that holds both
// 4. The log rows of both point to that mail

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  createChannelInAppFeature,
  inAppMessagesTable,
} from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  createTenantFeature,
  TenantQueries,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { createJobRunner, type JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createManualClock,
  createTestEnvelopeCipher,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { DEADLINE_NEAR, DEADLINE_SCREEN, deadlineFeature } from "../deadlines";

const TENANT = testTenantId(1);
const COLLECTED_MAIL = qn("delivery", QnTypes.notify, "collected-mail");
const COLLECTED_MAIL_JOB = qn("delivery", QnTypes.job, "collected-mail");

const DEADLINE_NAMES = new Map([["d-water", "Unit 4, Lime Street"]]);

const emailTransport = createInMemoryTransport();
const cipher = createTestEnvelopeCipher();
const admin = createTestUser({ id: 1, roles: ["Admin"], tenantId: TENANT });
// The job asks this clock what time it is; the notices themselves are queued at the real time.
const jobClock = createManualClock(Temporal.Now.instant());

let stack: TestStack;
let jobRunner: JobRunner;
let personId: string;

beforeAll(async () => {
  const redisUrl = process.env["REDIS_URL"];
  if (!redisUrl) throw new Error("REDIS_URL required for the queued delivery recipe test");
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature({
        notificationLinkFor: ({ screenId, entityId }) =>
          screenId === DEADLINE_SCREEN
            ? `https://app.example.com/deadline?id=${entityId}`
            : undefined,
        notificationSubjectFor: ({ entityId }) => DEADLINE_NAMES.get(entityId ?? ""),
      }),
      createChannelInAppFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async (userId) => `${userId}@example.com`,
      }),
      deadlineFeature,
    ],
    extraContext: (deps) => {
      // The job builds the collected mail through its own notify, so its context needs the delivery
      // wiring too; it sends inline, the request side below queues its mails for the worker.
      const sendingSide = createDeliveryTestContext(deps, {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        idempotencyRedis: deps.redis,
      });
      jobRunner = createJobRunner({
        registry: deps.registry,
        context: { db: deps.db, configEncryption: cipher, ...sendingSide, clock: jobClock },
        redisUrl,
        consumerLane: "worker",
        getActiveTenantIds: async () => [TENANT],
        queueNamePrefix: `kumiko-collected-recipe-${generateId()}`,
      });
      return createDeliveryTestContext(deps, {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        idempotencyRedis: deps.redis,
        jobRunner,
        addressCipher: cipher,
      });
    },
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    inAppMessagesTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    tenantMembershipsTable,
    deliveryCollectedItemsTable,
  });
  await seedNotificationTemplates(stack.db, stack.registry);
  // A membership counts only while its tenant row is readable, so the tenant is seeded too.
  await seedTenant(stack.db, { id: TENANT, key: "acme", name: "Acme" });
  const person = await seedUser(stack.db, {
    email: "clerk@example.com",
    displayName: "Clerk",
    passwordHash: "x",
    emailVerified: true,
  });
  personId = person.id;
  await seedTenantMembership(stack.db, { userId: personId, tenantId: TENANT, roles: ["Member"] });
  await jobRunner.start();
});

afterAll(async () => {
  await jobRunner.stop();
  await stack.cleanup();
});

const attemptsOf = (notificationType: string) =>
  selectMany<{
    id: string;
    status: string;
    error: string | null;
    collectedIntoAttemptId: string | null;
  }>(stack.db, deliveryAttemptsTable, {
    recipientId: personId,
    notificationType,
    channel: "email",
  });

async function remind(
  title: string,
  priority: "critical" | "normal",
  deadlineId = "d-other",
): Promise<void> {
  await stack.http.writeOk(
    "deadline-desk:write:deadline:remind",
    { userId: personId, deadlineId, title, body: `${title}, please act`, priority },
    admin,
  );
}

describe("collected mail", () => {
  test("critical goes out at once, the rest comes in one mail, and the log points to it", async () => {
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: DEADLINE_NEAR, channel: "email", mode: "collected" },
      createTestUser({ id: personId, tenantId: TENANT }),
    );

    await remind("Renew the lease", "normal");
    await remind("Approve the invoice", "normal");
    await remind("Water damage in unit 4", "critical", "d-water");

    // 1. critical: one mail now, alone
    await waitFor(() => emailTransport.sent.length === 1);
    expect(emailTransport.sent[0]?.html).toContain("Water damage in unit 4");
    // it opens its record in the app, and the log names what it concerns
    expect(emailTransport.sent[0]?.html).toContain(
      `href="https://app.example.com/deadline?id=d-water&amp;notificationTenant=${TENANT}"`,
    );
    await waitFor(async () => {
      const log = await stack.http.queryOk<{
        rows: readonly { channel: string; status: string; notes: unknown }[];
      }>("delivery:query:log", {}, admin);
      return log.rows.some(
        (row) =>
          row.channel === "email" &&
          row.status === "sent" &&
          JSON.stringify(row.notes ?? null).includes("Unit 4, Lime Street"),
      );
    });
    // the other two wait in the queue instead of being mailed
    await waitFor(async () => {
      const waiting = await selectMany(stack.db, deliveryCollectedItemsTable, {
        recipientId: personId,
      });
      return waiting.length === 2;
    });
    expect(emailTransport.sent).toHaveLength(1);

    // 2. the next collection time has passed: the job sends one mail with both
    jobClock.set(Temporal.Now.instant().add({ hours: 48 }));
    await jobRunner.dispatch(COLLECTED_MAIL_JOB, {});
    await waitFor(() => emailTransport.sent.length === 2);
    const collected = emailTransport.sent[1];
    expect(collected?.subject).toContain("2 new notifications");
    expect(collected?.html).toContain("Renew the lease");
    expect(collected?.html).toContain("Approve the invoice");
    expect(collected?.html).not.toContain("Water damage in unit 4");

    // the job closes the queue items after it hands the mail over; the log is complete only then
    await waitFor(async () => {
      const waiting = await selectMany(stack.db, deliveryCollectedItemsTable, {
        recipientId: personId,
      });
      return waiting.length === 0;
    });

    // 3. the log: both rows are "skipped, collected into" the one collected mail
    const [mail] = await attemptsOf(COLLECTED_MAIL);
    expect(mail?.status).toBe("sent");
    const rows = await attemptsOf(DEADLINE_NEAR);
    const skipped = rows.filter((row) => row.status === "skipped");
    expect(skipped).toHaveLength(2);
    for (const row of skipped) {
      expect(row.error).toBe("collected_into");
      expect(row.collectedIntoAttemptId).toBe(mail?.id ?? null);
    }
    expect(rows.filter((row) => row.status === "sent")).toHaveLength(1);
  });
});
