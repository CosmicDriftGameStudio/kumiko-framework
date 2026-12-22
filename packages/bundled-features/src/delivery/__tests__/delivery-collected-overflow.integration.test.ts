// What the collected mail does beyond its happy path: more notices than one mail lists, and a
// bounce that arrives before the items were closed.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type JobContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { seedUser } from "../../user/seeding.ts";
import { collectedMailJob } from "../collected-mail.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DEFAULT_COLLECTED_MAIL_HOURS,
  DeliveryJobs,
} from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryAttemptsTable, deliveryCollectedItemsTable } from "../tables.ts";
import type { DeliveryService } from "../types.ts";
import {
  type CollectedMailStack,
  collectedMailJobContext,
  setupCollectedMailStack,
} from "./collected-mail-harness.ts";
import { DEADLINE, probe } from "./collected-probe-feature.ts";
import type { DispatchedJob } from "./delivery-job-context.ts";

const tenantId: TenantId = testTenantId(961);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();
const queued: DispatchedJob[] = [];

// 06:00 in Berlin (summer time); the first collection time after it is 09:00 = 07:00Z.
const QUEUED_AT = new Date("2026-06-10T04:00:00Z");
const AFTER_NINE = new Date("2026-06-10T07:30:00Z");
const NEXT_COLLECTION = new Date("2026-06-10T13:30:00Z");

let stack: TestStack;
let service: DeliveryService;
let configFor: CollectedMailStack["configFor"];
let counter = 0;
let tenantOriginForMails: string | null = null;

beforeAll(async () => {
  ({ stack, service, configFor } = await setupCollectedMailStack({
    probe,
    transport,
    queued,
    delivery: {
      addressCipher: cipher,
      unsubscribeLinks: {
        secret: "collected-mail-test-secret-32-chars",
        baseUrl: "https://app.test",
        tenantOrigin: async () => tenantOriginForMails,
        settingsUrl: "https://app.test/settings/notifications",
      },
    },
  }));
  await seedTenant(stack.db, { id: tenantId, key: "acme-overflow", name: "Acme" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

afterEach(() => {
  setSystemTime();
  tenantOriginForMails = null;
});

const jobContext = (): JobContext =>
  collectedMailJobContext({ stack, service, configFor }, { tenantId, cipher });

async function member(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `overflow-${counter}@example.com`,
    displayName: `Overflow ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  await stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: DEADLINE, channel: "email", mode: "collected" },
    createTestUser({ id, tenantId }),
  );
  return id;
}

async function sendQueued(): Promise<void> {
  for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
    await deliverySendJob(job.payload, jobContext());
  }
}

// notify() plus the queued email job, like the worker would run it right away.
async function queueItem(userId: string, title: string): Promise<void> {
  setSystemTime(QUEUED_AT);
  queued.length = 0;
  await service.notify(
    DEADLINE,
    { to: userId, data: { title, body: "By Friday" } },
    createSystemUser(tenantId),
    tenantId,
  );
  for (const job of queued.filter(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  )) {
    await deliverySendJob(job.payload, jobContext());
  }
}

async function collectOnly(at: Date = AFTER_NINE): Promise<void> {
  setSystemTime(at);
  queued.length = 0;
  await collectedMailJob(jobContext(), DEFAULT_COLLECTED_MAIL_HOURS);
}

async function runCollection(at: Date = AFTER_NINE): Promise<void> {
  await collectOnly(at);
  await sendQueued();
}

const mailsTo = (userId: string) => transport.sent.filter((m) => m.to === `${userId}@mail.test`);
const waiting = (userId: string) =>
  selectMany(stack.db, deliveryCollectedItemsTable, { recipientId: userId });

describe("the collected mail beyond its happy path", () => {
  test("a mail that bounced is not sent a second time", async () => {
    const userId = await member();
    await queueItem(userId, "Mailbox full");
    transport.sent.length = 0;
    await collectOnly();
    await updateRows(
      stack.db,
      deliveryAttemptsTable,
      { status: "failed", error: "mailbox_full" },
      { recipientId: userId, notificationType: COLLECTED_MAIL_NOTIFICATION },
      { projectionOnly: "test reports the bounce before the items were closed" },
    );

    await runCollection(NEXT_COLLECTION);
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("more notices than one mail lists are counted and the app is linked", async () => {
    const userId = await member();
    for (let i = 0; i < 52; i++) await queueItem(userId, `Notice ${i}`);
    transport.sent.length = 0;
    tenantOriginForMails = "https://status.customer.test";
    await runCollection();
    const [mail] = mailsTo(userId);
    expect(mail?.html).not.toContain("status.customer.test");
    expect(mail?.subject).toBe("52 new notifications in Acme");
    expect(mail?.html).toContain("2 more notifications are waiting in the app.");
    expect(mail?.html).toContain('href="https://app.test');
    expect(mail?.html).not.toContain("Notice 51<");
    expect(await waiting(userId)).toHaveLength(0);
  });
});
