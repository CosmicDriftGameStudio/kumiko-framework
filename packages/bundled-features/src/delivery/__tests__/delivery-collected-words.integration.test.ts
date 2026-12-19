// What the collected mail says: the count in its text, and the words of an app's own mail template
// declared through `template`/`localizedTemplate` (title and text only when it declares them).

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { seedUser } from "../../user/seeding.ts";
import { collectedMailJob } from "../collected-mail.ts";
import { DEFAULT_COLLECTED_MAIL_HOURS, DeliveryHandlers, DeliveryJobs } from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryAbsencesTable } from "../tables.ts";
import type { DeliveryService } from "../types.ts";
import {
  type CollectedMailStack,
  collectedMailJobContext,
  DEADLINES_CATEGORY_TEXTS,
  setupCollectedMailStack,
} from "./collected-mail-harness.ts";
import type { DispatchedJob } from "./delivery-job-context.ts";

const tenantId: TenantId = testTenantId(941);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();
const queued: DispatchedJob[] = [];

const NAME_ONLY = "words-probe:notify:nameonly";
const WITH_WORDS = "words-probe:notify:withwords";
const PLAIN = "words-probe:notify:plain";
const COVERED = "words-probe:notify:covered";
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
      ...DEADLINES_CATEGORY_TEXTS,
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
  r.notification({
    name: "covered",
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
    catalog: { ...catalog, substitute: true },
  });
});

let stack: TestStack;
let service: DeliveryService;
let configFor: CollectedMailStack["configFor"];
let counter = 0;

beforeAll(async () => {
  ({ stack, service, configFor } = await setupCollectedMailStack({
    probe,
    transport,
    queued,
    delivery: { addressCipher: cipher },
  }));
  await unsafePushTables(stack.db, { deliveryAbsencesTable });
  await seedTenant(stack.db, { id: tenantId, key: "acme-words", name: "Acme" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

afterEach(() => setSystemTime());

const jobContext = (): JobContext =>
  collectedMailJobContext({ stack, service, configFor }, { tenantId, cipher });

async function member(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `words-${counter}@example.com`,
    displayName: `Words ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  for (const notificationType of [NAME_ONLY, WITH_WORDS, PLAIN, COVERED]) {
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

describe("a mail for a substitute", () => {
  test("the line of the collected mail names the absent person once", async () => {
    const anna = await member();
    const ben = await member();
    setSystemTime(QUEUED_AT);
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-06-10", endsOn: "2026-06-12" },
      createTestUser({ id: 7002, tenantId, roles: ["TenantAdmin"] }),
    );
    await queueItem(anna, COVERED, { title: "Approve budget", body: "By Friday" });
    const { html } = await collect(ben);
    expect(html).toContain("Approve budget");
    expect(html.match(/Substitute for/g)).toHaveLength(1);
  });
});
