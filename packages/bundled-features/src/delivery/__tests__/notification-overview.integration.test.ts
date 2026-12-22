// The settings overviews and the "all my administrations" write: what a person sees per category
// and tenant, what the owner sees of the team, and that a write never leaves the person's own
// memberships.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type {
  NotificationSettingsResult,
  SetPreferenceResult,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createChannelPushFeature, createInMemoryPushTransport } from "../../channel-push/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createJobsFeature } from "../../jobs/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { createDeliveryFeature } from "../feature.ts";
import {
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { upsertPreference } from "../upsert-preference.ts";
import type { TeamNotificationSettingsResult } from "../web/settings-types.ts";

const tenantA: TenantId = testTenantId(751);
const tenantB: TenantId = testTenantId(752);
const tenantC: TenantId = testTenantId(753);
const tenantD: TenantId = testTenantId(754);
const tenantE: TenantId = testTenantId(755);
const tenantF: TenantId = testTenantId(756);
const tenantG: TenantId = testTenantId(757);
const tenantH: TenantId = testTenantId(758);

const probe = defineFeature("ovw", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.updates.label": { en: "Updates" },
      "delivery.category.updates.hint": { en: "Deadlines and approvals." },
      "delivery.category.alerts.label": { en: "Alerts" },
      "delivery.category.alerts.hint": { en: "Things that need action." },
      "delivery.category.sirens.label": { en: "Sirens" },
      "delivery.category.sirens.hint": { en: "Wake me up." },
      "delivery.category.appalerts.label": { en: "App alerts" },
      "delivery.category.appalerts.hint": { en: "Only in the app." },
      "delivery.category.account.label": { en: "Account" },
      "delivery.category.account.hint": { en: "Sign-in and security." },
      "delivery.category.plan.label": { en: "Plan" },
      "delivery.category.plan.hint": { en: "Goes to administrators, always." },
      "delivery.category.mailed.label": { en: "Mailed" },
      "delivery.category.mailed.hint": { en: "Goes to an address." },
      "delivery.category.mixed.label": { en: "Mixed" },
      "delivery.category.mixed.hint": { en: "To members and to an address." },
      "delivery.category.ops.label": { en: "Operations" },
      "delivery.category.ops.hint": { en: "For the operator." },
      "delivery.category.digest.label": { en: "Digest" },
      "delivery.category.digest.hint": { en: "One mail a day." },
      "delivery.category.adminonly.label": { en: "Admin only" },
      "delivery.category.adminonly.hint": { en: "Goes to administrators." },
    },
  });
  r.notification({
    name: "updates-operator",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
      audience: "operator",
    },
  });
  r.notification({
    name: "notice-a",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "alarm-a",
    catalog: {
      kind: "alarm",
      category: "alerts",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "siren-a",
    catalog: {
      kind: "alarm",
      category: "sirens",
      channels: { inApp: "on", push: "on" },
      timeToLiveMinutes: 30,
      sound: true,
    },
  });
  r.notification({
    name: "inapp-only-a",
    catalog: {
      kind: "alarm",
      category: "appalerts",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "address-a",
    catalog: {
      kind: "notice",
      category: "mailed",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
      audience: "address",
    },
  });
  r.notification({
    name: "mixed-member-a",
    catalog: {
      kind: "notice",
      category: "mixed",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "mixed-address-a",
    catalog: {
      kind: "notice",
      category: "mixed",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
      audience: "address",
    },
  });
  r.notification({
    name: "admin-notice-a",
    catalog: {
      kind: "notice",
      category: "adminonly",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      recipientRoles: ["TenantAdmin"],
    },
  });
  r.notification({
    name: "digest-a",
    catalog: {
      kind: "notice",
      category: "digest",
      channels: { email: "off" },
      timeToLiveMinutes: 60,
      recipientRoles: ["DigestReader"],
    },
  });
  r.notification({
    name: "operator-a",
    catalog: {
      kind: "notice",
      category: "ops",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
      audience: "operator",
    },
  });
  r.notification({
    name: "plan-a",
    catalog: {
      kind: "security",
      category: "plan",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
      recipientRoles: ["TenantAdmin"],
    },
  });
  r.notification({
    name: "security-a",
    catalog: {
      kind: "security",
      category: "account",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

let stack: TestStack;
let counter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createChannelEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => null,
      }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createJobsFeature(),
      createChannelPushFeature({ transport: createInMemoryPushTransport() }),
      probe,
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    inAppMessagesTable,
  });
  for (const [id, key, name] of [
    [tenantA, "berger", "Hausverwaltung Berger"],
    [tenantB, "nord", "WEG-Verwaltung Nord"],
    [tenantC, "fremd", "Fremde GmbH"],
    [tenantD, "olga", "Olgas Verwaltung"],
    [tenantE, "gross", "Grosse Verwaltung"],
    [tenantF, "geist", "Geister GmbH"],
    [tenantG, "alt", "Alte Verwaltung"],
    [tenantH, "folge", "Verwaltung Folge"],
  ] as const) {
    await seedTenant(stack.db, { id, key, name });
  }
});

afterAll(async () => {
  await stack.cleanup();
});

async function person(displayName: string, memberOf: readonly TenantId[], roles = ["Member"]) {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `overview-${counter}@example.com`,
    displayName,
    passwordHash: "x",
    emailVerified: true,
  });
  for (const tenantId of memberOf) {
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  }
  return id;
}

