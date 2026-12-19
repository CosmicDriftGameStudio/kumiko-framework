// The text of a mandatory mail is sealed before the mail leaves: exactly once despite a retry, a failed
// store stops the send, and a kind of message without proof keeps nothing.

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
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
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
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import { openProofContent } from "../proofs.ts";
import {
  deliveryAttemptsTable,
  deliveryProofsTable,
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

const tenantId: TenantId = testTenantId(951);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();
const queued: DispatchedJob[] = [];

const PROVEN = "proof-probe:notify:memo";
const PLAIN = "proof-probe:notify:plain";
const SENT_AT = new Date("2026-06-10T10:00:00Z");

const catalog = {
  kind: "notice",
  category: "deadlines",
  channels: { inApp: "on", email: "on" },
  timeToLiveMinutes: 24 * 60,
} as const;

const probe = defineFeature("proof-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  r.notification({ name: "memo", catalog: { ...catalog, proof: {} } });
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
  await seedTenant(stack.db, { id: tenantId, key: "acme-proof", name: "Acme" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

afterEach(() => setSystemTime());

function jobContext(sealWith: EnvelopeCipher = cipher): JobContext {
  const systemUser = createSystemUser(tenantId);
  return {
    ...createDeliveryJobContext({ stack, tenantId, cipher: sealWith }),
    systemUser,
    tz: createTzContext({
      tenant: "Europe/Berlin",
      clock: { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) },
    }),
    notify: (type: string, options: Record<string, unknown>) =>
      service.notify(type, options, systemUser, tenantId),
  } as unknown as JobContext; // @cast-boundary test-seam — the job fields the collected mail reads
}

async function member(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `proof-${counter}@example.com`,
    displayName: `Proof ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

async function queueMail(userId: string, type: string, title: string) {
  setSystemTime(SENT_AT);
  queued.length = 0;
  await service.notify(type, { to: userId, data: { title } }, createSystemUser(tenantId), tenantId);
  return queued.filter(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
}

const proofsOf = (userId: string) =>
  selectMany<{ content: string; deliveryAttemptId: string }>(stack.db, deliveryProofsTable, {
    recipientId: userId,
  });
const mailsTo = (userId: string) => transport.sent.filter((m) => m.to === `${userId}@mail.test`);
const attemptOf = async (userId: string, type: string) =>
  (
    await selectMany<{ status: string; error: string | null }>(stack.db, deliveryAttemptsTable, {
      recipientId: userId,
      notificationType: type,
      channel: "email",
    })
  )[0];

describe("the proof of a mandatory mail", () => {
  test("is sealed before the mail leaves, and what is stored is not the plain text", async () => {
    const userId = await member();
    const jobs = await queueMail(userId, PROVEN, "Mahnung Nr. 4711");
    expect(await proofsOf(userId)).toHaveLength(0);

    for (const job of jobs) await deliverySendJob(job.payload, jobContext());

    const [proof] = await proofsOf(userId);
    expect(mailsTo(userId)).toHaveLength(1);
    expect(proof).toBeDefined();
    expect(proof?.content).not.toContain("Mahnung Nr. 4711");
    const opened = await openProofContent(proof?.content ?? "", { tenantId }, cipher);
    expect(opened?.subject).toBe("Mahnung Nr. 4711");
    expect(opened?.address).toBe(`${userId}@mail.test`);
    expect(opened?.text).toContain("Mahnung Nr. 4711");
    // Without the key the text stays closed.
    expect(await openProofContent(proof?.content ?? "", { tenantId }, undefined)).toBeNull();
  });

  test("exists once although the send job runs again after the mail failed", async () => {
    const userId = await member();
    const jobs = await queueMail(userId, PROVEN, "Zweiter Versuch");
    transport.failNext = { message: "provider down" };
    for (const job of jobs) {
      await expect(deliverySendJob(job.payload, jobContext())).rejects.toThrow();
    }
    expect(await proofsOf(userId)).toHaveLength(1);
    expect(mailsTo(userId)).toHaveLength(0);

    for (const job of jobs) await deliverySendJob(job.payload, jobContext());

    expect(await proofsOf(userId)).toHaveLength(1);
    expect(mailsTo(userId)).toHaveLength(1);
  });

  test("a failed store stops the send: no mail, the attempt is marked as failed", async () => {
    const userId = await member();
    const jobs = await queueMail(userId, PROVEN, "Nicht ohne Nachweis");
    const brokenCipher: EnvelopeCipher = Object.assign(Object.create(cipher) as EnvelopeCipher, {
      encrypt: () => {
        throw new Error("key store unavailable");
      },
    });

    for (const job of jobs) {
      await expect(
        deliverySendJob(job.payload, { ...jobContext(brokenCipher), finalAttempt: true }),
      ).rejects.toThrow();
    }

    expect(mailsTo(userId)).toHaveLength(0);
    expect(await proofsOf(userId)).toHaveLength(0);
    expect(await attemptOf(userId, PROVEN)).toMatchObject({ status: "failed" });
  });

  test("a kind of message without proof stores nothing", async () => {
    const userId = await member();
    const jobs = await queueMail(userId, PLAIN, "Ohne Nachweis");
    for (const job of jobs) await deliverySendJob(job.payload, jobContext());
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await proofsOf(userId)).toHaveLength(0);
  });
});
