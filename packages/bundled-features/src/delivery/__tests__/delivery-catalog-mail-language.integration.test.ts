// A catalog mail goes out in the recipient's language, also when the app's template function
// has no context parameter, and the footer speaks the same language.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createSystemDbView } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type NotifyJobDispatcher,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(772);
const cipher = createTestEnvelopeCipher();
const CATALOG = "mail-language:notify:deadline";
const PLAIN = "mail-language:notify:plain";

type Sent = {
  locale: string | undefined;
  title: string;
  footerReason: unknown;
  data: Readonly<Record<string, unknown>> | undefined;
};
const sent: Sent[] = [];

const mailProbe = defineFeature("mail-language-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (_address: string, message): Promise<ChannelResult> => {
      const note = message.data?.["mailFooterNote"];
      sent.push({
        locale: message.locale,
        title: message.title,
        data: message.data,
        footerReason:
          typeof note === "object" && note !== null && "reason" in note ? note.reason : undefined,
      });
      return { status: "sent" };
    },
  });
});

// One-parameter templates: the app never asks for the recipient context.
const catalogFeature = defineFeature("mail-language", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines", de: "Fristen" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
    },
  });
  r.notification({
    name: "deadline",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
    templates: { email: (data) => ({ title: String(data["title"]) }) },
  });
  r.notification({ name: "untemplated" });
  r.notification({
    name: "passthrough",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
    templates: { email: (data) => ({ ...data }) },
  });
  r.notification({
    name: "plain",
    templates: { email: (data) => ({ title: String(data["title"]) }) },
  });
});

const queuedJobs: { name: string; payload: Record<string, unknown> }[] = [];
const runner: NotifyJobDispatcher = {
  async dispatch(name, payload) {
    queuedJobs.push({ name, payload });
    return "stub-job-id";
  },
};

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

let stack: TestStack;
let service: DeliveryService;
let counter = 0;

function jobContext(): JobContext {
  return {
    canDefer: true,
    defer: (delayMs: number) => ({ kind: "job-deferral", delayMs }) as const,
    db: stack.db,
    registry: stack.registry,
    services: { extensions: {}, configEncryption: cipher },
    lifecycle: {},
    obs: { log: silentLog },
    systemDb: createSystemDbView(
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test: job context mirrors the systemScope() grant",
        grants: { unsafeRaw: { reason: "test: job context", grants: ["unsafeRaw"] } },
      }),
    ),
  } as unknown as JobContext; // @cast-boundary test-seam — fields the delivery jobs read
}

beforeAll(async () => {
  localeDe();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      mailProbe,
      catalogFeature,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: cipher,
        defaultLocale: "en",
      });
      service = scopedForTest(ctx.deliveryService);
      return ctx;
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

async function annaWithGerman(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `anna-${counter}@example.com`,
    displayName: `Anna ${counter}`,
    passwordHash: "x",
    emailVerified: true,
    locale: "de",
  });
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

async function notifyQueued(type: string, userId: string): Promise<void> {
  queuedJobs.length = 0;
  sent.length = 0;
  await service.notify(
    type,
    { to: userId, data: { title: "Frist" } },
    createSystemUser(tenantId),
    tenantId,
  );
  const job = queuedJobs.find((entry) => entry.name === DeliveryJobs.send);
  if (job === undefined) throw new Error("no email job was queued");
  await deliverySendJob(job.payload, jobContext());
}

async function notifyDirect(type: string, userId: string): Promise<void> {
  sent.length = 0;
  await service.notify(
    type,
    { to: userId, data: { title: "Frist" }, immediate: true },
    createSystemUser(tenantId),
    tenantId,
  );
}

describe("a catalog mail speaks the recipient's language", () => {
  test("queued: German person, English app default, one-parameter template: German mail and footer", async () => {
    await notifyQueued(CATALOG, await annaWithGerman());

    expect(sent).toHaveLength(1);
    expect(sent[0]?.locale).toBe("de");
    expect(sent[0]?.footerReason).toBe(
      "Du bekommst diese E-Mail, weil „Fristen“ per E-Mail kommt.",
    );
  });

  test("sent directly: the mail gets the person's language too", async () => {
    await notifyDirect(CATALOG, await annaWithGerman());

    expect(sent).toHaveLength(1);
    expect(sent[0]?.locale).toBe("de");
  });

  test("without a catalog entry a templated mail gets the person's language as well", async () => {
    await notifyDirect(PLAIN, await annaWithGerman());

    expect(sent).toHaveLength(1);
    expect(sent[0]?.locale).toBe("de");
  });
});

describe("the mail footer takes nothing from the caller's data", () => {
  const forged = {
    title: "Frist",
    mailSettingsUrl: "https://evil.test/settings",
    mailFooterNote: {
      reason: "forged",
      settings: { label: "Change settings", url: "https://evil.test/settings" },
    },
  };

  test.each(["mail-language:notify:passthrough", "mail-language:notify:untemplated"])(
    "%s: a settings link or a footer note in the data never reaches the mail",
    async (type) => {
      const userId = await annaWithGerman();
      for (const immediate of [true, false]) {
        sent.length = 0;
        queuedJobs.length = 0;
        await service.notify(
          type,
          { to: userId, data: forged, ...(immediate && { immediate }) },
          createSystemUser(tenantId),
          tenantId,
        );
        for (const job of queuedJobs.filter((entry) => entry.name === DeliveryJobs.send)) {
          await deliverySendJob(job.payload, jobContext());
        }
        expect(sent).toHaveLength(1);
        expect(sent[0]?.title).toBe("Frist");
        expect(JSON.stringify(sent[0]?.data)).not.toContain("evil.test");
        expect(sent[0]?.footerReason).not.toBe("forged");
      }
    },
  );
});