type Mode = "immediate" | "when-unread" | "never";
const asUser = (id: string, tenantId: TenantId, roles: string[] = ["Member"]) =>
  createTestUser({ id, tenantId, roles });

const setPolicy = (
  actor: ReturnType<typeof asUser>,
  category: string,
  mode: Mode,
  locked: boolean,
) =>
  stack.http.writeOk(
    "delivery:write:set-policy",
    { category, channel: "email", mode, locked },
    actor,
  );

const setOwn = (
  actor: ReturnType<typeof asUser>,
  notificationType: string,
  mode: Mode | "default",
  extra: Record<string, unknown> = {},
) =>
  stack.http.writeOk<SetPreferenceResult>(
    "delivery:write:set-preference",
    { notificationType, channel: "email", mode, ...extra },
    actor,
  );

const overview = (actor: ReturnType<typeof asUser>) =>
  stack.http.queryOk<NotificationSettingsResult>("delivery:query:notification-settings", {}, actor);

const teamOverview = (actor: ReturnType<typeof asUser>) =>
  stack.http.queryOk<TeamNotificationSettingsResult>(
    "delivery:query:team-notification-settings",
    {},
    actor,
  );

async function categoryRowsOf(userId: string, tenantId: TenantId) {
  return selectMany<{ notificationType: string; mode?: string; enabled: boolean }>(
    stack.db,
    notificationPreferencesTable,
    { userId, tenantId },
  );
}

