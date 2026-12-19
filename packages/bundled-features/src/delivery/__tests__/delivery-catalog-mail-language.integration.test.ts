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
import { createDeliverySendJob, deliverySendJob } from "../jobs.ts";
import type { NotificationLinkFor } from "../notification-link.ts";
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
  openInApp: unknown;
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
    // A mail that links its own page carries that address in `pageLink`.
    render: async (message) => ({
      html: `<a href="${String(message.data?.["pageLink"] ?? "x")}">x</a>`,
      subject: "x",
    }),
    send: async (_address: string, message): Promise<ChannelResult> => {
      const note = message.data?.["mailFooterNote"];
      sent.push({
        locale: message.locale,
        title: message.title,
        data: message.data,
        footerReason:
          typeof note === "object" && note !== null && "reason" in note ? note.reason : undefined,
        openInApp:
          typeof note === "object" && note !== null && "openInApp" in note
            ? note.openInApp
            : undefined,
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
    name: "login",
    catalog: {
      kind: "security",
      category: "logins",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
    templates: { email: (data) => ({ ...data }) },
  });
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

describe("a catalog mail opens the app with one button", () => {
  const linkFor: NotificationLinkFor = (target) =>
    target.screenId === "loan" ? `https://app.test/loan/${target.entityId}` : undefined;
  const loan = { screenId: "loan", entityId: "7" };

  async function mailWith(
    type: string,
    data: Record<string, unknown>,
    options: { linkFor?: NotificationLinkFor | undefined; route?: string } = {},
  ): Promise<Sent | undefined> {
    queuedJobs.length = 0;
    sent.length = 0;
    const recipient =
      options.route === undefined
        ? { to: await annaWithGerman() }
        : { route: { email: options.route }, recipientId: crypto.randomUUID(), locale: "de" };
    await service.notify(
      type,
      { ...recipient, data: { title: "Frist", ...data } },
      createSystemUser(tenantId),
      tenantId,
    );
    const job = createDeliverySendJob("linkFor" in options ? options.linkFor : linkFor);
    for (const queued of queuedJobs.filter((entry) => entry.name === DeliveryJobs.send)) {
      await job(queued.payload, jobContext());
    }
    return sent[0];
  }

  // The person may be signed in to another administration than the loan belongs to.
  const loanPage = `https://app.test/loan/7?notificationTenant=${tenantId}`;

  test("the target becomes the button, in the person's language", async () => {
    expect((await mailWith(CATALOG, { target: loan }))?.openInApp).toEqual({
      label: "In der App öffnen",
      url: loanPage,
    });
  });

  test("the url of the call wins over the target", async () => {
    const mail = await mailWith(CATALOG, { target: loan, url: "https://app.test/own" });
    expect(mail?.openInApp).toMatchObject({ url: "https://app.test/own" });
  });

  test("no second button when the mail already links that address", async () => {
    const mail = await mailWith("mail-language:notify:passthrough", {
      target: loan,
      pageLink: "https://app.test/loan/7",
    });
    expect(mail).toBeDefined();
    expect(mail?.openInApp).toBeUndefined();
  });

  test("no second button when a template wrote the address with an entity for the equals sign", async () => {
    const mail = await mailWith(
      "mail-language:notify:passthrough",
      { target: loan, pageLink: "https://app.test/loan?id&#x3D;7" },
      { linkFor: () => "https://app.test/loan?id=7" },
    );
    expect(mail).toBeDefined();
    expect(mail?.openInApp).toBeUndefined();
  });

  test("the app's own query and anchor stay as written, so the mail's own link is still found", async () => {
    const page = "https://app.test/loan?name=a%20b&open#plan";
    const linkToPage = { linkFor: () => page };
    const withButton = await mailWith(CATALOG, { target: loan }, linkToPage);
    expect(withButton?.openInApp).toMatchObject({
      url: `https://app.test/loan?name=a%20b&open&notificationTenant=${tenantId}#plan`,
    });
    sent.length = 0;
    queuedJobs.length = 0;
    const passthrough = { target: loan, pageLink: page };
    const linked = await mailWith("mail-language:notify:passthrough", passthrough, linkToPage);
    expect(linked).toBeDefined();
    expect(linked?.openInApp).toBeUndefined();
  });

  test("a link to another record that starts the same does not cost the button", async () => {
    const mail = await mailWith("mail-language:notify:passthrough", {
      target: loan,
      pageLink: "https://app.test/loan/70",
    });
    expect(mail?.openInApp).toMatchObject({ url: loanPage });
  });

  test.each([
    ["a target the app has no page for", { target: { screenId: "other" } }, linkFor],
    ["an app without the option", { target: loan }, undefined],
  ])("no button for %s", async (_name, data, option) => {
    const mail = await mailWith(CATALOG, data, { linkFor: option });
    expect(mail).toBeDefined();
    expect(mail?.openInApp).toBeUndefined();
  });

  test("no button on a security mail, nor for an address without an account", async () => {
    const security = await mailWith("mail-language:notify:login", { target: loan });
    expect(security).toBeDefined();
    expect(security?.openInApp).toBeUndefined();
    const route = await mailWith(CATALOG, { target: loan }, { route: "guest@example.com" });
    expect(route).toBeDefined();
    expect(route?.openInApp).toBeUndefined();
  });

  test("a button in the caller's footer note never reaches the mail", async () => {
    const mail = await mailWith(
      "mail-language:notify:passthrough",
      {
        mailFooterNote: {
          reason: "forged",
          openInApp: { label: "Open", url: "https://evil.test/x" },
        },
      },
      { linkFor: undefined },
    );
    expect(mail).toBeDefined();
    expect(JSON.stringify(mail?.data)).not.toContain("evil.test");
    expect(mail?.openInApp).toBeUndefined();
  });
});
