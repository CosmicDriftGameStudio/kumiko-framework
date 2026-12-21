// A notification marked `substitute` also reaches the substitute of an absent person: counted in
// the tenant's own calendar days, once per person, in the substitute's own language, never for
// security mails, and a failing absence lookup never stops the normal delivery.

import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { deleteRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { ConfigKeyHandle, ConfigKeyType, ConfigValue } from "@cosmicdrift/kumiko-types/config";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import {
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(793);
const CATALOG = "absence-probe:notify:deadline";
const NO_SUBSTITUTE = "absence-probe:notify:plain-notice";
const SECURITY = "absence-probe:notify:security";
const ADMINS_ONLY = "absence-probe:notify:admins-only";

type Mail = { to: string; title: string; data: Readonly<Record<string, unknown>> | undefined };
const mails: Mail[] = [];

const mailProbe = defineFeature("absence-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string, message): Promise<ChannelResult> => {
      mails.push({ to: address, title: message.title, data: message.data });
      return { status: "sent" };
    },
  });
});

const probe = defineFeature("absence-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines", de: "Fristen" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
      "delivery.category.admin-deadlines.label": { en: "Admin deadlines" },
      "delivery.category.admin-deadlines.hint": { en: "Deadlines for administrators." },
      "delivery.category.account.label": { en: "Account", de: "Konto" },
      "delivery.category.account.hint": { en: "Sign-in and security." },
    },
  });
  r.notification({
    name: "deadline",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
      substitute: true,
    },
    templates: { email: (data) => ({ title: String(data["title"]) }) },
  });
  r.notification({
    name: "plain-notice",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
    templates: { email: (data) => ({ title: String(data["title"]) }) },
  });
  r.notification({
    name: "admins-only",
    catalog: {
      kind: "notice",
      category: "admin-deadlines",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
      substitute: true,
      recipientRoles: ["TenantAdmin"],
    },
    templates: { email: (data) => ({ title: String(data["title"]) }) },
  });
  r.notification({
    name: "security",
    catalog: {
      kind: "security",
      category: "account",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
    templates: { email: (data) => ({ title: String(data["title"]) }) },
  });
});

async function zoneAccessor(qualifiedKey: string): Promise<string | number | boolean | undefined>;
async function zoneAccessor<T extends ConfigKeyType>(
  handle: ConfigKeyHandle<T>,
): Promise<ConfigValue<T> | undefined>;
async function zoneAccessor(key: string | ConfigKeyHandle): Promise<string | undefined> {
  if (key !== "tenant:config:timezone") return undefined;
  if (failZoneLookup) throw new Error("config store down");
  return tenantZone;
}

// Auckland is 13 hours ahead of UTC in December, so its calendar day differs from the UTC one.
let tenantZone: string | undefined = "Pacific/Auckland";
let failZoneLookup = false;
let stack: TestStack;
let service: DeliveryService;
let counter = 0;

const leader = () => createTestUser({ id: 7001, tenantId, roles: ["TenantAdmin"] });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      localeDe(),
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      mailProbe,
      probe,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        defaultLocale: "en",
        tenantConfigFor: () => zoneAccessor,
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
    deliveryAbsencesTable,
    deliveryAttemptsTable,
  });
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Hausverwaltung Berger" });
});

afterAll(async () => {
  setSystemTime();
  await stack.cleanup();
});

beforeEach(async () => {
  mails.length = 0;
  tenantZone = "Pacific/Auckland";
  failZoneLookup = false;
  setSystemTime(new Date("2026-12-20T12:00:00Z"));
  await deleteRows(
    stack.db,
    deliveryAbsencesTable,
    { tenantId },
    { projectionOnly: "test starts without absences" },
  );
});

async function member(displayName: string, locale = "de", roles = ["Member"]): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `absence-${counter}@example.com`,
    displayName,
    passwordHash: "x",
    emailVerified: true,
    locale,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  return id;
}

function enterAbsence(
  userId: string,
  substituteUserId: string,
  startsOn: string,
  endsOn: string,
  as = leader(),
) {
  return stack.http.write(
    DeliveryHandlers.createAbsence,
    { userId, substituteUserId, startsOn, endsOn },
    as,
  );
}

async function notify(type: string, to: string | string[], data: Record<string, unknown> = {}) {
  mails.length = 0;
  await service.notify(
    type,
    { to, data: { title: "Frist läuft ab", ...data }, immediate: true },
    createSystemUser(tenantId),
    tenantId,
  );
}

const mailsTo = (userId: string) => mails.filter((mail) => mail.to.startsWith(userId));