describe("own overview across administrations", () => {
  test("lists each own tenant by name with the category's own and effective value, and the lock with the setter's name", async () => {
    const thomas = await person("Thomas Berger", [tenantA], ["TenantAdmin"]);
    const anna = await person("Anna Keller", [tenantA, tenantB]);
    await setPolicy(asUser(thomas, tenantA, ["TenantAdmin"]), "updates", "immediate", true);

    const result = await overview(asUser(anna, tenantA));

    expect(result.currentTenantId).toBe(tenantA);
    expect(result.tenants.map((t) => t.tenantName)).toEqual([
      "Hausverwaltung Berger",
      "WEG-Verwaltung Nord",
    ]);
    const updates = result.categories.find((c) => c.category === "updates");
    expect(updates?.kind).toBe("notice");
    expect(updates?.labelKey).toBe("delivery.category.updates.label");
    expect(updates?.whenUnreadChannels).toContain("email");
    const emailIn = (tenantId: TenantId) =>
      updates?.perTenant
        .find((t) => t.tenantId === tenantId)
        ?.channels.find((c) => c.channel === "email");
    expect(emailIn(tenantA)).toMatchObject({
      own: null,
      effective: "immediate",
      locked: true,
      lockedBy: { kind: "person", displayName: "Thomas Berger" },
    });
    expect(emailIn(tenantB)).toMatchObject({ own: null, locked: false, lockedBy: null });
  });

  test("the person who fixed the team default is told so on their own page, others still see the name", async () => {
    const thomas = await person("Thomas Berger", [tenantA], ["TenantAdmin"]);
    const anna = await person("Anna Keller", [tenantA]);
    await setPolicy(asUser(thomas, tenantA, ["TenantAdmin"]), "updates", "immediate", true);

    const emailOf = async (user: string, roles: string[]) => {
      const result = await overview(asUser(user, tenantA, roles));
      return result.categories
        .find((c) => c.category === "updates")
        ?.perTenant.find((t) => t.tenantId === tenantA)
        ?.channels.find((c) => c.channel === "email");
    };
    expect(await emailOf(thomas, ["TenantAdmin"])).toMatchObject({ lockedByYou: true });
    expect(await emailOf(anna, ["Member"])).toMatchObject({
      lockedByYou: false,
      lockedBy: { kind: "person", displayName: "Thomas Berger" },
    });

    await updateRows(
      stack.db,
      tenantMembershipsTable,
      { roles: JSON.stringify(["Member"]) },
      { tenantId: tenantA, userId: thomas },
      { projectionOnly: "the setter has lost the admin role" },
    );
    expect(await emailOf(thomas, ["Member"])).toMatchObject({
      lockedByYou: false,
      lockedBy: { kind: "removed" },
    });
  });

  test("taking the own choice back follows the team default again, in every administration", async () => {
    const thomas = await person("Thomas Vorgabe", [tenantA], ["TenantAdmin"]);
    const anna = await person("Anna Vorgabe", [tenantA, tenantB]);
    const asAnna = asUser(anna, tenantA);
    const everywhere = { scope: "all-memberships" };
    await setPolicy(asUser(thomas, tenantA, ["TenantAdmin"]), "updates", "when-unread", true);
    const emailStates = async () =>
      (await overview(asAnna)).categories
        .find((c) => c.category === "updates")
        ?.perTenant.map((t) => t.channels.find((c) => c.channel === "email"));

    await setOwn(asAnna, "category:updates", "immediate", everywhere);
    expect((await emailStates())?.map((s) => [s?.own, s?.hasOwnChoice])).toEqual([
      ["immediate", true],
      ["immediate", true],
    ]);

    const result = await setOwn(asAnna, "category:updates", "default", everywhere);
    expect(result.results?.map((entry) => entry.status)).toEqual(["written", "written"]);
    expect((await emailStates())?.map((s) => [s?.own, s?.hasOwnChoice])).toEqual([
      [null, false],
      [null, false],
    ]);
    expect((await emailStates())?.[0]?.effective).toBe("when-unread");
  });

  test("a category says whether it rings: with a sound notification yes, without no", async () => {
    const anna = await person("Anna Klingel", [tenantA]);
    const result = await overview(asUser(anna, tenantA));
    expect(result.categories.find((c) => c.category === "sirens")?.rings).toBe(true);
    expect(result.categories.find((c) => c.category === "alerts")?.rings).toBe(false);
  });

  test("a category that exists only in the app offers nothing to choose and stays out of the list", async () => {
    const anna = await person("Anna App", [tenantA]);
    const result = await overview(asUser(anna, tenantA));
    expect(result.categories.map((c) => c.category)).not.toContain("appalerts");
    expect(result.categories.map((c) => c.category)).toContain("alerts");
  });

  test("security categories come as their own group and not as adjustable categories", async () => {
    const anna = await person("Anna Zwei", [tenantA]);
    const result = await overview(asUser(anna, tenantA));
    expect(result.always.map((c) => c.category)).toEqual(["account"]);
    expect(result.categories.map((c) => c.category)).not.toContain("account");
  });

  test("a security category for some roles is listed only for members holding one, in any administration", async () => {
    const admin = await person("Anna Plan", [tenantA], ["TenantAdmin"]);
    const result = await overview(asUser(admin, tenantA, ["TenantAdmin"]));
    expect(result.always.map((c) => c.category).sort()).toEqual(["account", "plan"]);

    const both = await person("Anna Beides", [tenantA]);
    await seedTenantMembership(stack.db, {
      userId: both,
      tenantId: tenantB,
      roles: ["TenantAdmin"],
    });
    const fromMemberSide = await overview(asUser(both, tenantA));
    expect(fromMemberSide.always.map((c) => c.category).sort()).toEqual(["account", "plan"]);
  });

  test("a setter without a person behind it is reported as removed, never with a name", async () => {
    const ghostAdmin = asUser("00000000-0000-4000-8000-00000000dead", tenantF, ["TenantAdmin"]);
    await setPolicy(ghostAdmin, "alerts", "immediate", true);
    const anna = await person("Anna Drei", [tenantF]);
    const result = await overview(asUser(anna, tenantF));
    const alerts = result.categories.find((c) => c.category === "alerts");
    const state = alerts?.perTenant[0]?.channels.find((c) => c.channel === "email");
    expect(state).toMatchObject({ locked: true, lockedBy: { kind: "removed" } });
  });
});

