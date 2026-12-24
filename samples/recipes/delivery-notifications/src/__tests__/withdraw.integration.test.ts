// Withdrawing a notification whose occasion fell away.
// 1. A ticket is escalated: the assignee gets an in-app message and a mail that waits in the queue
// 2. The ticket is resolved before the queue worker runs
// 3. The mail is never sent, the log says why and the message in the list shows as resolved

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
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createJobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { escalationFeature, TICKET_OVERDUE } from "../escalation";

const mails = createInMemoryTransport();
const cipher = createTestEnvelopeCipher();
const queueNamePrefix = `withdraw-recipe-${generateId()}`;
const assignee = createTestUser({ id: 7, roles: ["Support"] });

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createTenantFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelInAppFeature(),
    createChannelEmailFeature({
      transport: mails,
      resolveEmail: async (userId) => `user-${userId}@example.com`,
    }),
    escalationFeature,
  ],
  // No consumerLane: jobs are queued, and nothing works them off until the test starts a worker.
  jobs: { queueNamePrefix },
  // Without an address cipher the delivery service sends queued channels inline, not via the job.
  extraContext: (deps) => createDeliveryTestContext(deps, { addressCipher: cipher }),
}));

// The test stack does not run boot seeds; a real app seeds at boot.
beforeAll(() => seedNotificationTemplates(stack.db, stack.registry));

test("alarm, then resolved: the waiting mail is not sent and the list shows it as resolved", async () => {
  const escalation = { ticketId: "t-1", title: "Printer ticket", assigneeId: assignee.id };
  await stack.http.writeOk("support-escalation:write:ticket:escalate", escalation, TestUsers.admin);
  const resolved = { ticketId: "t-1" };
  await stack.http.writeOk("support-escalation:write:ticket:resolve", resolved, TestUsers.admin);

  // The queue worker only starts now, after the occasion fell away.
  const worker = createJobRunner({
    registry: stack.registry,
    context: { db: stack.db, configEncryption: cipher },
    redisUrl: stack.redis.redisUrl,
    consumerLane: "worker",
    queueNamePrefix,
  });
  await worker.start();
  try {
    await waitFor(async () => {
      const mailsInLog = await selectMany(stack.db, deliveryAttemptsTable, {
        notificationType: TICKET_OVERDUE,
        channel: "email",
      });
      expect(mailsInLog).toMatchObject([{ status: "skipped", error: "withdrawn" }]);
    });
  } finally {
    await worker.stop();
  }
  expect(mails.sent).toHaveLength(0);

  const inbox = await stack.http.queryOk("channel-in-app:query:inbox", {}, assignee);
  expect(inbox).toMatchObject({
    rows: [{ title: "Overdue: Printer ticket", isRead: true, resolvedAt: expect.any(String) }],
  });
});