describe("the substitute gets the notification in the tenant's own calendar days", () => {
  test("first and last day count in the tenant's zone, not in UTC", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    expect((await enterAbsence(anna, ben, "2026-12-25", "2026-12-25")).status).toBe(200);

    // 23 Dec 12:00 UTC is already 24 Dec in Auckland: not started yet.
    setSystemTime(new Date("2026-12-23T12:00:00Z"));
    await notify(CATALOG, anna);
    expect(mailsTo(ben)).toHaveLength(0);

    // 24 Dec 12:00 UTC is 25 Dec 01:00 in Auckland: the first day, while UTC still says the 24th.
    setSystemTime(new Date("2026-12-24T12:00:00Z"));
    await notify(CATALOG, anna);
    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(1);
    expect(mailsTo(ben)[0]?.title).toBe("Vertretung für Anna Berger: Frist läuft ab");
    expect(mailsTo(anna)[0]?.title).toBe("Frist läuft ab");

    // 25 Dec 12:00 UTC is 26 Dec in Auckland: over by itself, nobody had to end it.
    setSystemTime(new Date("2026-12-25T12:00:00Z"));
    await notify(CATALOG, anna);
    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(0);
  });

  test("the attempt of the copy names the absent person", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await notify(CATALOG, anna);

    const attempts = await selectMany<{ recipientId: string; onBehalfOfUserId: string | null }>(
      stack.db,
      deliveryAttemptsTable,
      { tenantId, recipientId: [anna, ben] },
    );
    expect(attempts.find((row) => row.recipientId === ben)?.onBehalfOfUserId).toBe(anna);
    expect(attempts.find((row) => row.recipientId === anna)?.onBehalfOfUserId ?? null).toBeNull();
  });

  test("no chain: the substitute's own absence does not pass the copy on", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    const carl = await member("Carl Meier");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await enterAbsence(ben, carl, "2026-12-20", "2026-12-31");
    await notify(CATALOG, anna);

    expect(mailsTo(ben)).toHaveLength(1);
    expect(mailsTo(carl)).toHaveLength(0);
  });

  test("a substitute who is a recipient anyway gets one notification, their own", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await notify(CATALOG, [anna, ben]);

    expect(mailsTo(ben)).toHaveLength(1);
    expect(mailsTo(ben)[0]?.title).toBe("Frist läuft ab");
  });

  test("a substitute who left the tenant gets nothing", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { tenantId, userId: ben },
      { projectionOnly: "test: the substitute leaves the tenant" },
    );
    await notify(CATALOG, anna);

    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(0);
  });

  test("kinds without the substitute mark and security mails are never passed on", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");

    await notify(NO_SUBSTITUTE, anna);
    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(0);

    await notify(SECURITY, anna);
    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(0);
  });

  test("a role-restricted notification reaches only a substitute holding one of the roles", async () => {
    const anna = await member("Anna Berger", "de", ["TenantAdmin"]);
    const ben = await member("Ben Weber");
    const carl = await member("Carl Meier", "de", ["TenantAdmin"]);
    const dora = await member("Dora Lang", "de", ["TenantAdmin"]);
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await enterAbsence(dora, carl, "2026-12-20", "2026-12-31");

    await notify(ADMINS_ONLY, [anna, dora]);

    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(0);
    expect(mailsTo(carl)).toHaveLength(1);
  });

  test("the absent person's unsubscribe link never reaches the substitute", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await notify(CATALOG, anna, { unsubscribeUrl: "https://absent.test/unsubscribe?t=annas" });

    expect(mailsTo(ben)).toHaveLength(1);
    expect(JSON.stringify(mailsTo(ben)[0]?.data)).not.toContain("absent.test");
  });

  test("the copy carries the spoken prefix and the names, the original does not", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await notify(CATALOG, anna);

    expect(mailsTo(ben)[0]?.data?.["substituteSubjectPrefix"]).toBe("Vertretung für Anna Berger");
    expect(mailsTo(ben)[0]?.data?.["substituteNames"]).toBe("Anna Berger");
    expect(mailsTo(anna)[0]?.data?.["substituteSubjectPrefix"]).toBeUndefined();
  });

  test("a caller cannot set the substitute keys on a normal mail", async () => {
    const anna = await member("Anna Berger");
    await notify(CATALOG, anna, { substituteSubjectPrefix: "Fake", substituteNames: "Fake" });
    expect(mailsTo(anna)[0]?.data?.["substituteSubjectPrefix"]).toBeUndefined();
    expect(mailsTo(anna)[0]?.data?.["substituteNames"]).toBeUndefined();
  });

  test("line breaks in a name cannot split the subject line", async () => {
    const anna = await member("Anna\r\nBcc: spy@evil.test Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    await notify(CATALOG, anna);

    const prefix = String(mailsTo(ben)[0]?.data?.["substituteSubjectPrefix"]);
    expect(prefix).toBe("Vertretung für Anna Bcc: spy@evil.test Berger");
    expect(prefix).not.toMatch(/[\r\n]/);
  });

  test("ending an absence takes effect at once", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    const listed = await stack.http.queryOk<{ rows: { id: string }[] }>(
      DeliveryQueries.absences,
      {},
      leader(),
    );
    const id = listed.rows[0]?.id;
    expect(id).toBeDefined();
    const ended = await stack.http.write(DeliveryHandlers.endAbsence, { id }, leader());
    expect(ended.status).toBe(200);

    await notify(CATALOG, anna);
    expect(mailsTo(ben)).toHaveLength(0);
  });

  test("a failing absence lookup does not stop the normal delivery", async () => {
    const anna = await member("Anna Berger");
    const ben = await member("Ben Weber");
    await enterAbsence(anna, ben, "2026-12-20", "2026-12-31");
    failZoneLookup = true;
    await notify(CATALOG, anna);

    expect(mailsTo(anna)).toHaveLength(1);
    expect(mailsTo(ben)).toHaveLength(0);
  });
});