describe("setPreference for all memberships", () => {
  test("a mode offered for a topic that also mails an address can be saved, in each administration", async () => {
    const anna = asUser(await person("Anna Gemischt", [tenantA, tenantB]), tenantA);
    const mixed = (await overview(anna)).categories.find((c) => c.category === "mixed");
    expect(mixed?.whenUnreadChannels).toContain("email");
    const result = await setOwn(anna, "category:mixed", "when-unread", {
      scope: "all-memberships",
    });
    expect(result.results?.map((entry) => entry.status)).toEqual(["written", "written"]);
  });

  test("writes each own tenant on its own, skips the one with a stronger locked default and names who set it", async () => {
    const thomas = await person("Thomas Berger 2", [tenantA], ["TenantAdmin"]);
    const anna = await person("Anna Vier", [tenantA, tenantB]);
    const dora = await person("Dora Fremd", [tenantC]);
    await setPolicy(asUser(thomas, tenantA, ["TenantAdmin"]), "updates", "immediate", true);

    const result = await setOwn(asUser(anna, tenantA), "category:updates", "never", {
      scope: "all-memberships",
    });

    expect(result.results).toHaveLength(2);
    const byTenant = new Map(result.results?.map((entry) => [entry.tenantId, entry]));
    expect(byTenant.get(tenantA)).toMatchObject({
      status: "locked",
      lockedBy: { kind: "person", displayName: "Thomas Berger 2" },
    });
    expect(byTenant.get(tenantB)?.status).toBe("written");
    expect(await categoryRowsOf(anna, tenantA)).toHaveLength(0);
    expect(await categoryRowsOf(anna, tenantB)).toHaveLength(1);
    expect(await categoryRowsOf(dora, tenantC)).toHaveLength(0);

    const after = await overview(asUser(anna, tenantA));
    const updates = after.categories.find((c) => c.category === "updates");
    const modes = updates?.perTenant.map(
      (t) => t.channels.find((c) => c.channel === "email")?.own ?? null,
    );
    expect(modes).toEqual([null, "never"]);
  });

  test("a tenant id in the input is no way into a foreign tenant", async () => {
    const anna = await person("Anna Fuenf", [tenantA, tenantB]);
    const result = await setOwn(asUser(anna, tenantA), "category:alerts", "never", {
      scope: "all-memberships",
      tenantId: tenantC,
      memberships: [tenantC],
    });
    expect(result.results?.map((entry) => entry.tenantId).sort()).toEqual([tenantA, tenantB]);
    expect(
      await selectMany(stack.db, notificationPreferencesTable, { tenantId: tenantC }),
    ).toHaveLength(0);
  });

  test("tenantIds narrows to the chosen own tenants and writes nothing in the current one when it is not chosen", async () => {
    const anna = await person("Anna Sieben", [tenantA, tenantB]);
    const result = await setOwn(asUser(anna, tenantA), "category:alerts", "never", {
      scope: "all-memberships",
      tenantIds: [tenantB],
    });
    expect(result.results?.map((entry) => entry.tenantId)).toEqual([tenantB]);
    expect(await categoryRowsOf(anna, tenantA)).toHaveLength(0);
    expect(await categoryRowsOf(anna, tenantB)).toHaveLength(1);
  });

  test("a foreign tenant id in tenantIds has no effect and is not in the results", async () => {
    const anna = await person("Anna Acht", [tenantA, tenantB]);
    const result = await setOwn(asUser(anna, tenantA), "category:alerts", "never", {
      scope: "all-memberships",
      tenantIds: [tenantA, tenantC],
    });
    expect(result.results?.map((entry) => entry.tenantId)).toEqual([tenantA]);
    expect(await categoryRowsOf(anna, tenantB)).toHaveLength(0);
    expect(
      await selectMany(stack.db, notificationPreferencesTable, { tenantId: tenantC }),
    ).toHaveLength(0);
  });

  test("tenantIds together with the scope current is refused", async () => {
    const anna = await person("Anna Neun", [tenantA, tenantB]);
    const refused = await stack.http.write(
      "delivery:write:set-preference",
      {
        notificationType: "category:alerts",
        channel: "email",
        mode: "never",
        scope: "current",
        tenantIds: [tenantB],
      },
      asUser(anna, tenantA),
    );
    expect(refused.ok).toBe(false);
    expect(await categoryRowsOf(anna, tenantA)).toHaveLength(0);
    expect(await categoryRowsOf(anna, tenantB)).toHaveLength(0);
  });

  test("switching the whole topic on wins over an earlier opt-out from one of its notifications", async () => {
    const anna = await person("Anna Zehn", [tenantB]);
    const user = asUser(anna, tenantB);
    await setOwn(user, "ovw:notify:notice-a", "never");
    await setOwn(user, "category:updates", "immediate");

    const settings = await stack.http.queryOk<NotificationSettingsResult>(
      "delivery:query:notification-settings",
      {},
      user,
    );
    const updates = settings.categories.find((entry) => entry.category === "updates");
    const mail = updates?.perTenant[0]?.channels.find((entry) => entry.channel === "email");
    expect(mail?.effective).toBe("immediate");
  });

  test("a SystemAdmin sees the system tenant among the places and can switch a topic off there", async () => {
    const { id } = await seedUser(stack.db, {
      email: "overview-operator@example.com",
      displayName: "Olli Operator",
      passwordHash: "x",
      emailVerified: true,
      roles: ["SystemAdmin"],
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantA, roles: ["Member"] });
    const user = asUser(id, tenantA);

    const settings = await overview(user);
    expect(settings.tenants.map((tenant) => tenant.tenantId)).toContain(SYSTEM_TENANT_ID);
    const systemTenant = settings.tenants.find((tenant) => tenant.tenantId === SYSTEM_TENANT_ID);
    expect(systemTenant?.tenantName).toBe("Platform");

    const result = await setOwn(user, "category:alerts", "never", { scope: "all-memberships" });
    expect(result.results?.map((entry) => entry.tenantId)).toContain(SYSTEM_TENANT_ID);
    expect(await categoryRowsOf(id, SYSTEM_TENANT_ID)).toHaveLength(1);
  });

  test("a category for an address has no switch, an operator category only for a SystemAdmin", async () => {
    const anna = await person("Anna Adresse", [tenantA]);
    const member = await overview(asUser(anna, tenantA));
    expect(member.categories.map((c) => c.category)).not.toContain("mailed");
    expect(member.categories.map((c) => c.category)).not.toContain("ops");
    const operator = await overview(asUser(anna, tenantA, ["Member", "SystemAdmin"]));
    expect(operator.categories.map((c) => c.category)).toContain("ops");
    expect(operator.categories.map((c) => c.category)).not.toContain("mailed");
  });

  test("a SystemAdmin sees the team's lock although the topic's first notification is for operators", async () => {
    const thomas = await person("Thomas Reihenfolge", [tenantH], ["TenantAdmin"]);
    const olga = await person("Olga Reihenfolge", [tenantH]);
    await setPolicy(asUser(thomas, tenantH, ["TenantAdmin"]), "updates", "when-unread", true);
    const seen = await overview(asUser(olga, tenantH, ["Member", "SystemAdmin"]));
    const email = seen.categories
      .find((c) => c.category === "updates")
      ?.perTenant[0]?.channels.find((c) => c.channel === "email");
    expect(email).toMatchObject({ locked: true, teamDefault: "when-unread" });
    expect(seen.appHasInbox).toBe(true);
  });

  test("writing a choice for a category without a switch is refused like an unknown one", async () => {
    const anna = await person("Anna Ohne Schalter", [tenantA]);
    const body = (category: string) => ({
      notificationType: `category:${category}`,
      channel: "email",
      mode: "never",
    });
    for (const category of ["mailed", "ops"]) {
      const refused = await stack.http.write(
        "delivery:write:set-preference",
        body(category),
        asUser(anna, tenantA),
      );
      expect(refused.ok).toBe(false);
    }
    const allowed = await stack.http.write(
      "delivery:write:set-preference",
      body("ops"),
      asUser(anna, tenantA, ["Member", "SystemAdmin"]),
    );
    expect(allowed.ok).toBe(true);
  });

  test("the default scope writes the current tenant only", async () => {
    const anna = await person("Anna Sechs", [tenantA, tenantB]);
    const result = await setOwn(asUser(anna, tenantB), "category:alerts", "when-unread");
    expect(result.results).toBeUndefined();
    expect(await categoryRowsOf(anna, tenantB)).toHaveLength(1);
    expect(await categoryRowsOf(anna, tenantA)).toHaveLength(0);
  });
});

