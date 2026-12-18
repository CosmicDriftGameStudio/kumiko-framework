// What the collected mail says: the count in its text, and the words of an app's own mail template
// declared through `template`/`localizedTemplate` (title and text only when it declares them).

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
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
import { collectedMailJob } from "../collected-mail.ts";
import { DEFAULT_COLLECTED_MAIL_HOURS, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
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

const NAME_ONLY = "words-probe:notify:nameonly";
const WITH_WORDS = "words-probe:notify:withwords";
const PLAIN = "words-probe:notify:plain";
const QUEUED_AT = new Date("2026-06-10T04:00:00Z");
const AFTER_NINE = new Date("2026-06-10T07:30:00Z");

const catalog = {
  kind: "notice",
  category: "deadlines",
  channels: { inApp: "on", email: "on" },
  timeToLiveMinutes: 24 * 60,
} as const;

const probe = defineFeature("words-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  // Declares neither title nor body: the in-app list says more than the mail may.
  r.notification({
    name: "nameonly",
    variables: { who: templateVariable.text({ required: true }) },
    template: { en: { body: '<p>Hello <span data-variable="who"></span></p>' } },
    meta: { en: { subject: "A deadline needs you" } },
    catalog,
    templates: { inApp: () => ({ title: "Shown in the list", body: "In-app text 4,200 EUR" }) },
  });
  r.notification({
    name: "withwords",
    variables: {
      title: templateVariable.text({ required: true }),
      body: templateVariable.text({ required: true }),
    },
    template: {
      en: {
        body: '<h1><span data-variable="title"></span></h1><p><span data-variable="body"></span></p>',
      },
    },
    meta: { en: { subject: "A deadline needs you" } },
    catalog,
    templates: { inApp: () => ({ title: "Shown in the list", body: "In-app text 4,200 EUR" }) },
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
  await seedTenant(stack.db, { id: tenantId, key: "acme-words", name: "Acme" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

afterEach(() => setSystemTime());

function jobContext(): JobContext {
  const systemUser = createSystemUser(tenantId);
  return {
    ...createDeliveryJobContext({ stack, tenantId, cipher }),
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
    email: `words-${counter}@example.com`,
    displayName: `Words ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  for (const notificationType of [NAME_ONLY, WITH_WORDS, PLAIN]) {
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType, channel: "email", mode: "collected" },
      createTestUser({ id, tenantId }),
    );
  }
  return id;
}

async function queueItem(userId: string, type: string, data: Record<string, unknown>) {
  setSystemTime(QUEUED_AT);
  queued.length = 0;
  await service.notify(type, { to: userId, data }, createSystemUser(tenantId), tenantId);
  for (const job of queued.filter(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  )) {
    await deliverySendJob(job.payload, jobContext());
  }
}

async function collect(userId: string): Promise<{ subject: string; html: string }> {
  setSystemTime(AFTER_NINE);
  transport.sent.length = 0;
  queued.length = 0;
  await collectedMailJob(jobContext(), DEFAULT_COLLECTED_MAIL_HOURS);
  for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
    await deliverySendJob(job.payload, jobContext());
  }
  const mail = transport.sent.find((m) => m.to === `${userId}@mail.test`);
  return { subject: mail?.subject ?? "", html: mail?.html ?? "" };
}

describe("the count in the text of the mail", () => {
  test("one notification: the text says 1 new notification", async () => {
    const userId = await member();
    await queueItem(userId, PLAIN, { title: "Only one" });
    const { html } = await collect(userId);
    expect(html).toContain("1 new notification in Acme.");
  });

  test("several notifications: the text says how many", async () => {
    const userId = await member();
    for (const title of ["First", "Second", "Third"]) await queueItem(userId, PLAIN, { title });
    const { html } = await collect(userId);
    expect(html).toContain("3 new notifications in Acme.");
  });
});

describe("a mail template defined by template and variables", () => {
  test("without declared title and body, the line shows the name of the kind and none of the list's words", async () => {
    const userId = await member();
    await queueItem(userId, NAME_ONLY, {
      who: "Anna",
      title: "Secret title",
      body: "Secret 99 EUR",
    });
    const { html } = await collect(userId);
    expect(html).toContain("Deadlines");
    expect(html).not.toContain("Secret title");
    expect(html).not.toContain("Secret 99 EUR");
    expect(html).not.toContain("Shown in the list");
    expect(html).not.toContain("4,200 EUR");
  });

  test("with declared title and body, the line shows them from the call's data", async () => {
    const userId = await member();
    await queueItem(userId, WITH_WORDS, { title: "Approve budget", body: "By Friday" });
    const { html } = await collect(userId);
    expect(html).toContain("Approve budget");
    expect(html).toContain("By Friday");
    expect(html).not.toContain("Shown in the list");
    expect(html).not.toContain("4,200 EUR");
  });
});
