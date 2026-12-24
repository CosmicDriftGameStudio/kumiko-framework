// A person chooses "Collected" for a kind of notice.
// 1. Two normal notices and one critical one are reported for the person
// 2. The critical one is mailed at once, the two others wait and the log says "collected"
// 3. After the next collection time the job sends ONE mail that holds both
// 4. The log rows of both point to that mail

import { beforeAll, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createChannelInAppFeature } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  runJob,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { DEADLINE_NEAR, DEADLINE_SCREEN, deadlineFeature } from "../deadlines";

const TENANT = testTenantId(1);
const COLLECTED_MAIL = qn("delivery", QnTypes.notify, "collected-mail");
const COLLECTED_MAIL_JOB = qn("delivery", QnTypes.job, "collected-mail");
const DEADLINE_NAMES = new Map([["d-water", "Unit 4, Lime Street"]]);

const mails = createInMemoryTransport();
const admin = createTestUser({ id: 1, roles: ["Admin"], tenantId: TENANT });
let personId: string;

const stack = setupTestStackForSuite(() => ({
  // Starts the clock the test moves on to the next collection time.
  now: new Date().toISOString(),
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
      transport: mails,
      resolveEmail: async (userId) => `${userId}@example.com`,
    }),
    deadlineFeature,
  ],
  // The mails are sent by queued jobs, and the test starts the collecting job itself.
  jobs: { consumerLane: "worker", scheduleCronJobs: false },
  extraContext: (deps) =>
    createDeliveryTestContext(deps, {
      idempotencyRedis: deps.redis,
      addressCipher: createTestEnvelopeCipher(),
    }),
}));

beforeAll(async () => {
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
});

const attemptsOf = (notificationType: string, status: string) =>
  selectMany<{ id: string }>(stack.db, deliveryAttemptsTable, {
    recipientId: personId,
    notificationType,
    channel: "email",
    status,
  });
const waitingItems = () =>
  selectMany(stack.db, deliveryCollectedItemsTable, { recipientId: personId });

const remind = (title: string, priority: "critical" | "normal", deadlineId = "d-other") =>
  stack.http.writeOk(
    "deadline-desk:write:deadline:remind",
    { userId: personId, deadlineId, title, body: `${title}, please act`, priority },
    admin,
  );

test("critical goes out at once, the rest comes in one mail, and the log points to it", async () => {
  await stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: DEADLINE_NEAR, channel: "email", mode: "collected" },
    createTestUser({ id: personId, tenantId: TENANT }),
  );

  await remind("Renew the lease", "normal");
  await remind("Approve the invoice", "normal");
  await remind("Water damage in unit 4", "critical", "d-water");
  await stack.drainJobs();

  // 1. critical: one mail now, alone, and the other two wait in the queue
  expect(mails.sent).toHaveLength(1);
  expect(mails.sent[0]?.html).toContain("Water damage in unit 4");
  expect(await waitingItems()).toHaveLength(2);
  // it opens its record in the app, and the log names what it concerns
  expect(mails.sent[0]?.html).toContain(
    `href="https://app.example.com/deadline?id=d-water&amp;notificationTenant=${TENANT}"`,
  );
  const log = await stack.http.queryOk<{
    rows: readonly { channel: string; status: string; notes: unknown }[];
  }>("delivery:query:log", {}, admin);
  const sentMails = log.rows.filter((row) => row.channel === "email" && row.status === "sent");
  expect(sentMails).toHaveLength(1);
  expect(JSON.stringify(sentMails[0]?.notes)).toContain("Unit 4, Lime Street");

  // 2. the next collection time has passed: the job sends one mail with both
  stack.clock?.advance({ hours: 48 });
  await runJob(stack, COLLECTED_MAIL_JOB);
  expect(mails.sent).toHaveLength(2);
  const collected = mails.sent[1];
  expect(collected?.subject).toContain("2 new notifications");
  expect(collected?.html).toContain("Renew the lease");
  expect(collected?.html).toContain("Approve the invoice");
  expect(collected?.html).not.toContain("Water damage in unit 4");
  expect(await waitingItems()).toHaveLength(0);

  // 3. the log: both rows are "skipped, collected into" the one collected mail
  const [mail, ...furtherMails] = await attemptsOf(COLLECTED_MAIL, "sent");
  expect(furtherMails).toHaveLength(0);
  const collectedIntoMail = { error: "collected_into", collectedIntoAttemptId: mail?.id };
  expect(await attemptsOf(DEADLINE_NEAR, "skipped")).toMatchObject([
    collectedIntoMail,
    collectedIntoMail,
  ]);
  expect(await attemptsOf(DEADLINE_NEAR, "sent")).toHaveLength(1);
});