describe("team overview", () => {
  test("lists neither an address category nor an operator category", async () => {
    const owner = await person("Olga Ohne Adresse", [tenantA], ["TenantAdmin"]);
    const result = await teamOverview(asUser(owner, tenantA, ["TenantAdmin"]));
    expect(result.categories.map((c) => c.category)).not.toContain("mailed");
    expect(result.categories.map((c) => c.category)).not.toContain("ops");
    const refused = await stack.http.write(
      "delivery:write:set-policy",
      { category: "mailed", channel: "email", mode: "never", locked: false },
      asUser(owner, tenantA, ["TenantAdmin"]),
    );
    expect(refused.ok).toBe(false);
  });

  test("a member is refused", async () => {
    const member = await person("Mitglied", [tenantA]);
    const error = await stack.http.queryErr(
      "delivery:query:team-notification-settings",
      {},
      asUser(member, tenantA),
    );
    expect(error.httpStatus).toBe(403);
  });

  test("shows the owner the member count and who chose something else, from the own tenant only", async () => {
    const owner = await person("Olga Owner", [tenantD], ["TenantAdmin"]);
    const carl = await person("Carl Eigen", [tenantD]);
    const both = await person("Beide", [tenantD, tenantB]);
    await setPolicy(asUser(owner, tenantD, ["TenantAdmin"]), "alerts", "when-unread", false);
    await setOwn(asUser(carl, tenantD), "category:alerts", "immediate");
    await setOwn(asUser(both, tenantB), "category:alerts", "never");

    const result = await teamOverview(asUser(owner, tenantD, ["TenantAdmin"]));

    expect(result.tenantId).toBe(tenantD);
    expect(result.memberCount).toBe(3);
    expect(result.tenantName).toBe("Olgas Verwaltung");
    const alerts = result.categories.find((c) => c.category === "alerts");
    // the catalog default, independent of the team default just set
    expect(alerts?.defaultMode).toBe("immediate");
    expect(alerts?.policy).toMatchObject({
      mode: "when-unread",
      locked: false,
      setBy: { kind: "person", displayName: "Olga Owner" },
    });
    expect(alerts?.deviating.total).toBe(1);
    expect(alerts?.deviating.people).toEqual([
      { userId: carl, displayName: "Carl Eigen", ownMode: "immediate", effectiveMode: "immediate" },
    ]);
  });

  test("counts a mail switched off before the categories existed as the person's own choice", async () => {
    const owner = await person("Olga Alt", [tenantG], ["TenantAdmin"]);
    const veteran = await person("Vera Alt", [tenantG]);
    await setOwn(asUser(veteran, tenantG), "ovw:notify:alarm-a", "never");

    const result = await teamOverview(asUser(owner, tenantG, ["TenantAdmin"]));

    const alerts = result.categories.find((c) => c.category === "alerts");
    expect(alerts?.deviating.total).toBe(1);
    expect(alerts?.deviating.people).toEqual([
      { userId: veteran, displayName: "Vera Alt", ownMode: "never", effectiveMode: "never" },
    ]);
  });

  test("under a fixed default only the stronger choices count", async () => {
    const owner = await person("Olga Fest", [tenantG], ["TenantAdmin"]);
    const weaker = await person("Wim Weniger", [tenantG]);
    const stronger = await person("Mara Mehr", [tenantG]);
    await setOwn(asUser(weaker, tenantG), "category:alerts", "never");
    await setOwn(asUser(stronger, tenantG), "category:alerts", "immediate");
    await setPolicy(asUser(owner, tenantG, ["TenantAdmin"]), "alerts", "when-unread", true);

    const result = await teamOverview(asUser(owner, tenantG, ["TenantAdmin"]));

    const alerts = result.categories.find((c) => c.category === "alerts");
    expect(alerts?.deviating).toEqual({
      total: 1,
      people: [
        {
          userId: stronger,
          displayName: "Mara Mehr",
          ownMode: "immediate",
          effectiveMode: "immediate",
        },
      ],
    });
  });

  test("marks only a category that is a plain mail switch on the own page as a switch", async () => {
    const owner = await person("Olga Schalter", [tenantG], ["TenantAdmin"]);
    const result = await teamOverview(asUser(owner, tenantG, ["TenantAdmin"]));
    const plainSwitchOf = (category: string) =>
      result.categories.find((c) => c.category === category)?.plainSwitch;
    expect(plainSwitchOf("digest")).toBe(true);
    expect(plainSwitchOf("updates")).toBe(false);
  });

  test("a plain switch stored as collected counts as on, only switched off deviates", async () => {
    const owner = await person("Olga Sammel", [tenantH], ["TenantAdmin"]);
    const collector = await person("Sam Sammelt", [tenantH], ["Member", "DigestReader"]);
    const refuser = await person("Nina Nie", [tenantH], ["Member", "DigestReader"]);
    const stored = await upsertPreference(
      createTenantDb({ db: stack.db, tenantId: tenantH }),
      asUser(collector, tenantH),
      {
        tenantId: tenantH,
        userId: collector,
        notificationType: "category:digest",
        channel: "email",
        enabled: true,
        collected: true,
      },
    );
    expect(stored.isSuccess).toBe(true);
    await setOwn(asUser(refuser, tenantH), "category:digest", "never");
    await setPolicy(asUser(owner, tenantH, ["TenantAdmin"]), "digest", "immediate", false);

    const result = await teamOverview(asUser(owner, tenantH, ["TenantAdmin"]));

    const digest = result.categories.find((c) => c.category === "digest");
    expect(digest?.deviating.total).toBe(1);
    expect(digest?.deviating.people.map((p) => p.userId)).toEqual([refuser]);
  });

  test("the team list names only categories that have a mail channel", async () => {
    const owner = await person("Olga Drei", [tenantD], ["TenantAdmin"]);
    const result = await teamOverview(asUser(owner, tenantD, ["TenantAdmin"]));
    expect(result.categories.map((c) => c.category)).not.toContain("appalerts");
    expect(result.categories.map((c) => c.category)).toContain("alerts");
  });

  test("names at most 100 people and still reports the total", async () => {
    const owner = await person("Olga Zwei", [tenantE], ["TenantAdmin"]);
    for (let index = 0; index < 103; index += 1) {
      const member = await person(`Mitglied ${index}`, [tenantE]);
      await setOwn(asUser(member, tenantE), "category:alerts", "never");
    }
    const result = await teamOverview(asUser(owner, tenantE, ["TenantAdmin"]));
    const alerts = result.categories.find((c) => c.category === "alerts");
    expect(alerts?.deviating.total).toBe(103);
    expect(alerts?.deviating.people).toHaveLength(100);
  });
});

