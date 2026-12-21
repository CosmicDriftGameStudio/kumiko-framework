// Withdrawing a notification whose occasion fell away.
// 1. A ticket is escalated: the assignee gets an in-app message and a mail that waits in the queue
// 2. The ticket is resolved before the queue worker runs
// 3. The mail is never sent, the log says why and the message in the list shows as resolved

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  createChannelInAppFeature,
  inAppMessagesTable,
} from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
  deliveryWithdrawalsTable,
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
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createJobRunner, type JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { createTestEnvelopeCipher, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { escalationFeature, TICKET_OVERDUE } from "../escalation";

const emailTransport = createInMemoryTransport();
const admin = TestUsers.admin;
const assignee = createTestUser({ id: 7, roles: ["Support"] });

let stack: TestStack;
let jobRunner: JobRunner;

beforeAll(async () => {
  const redisUrl = process.env["REDIS_URL"];
  if (!redisUrl) throw new Error("REDIS_URL required for the queued delivery recipe test");
  // Without an address cipher the delivery service sends queued channels inline, not via the job.
  const cipher = createTestEnvelopeCipher();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async (userId) => `user-${userId}@example.com`,
      }),
      escalationFeature,
    ],
    extraContext: (deps) => {
      jobRunner = createJobRunner({
        registry: deps.registry,
        context: { db: deps.db, configEncryption: cipher },
        redisUrl,
        consumerLane: "worker",
        queueNamePrefix: `kumiko-withdraw-recipe-${generateId()}`,
      });
      return createDeliveryTestContext(deps, {
        tenantUserIdsQuery: TenantQueries.resolveUserIds,
        jobRunner,
        addressCipher: cipher,
      });
    },
  });
  await unsafePushTables(stack.db, {
    inAppMessagesTable,
    notificationPreferencesTable,
    tenantMembershipsTable,
    deliveryWithdrawalsTable,
  });
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await jobRunner.stop();
  await stack.cleanup();
});

describe("withdrawing a notification", () => {
  test("alarm, then resolved: the waiting mail is not sent and the list shows it as resolved", async () => {
    await stack.http.writeOk(
      "support-escalation:write:ticket:escalate",
      { ticketId: "t-1", title: "Printer ticket", assigneeId: assignee.id },
      admin,
    );
    await stack.http.writeOk("support-escalation:write:ticket:resolve", { ticketId: "t-1" }, admin);

    // The queue worker only starts now, after the occasion fell away.
    await jobRunner.start();
    await waitFor(async () => {
      const rows = await selectMany(stack.db, deliveryAttemptsTable, {
        notificationType: TICKET_OVERDUE,
        channel: "email",
      });
      return rows.length > 0 && rows.every((row) => row["status"] === "skipped");
    });

    expect(emailTransport.sent).toHaveLength(0);
    const [mail] = await selectMany(stack.db, deliveryAttemptsTable, {
      notificationType: TICKET_OVERDUE,
      channel: "email",
    });
    expect(mail?.["error"]).toBe("withdrawn");

    const inbox = await stack.http.queryOk<{
      rows: { title: string; isRead: boolean; resolvedAt: string | null }[];
    }>("channel-in-app:query:inbox", {}, assignee);
    expect(inbox.rows).toHaveLength(1);
    expect(inbox.rows[0]?.isRead).toBe(true);
    expect(inbox.rows[0]?.resolvedAt).not.toBeNull();
  });
});
