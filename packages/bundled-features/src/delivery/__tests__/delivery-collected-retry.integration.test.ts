// A send job that runs twice for the same notification (a retry after a crash, or after the
// collection already took the item) leaves exactly one waiting item and never a second mail.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import {
  createTestEnvelopeCipher,
  deleteRows,
  resetBlindIndexKeyForTests,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { collectedMailJob } from "../collected-mail.ts";
import { DEFAULT_COLLECTED_MAIL_HOURS, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import {
  createDeliveryJobContext,
  createRecordingJobRunner,
  type DispatchedJob,
} from "./delivery-job-context.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(941);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();
const queued: DispatchedJob[] = [];

const PLAIN = "retry-probe:notify:plain";
const QUEUED_AT = new Date("2026-06-10T04:00:00Z");
const AFTER_NINE = new Date("2026-06-10T07:30:00Z");

const catalog = {
  kind: "notice",
  category: "deadlines",
  channels: { inApp: "on", email: "on" },
  timeToLiveMinutes: 24 * 60,
} as const;

const probe = defineFeature("retry-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  r.notification({ name: "plain", catalog });
});

let stack: TestStack;
let service: DeliveryService;
let counter = 0;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createPlainFallbackEmailFeature({
        transport,
        resolveEmail: async (userId: string) => `${userId}@mail.test`,
      }),
      ...authMailRendererFeatures(),
      probe,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: createRecordingJobRunner(queued) as never, // @cast-boundary test-seam — the service only calls dispatch()
        idempotencyRedis: deps.redis,
        addressCipher: cipher,
      });
      service = scopedForTest(ctx.deliveryService);
      const resolver = createConfigResolver();
      return {
        ...ctx,
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      };
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    notificationAddressBlocksTable,
    inAppMessagesTable,
  });
  await seedAuthMailTemplates(stack);
  await seedTenant(stack.db, { id: tenantId, key: "acme-retry", name: "Acme" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

afterEach(() => setSystemTime());

function jobContext(jobCipher: EnvelopeCipher = cipher): JobContext {
  const systemUser = createSystemUser(tenantId);
  return {
    ...createDeliveryJobContext({ stack, tenantId, cipher: jobCipher }),
    systemUser,
    tz: createTzContext({
      tenant: "Europe/Berlin",
      clock: { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) },
    }),
    notify: (type: string, options: Record<string, unknown>) =>
      service.notify(type, options, systemUser, tenantId),
  } as unknown as JobContext; // @cast-boundary test-seam — the job fields the collected mail reads
}

async function member(mode: "collected" | "immediate" = "collected"): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `retry-${counter}@example.com`,
    displayName: `Retry ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  if (mode === "collected") await chooseCollected(id);
  return id;
}

const chooseCollected = (userId: string) =>
  stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: PLAIN, channel: "email", mode: "collected" },
    createTestUser({ id: userId, tenantId }),
  );

async function queueItem(userId: string, data: Record<string, unknown>) {
  setSystemTime(QUEUED_AT);
  queued.length = 0;
  await service.notify(PLAIN, { to: userId, data }, createSystemUser(tenantId), tenantId);
  const jobs = queued.filter(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
  for (const job of jobs) await deliverySendJob(job.payload, jobContext());
  return jobs;
}

async function collect(at = AFTER_NINE, jobCipher: EnvelopeCipher = cipher): Promise<void> {
  setSystemTime(at);
  queued.length = 0;
  await collectedMailJob(jobContext(jobCipher), DEFAULT_COLLECTED_MAIL_HOURS);
  for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
    await deliverySendJob(job.payload, jobContext());
  }
}

const waiting = (userId: string) =>
  selectMany(stack.db, deliveryCollectedItemsTable, { recipientId: userId });
const mailsTo = (userId: string) => transport.sent.filter((m) => m.to === `${userId}@mail.test`);
const attemptOf = async (userId: string) =>
  (
    await selectMany<{ status: string; error: string | null }>(stack.db, deliveryAttemptsTable, {
      recipientId: userId,
      notificationType: PLAIN,
      channel: "email",
    })
  )[0];

describe("a send job that runs twice", () => {
  test("after the collection took the item: no new waiting item, no second mail, status unchanged", async () => {
    const userId = await member();
    const jobs = await queueItem(userId, { title: "Once" });
    transport.sent.length = 0;
    await collect();
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(0);
    const before = await attemptOf(userId);
    expect(before).toMatchObject({ status: "skipped", error: "collected_into" });

    for (const job of jobs) await deliverySendJob(job.payload, jobContext());
    await collect();

    expect(await waiting(userId)).toHaveLength(0);
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await attemptOf(userId)).toEqual(before);
  });

  test("after the item was lost between the event and the insert: the retry creates it, and one mail goes out", async () => {
    const userId = await member();
    const jobs = await queueItem(userId, { title: "Not lost" });
    await deleteRows(
      stack.db,
      deliveryCollectedItemsTable,
      { recipientId: userId },
      { projectionOnly: "test cuts the run off after the waiting event, before the item" },
    );
    expect(await attemptOf(userId)).toMatchObject({ status: "queued", error: "collected" });

    for (const job of jobs) await deliverySendJob(job.payload, jobContext());
    expect(await waiting(userId)).toHaveLength(1);

    transport.sent.length = 0;
    await collect();
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("whose first send threw and who then switched to collected: one waiting item and one collected mail", async () => {
    const userId = await member("immediate");
    setSystemTime(QUEUED_AT);
    queued.length = 0;
    await service.notify(
      PLAIN,
      { to: userId, data: { title: "Switched" } },
      createSystemUser(tenantId),
      tenantId,
    );
    const jobs = queued.filter(
      (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
    );
    transport.failNext = { message: "smtp down" };
    for (const job of jobs)
      await expect(deliverySendJob(job.payload, jobContext())).rejects.toThrow();
    expect(await attemptOf(userId)).toMatchObject({ status: "failed", error: "send_failed" });

    await chooseCollected(userId);
    for (const job of jobs) await deliverySendJob(job.payload, jobContext());
    expect(await waiting(userId)).toHaveLength(1);
    expect(await attemptOf(userId)).toMatchObject({ status: "queued", error: "collected" });

    transport.sent.length = 0;
    await collect();
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(0);
  });

  test.each(["undeliverable", "mailbox_full", "marked_as_spam"])(
    "after the provider's verdict %s: no waiting item, the row stays failed",
    async (verdict) => {
      const userId = await member();
      const jobs = await queueItem(userId, { title: "Bounced" });
      await deleteRows(
        stack.db,
        deliveryCollectedItemsTable,
        { recipientId: userId },
        { projectionOnly: "test takes the item away as the collection would" },
      );
      await updateRows(
        stack.db,
        deliveryAttemptsTable,
        { status: "failed", error: verdict },
        { recipientId: userId, notificationType: PLAIN, channel: "email" },
        { projectionOnly: "test records the provider's verdict like the feedback does" },
      );
      for (const job of jobs) await deliverySendJob(job.payload, jobContext());
      expect(await waiting(userId)).toHaveLength(0);
      expect(await attemptOf(userId)).toMatchObject({ status: "failed", error: verdict });
    },
  );

  test("twice before the collection: still one waiting item", async () => {
    const userId = await member();
    const jobs = await queueItem(userId, { title: "Twice" });
    for (const job of jobs) await deliverySendJob(job.payload, jobContext());
    expect(await waiting(userId)).toHaveLength(1);
  });
});

async function deletePerson(userId: string): Promise<void> {
  await updateRows(
    stack.db,
    userTable,
    { status: USER_STATUS.Deleted },
    { id: userId },
    { projectionOnly: "test marks the person as deleted" },
  );
}

describe("a person deleted while the item waits", () => {
  test("it ends without an address and without a mail", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Gone" });
    await deletePerson(userId);
    transport.sent.length = 0;
    await collect();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
    expect(await attemptOf(userId)).toMatchObject({
      status: "skipped",
      error: "recipient_deleted",
      recipientAddress: null,
    });
  });

  test("an item that expired meanwhile brings no address back either", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Gone and late" });
    await deletePerson(userId);
    transport.sent.length = 0;
    await collect(new Date("2026-06-12T07:30:00Z"));
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await attemptOf(userId)).toMatchObject({
      status: "skipped",
      error: "expired",
      recipientAddress: null,
    });
  });
});

describe("an item whose content cannot be opened", () => {
  const waitingAttempts = async (userId: string, status: string) =>
    selectMany<{ error: string | null }>(stack.db, deliveryAttemptsTable, {
      recipientId: userId,
      notificationType: PLAIN,
      channel: "email",
      status,
    });

  test("a key service that is briefly away loses nothing: the item waits and the next run sends it", async () => {
    const userId = await member();
    await queueItem(userId, { title: "First" });
    await queueItem(userId, { title: "Second" });
    let calls = 0;
    const unreachableOnce: EnvelopeCipher = {
      ...cipher,
      decrypt: async (stored, scope) => {
        calls += 1;
        if (calls === 1) throw new Error("key service unreachable");
        return cipher.decrypt(stored, scope);
      },
    };
    transport.sent.length = 0;
    await collect(AFTER_NINE, unreachableOnce);
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(1);
    expect(await waitingAttempts(userId, "failed")).toHaveLength(0);

    await collect(new Date("2026-06-10T07:45:00Z"));
    expect(mailsTo(userId)).toHaveLength(2);
    expect(await waiting(userId)).toHaveLength(0);
    expect(await waitingAttempts(userId, "failed")).toHaveLength(0);
  });

  test.each([
    ["is no sealed text at all", async () => "not an envelope"],
    [
      "was sealed as something else",
      async () => cipher.encrypt('{"purpose":"other"}', { tenantId }),
    ],
  ])(
    "content that %s ends as failed, and the person's other items still go out",
    async (_name, broken) => {
      const userId = await member();
      await queueItem(userId, { title: "Broken" });
      await updateRows(
        stack.db,
        deliveryCollectedItemsTable,
        { content: await broken() },
        { recipientId: userId },
        { projectionOnly: "test damages the sealed content of the waiting item" },
      );
      await queueItem(userId, { title: "Fine" });
      transport.sent.length = 0;
      await collect();
      expect(mailsTo(userId)).toHaveLength(1);
      expect(await waiting(userId)).toHaveLength(0);
      expect(await waitingAttempts(userId, "failed")).toEqual([
        expect.objectContaining({ error: "send_failed" }),
      ]);
    },
  );
});

describe("an item with an address that is no URL", () => {
  test.each(["https://", "https://exa mple.com/x"])(
    "%s loses its link, the mail goes out",
    async (url) => {
      const userId = await member();
      await queueItem(userId, { title: "Broken link", url });
      await queueItem(userId, { title: "Good link", url: "https://app.test/good" });
      transport.sent.length = 0;
      await collect();
      expect(mailsTo(userId)).toHaveLength(1);
      const html = mailsTo(userId)[0]?.html ?? "";
      expect(html).toContain("Broken link");
      expect(html).toContain("Good link");
      expect(html).toContain("https://app.test/good");
      expect(await waiting(userId)).toHaveLength(0);
    },
  );
});

describe("an item without a title of its own", () => {
  test("an empty title counts as none", async () => {
    const userId = await member();
    await queueItem(userId, { title: "", body: "Details here" });
    transport.sent.length = 0;
    await collect();
    expect(mailsTo(userId)[0]?.html ?? "").toMatch(/<strong>\s*Deadlines\s*<\/strong>/);
  });
});