describe("categories limited to some roles", () => {
  test("shows a category only in the administrations where the membership has a matching role", async () => {
    const { id } = await seedUser(stack.db, {
      email: "roles-mixed@example.com",
      displayName: "Rolf Gemischt",
      passwordHash: "x",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantA, roles: ["TenantAdmin"] });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantB, roles: ["Member"] });

    const result = await overview(asUser(id, tenantA, ["TenantAdmin"]));

    const adminOnly = result.categories.find((c) => c.category === "adminonly");
    expect(adminOnly?.perTenant.map((t) => t.tenantId)).toEqual([tenantA]);
    const open = result.categories.find((c) => c.category === "alerts");
    expect(open?.perTenant.map((t) => t.tenantId).sort()).toEqual([tenantA, tenantB].sort());
  });

  test("a member without a matching role anywhere does not see the category, but still the open ones", async () => {
    const seller = await person("Vera Verkauf", [tenantD]);

    const result = await overview(asUser(seller, tenantD));

    const names = result.categories.map((c) => c.category);
    expect(names).not.toContain("adminonly");
    expect(names).toContain("alerts");
  });

  test("the answer carries the list of administrations with a blocked address, empty when none", async () => {
    const result = await overview(asUser(await person("Bea Blocker", [tenantD]), tenantD));
    expect(result.emailBlockedTenantIds).toEqual([]);
  });

  test("the roles of the current session do not count for another administration", async () => {
    const { id } = await seedUser(stack.db, {
      email: "roles-session@example.com",
      displayName: "Sven Sitzung",
      passwordHash: "x",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantE, roles: ["Member"] });
    await seedTenantMembership(stack.db, { userId: id, tenantId: tenantF, roles: ["TenantAdmin"] });

    const result = await overview(asUser(id, tenantE, ["TenantAdmin"]));

    const adminOnly = result.categories.find((c) => c.category === "adminonly");
    expect(adminOnly?.perTenant.map((t) => t.tenantId)).toEqual([tenantF]);
  });
});
