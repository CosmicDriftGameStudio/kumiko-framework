// The unsubscribe link of a catalog notification across a person's administrations: the page says
// where it works and where it does not, a locked default is never answered with "done", and
// opening the page changes nothing.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { deleteRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_UNSUBSCRIBE_PATH } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import {
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createUnsubscribeRoutes } from "../unsubscribe.ts";
import { signResubscribeToken, signUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { DeliveryQueries } from "../web/public-names.ts";

const SECRET = "unsubscribe-secret-for-the-catalog-test-0123456789";
const tenantA: TenantId = testTenantId(761);
const tenantB: TenantId = testTenantId(762);
const tenantC: TenantId = testTenantId(763);

const NOTICE = "unsub-cat:notify:deadline";
const REMINDER = "unsub-cat:notify:deadline-reminder";
const PLAIN = "unsub-cat:notify:plain";
const SECURITY = "unsub-cat:notify:sign-in";
const OPERATOR = "unsub-cat:notify:outage-operator";
const probe = defineFeature("unsub-cat", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
      "delivery.category.outages.label": { en: "Outages" },
      "delivery.category.outages.hint": { en: "When something is down." },
      "delivery.category.account.label": { en: "Account" },
      "delivery.category.account.hint": { en: "Sign-in and security." },
    },
  });
  // The operator entry first on purpose: the team's lock must not depend on the order.
  r.notification({
    name: "outage-operator",
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "outages",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
      audience: "operator",
    },
  });
  r.notification({
    name: "outage",
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "outages",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "deadline",
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", push: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "deadline-reminder",
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({ name: "plain", unsubscribe: true });
  r.notification({
    name: "sign-in",
    catalog: {
      kind: "security",
      category: "account",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

// Postgres rejects the write of one tenant for real (a trigger raises), so the "one tenant fails"
// case runs against an actual SQL error and not a stubbed answer.
const DB_NAME = `kumiko_test_unsubcat_${Date.now().toString(36)}`;
const baseUrl = process.env["TEST_DATABASE_URL"];
if (!baseUrl) throw new Error("Missing required env var: TEST_DATABASE_URL");
const rawSql = new Bun.SQL(baseUrl.replace(/\/[^/]+$/, `/${DB_NAME}`), { max: 1 });

let stack: TestStack;
let counter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    dbName: DB_NAME,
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
      probe,
    ],
    extraRoutes: [...createUnsubscribeRoutes({ secret: SECRET })],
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
  ] as const) {
    await seedTenant(stack.db, { id, key, name });
  }
});

afterAll(async () => {
  await rawSql.close();
  await stack.cleanup();
});

async function person(displayName: string, memberOf: readonly TenantId[], roles = ["Member"]) {
  counter += 1;
  const email = `anna${counter}@hv-berger.example`;
  const { id } = await seedUser(stack.db, {
    email,
    displayName,
    passwordHash: "x",
    emailVerified: true,
  });
  for (const tenantId of memberOf) {
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  }
  return { id, email };
}

const lockMail = async (
  adminId: string,
  tenantId: TenantId,
  locked: boolean,
  category = "deadlines",
) =>
  stack.http.writeOk(
    "delivery:write:set-policy",
    { category, channel: "email", mode: "immediate", locked },
    createTestUser({ id: adminId, tenantId, roles: ["TenantAdmin"] }),
  );

const tokenFor = (userId: string, tenantId: TenantId, notificationType = NOTICE) =>
  signUnsubscribeToken({ userId, tenantId, notificationType, channel: "email" }, SECRET);

const openPage = async (token: string) =>
  stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`);

const confirmForm = (token: string) =>
  stack.app.request(DELIVERY_UNSUBSCRIBE_PATH, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `token=${encodeURIComponent(token)}`,
  });

const oneClick = (token: string) =>
  stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "List-Unsubscribe=One-Click",
  });

type PrefRow = { notificationType: string; enabled: boolean; onlyUnread?: boolean };

const prefRows = (userId: string, tenantId: TenantId) =>
  selectMany<PrefRow>(stack.db, notificationPreferencesTable, { userId, tenantId });

const LOCKED_OTHER_SENTENCE =
  "In another workspace these emails keep coming. That was set there for everyone.";
const WORKS_ELSEWHERE_SENTENCE = "From your other workspaces you will no longer get them.";
const WORKS_ELSEWHERE_DONE_SENTENCE = "From your other workspaces they no longer come.";
const MIXED_ELSEWHERE_SENTENCE =
  "In some of your other workspaces you will no longer get them; in others they keep coming because that was set there for everyone.";
const MIXED_ELSEWHERE_DONE_SENTENCE =
  "In some of your other workspaces they no longer come; in others they keep coming because that was set there for everyone.";
// The probe category may use app and phone, but this app mounts no push channel.
const APP_ONLY_SENTENCE = "In the app everything stays as before.";
const LOCKED_HERE_SENTENCE =
  "From this workspace these emails keep coming. That was set here for everyone.";

// Thomas locks the mail in tenant A; Anna belongs to A and B and has an unrelated third tenant C.
async function scenario() {
  const thomas = await person("Thomas Berger", [tenantA], ["TenantAdmin"]);
  const anna = await person("Anna Keller", [tenantA, tenantB]);
  await lockMail(thomas.id, tenantA, true);
  return { thomas, anna };
}

test("a channel the app has not mounted gets no switch, whatever the catalog allows", async () => {
  const anna = await person("Anna Ohne Handy", [tenantA]);
  const settings = await stack.http.queryOk<NotificationSettingsResult>(
    "delivery:query:notification-settings",
    {},
    createTestUser({ id: anna.id, tenantId: tenantA, roles: ["Member"] }),
  );
  const deadlines = settings.categories.find((c) => c.category === "deadlines");
  expect(deadlines?.channels).toEqual(["inApp", "email"]);
  expect(deadlines?.perTenant[0]?.channels.map((c) => c.channel)).toEqual(["inApp", "email"]);
});

describe("the page names where the link works and where not", () => {
  test("opening it writes nothing, says the mails stop where they can and keep coming elsewhere, without naming a workspace or person, and shows the address masked", async () => {
    const { anna } = await scenario();

    const res = await openPage(await tokenFor(anna.id, tenantA));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toContain(WORKS_ELSEWHERE_SENTENCE);
    expect(html).toContain(APP_ONLY_SENTENCE);
    expect(html).not.toContain("on your phone");
    expect(html.indexOf(LOCKED_HERE_SENTENCE)).toBeLessThan(html.indexOf(WORKS_ELSEWHERE_SENTENCE));
    expect(html).not.toContain("You will no longer get these emails");
    expect(html.split(LOCKED_HERE_SENTENCE)).toHaveLength(2);
    expect(html).not.toContain(LOCKED_OTHER_SENTENCE);
    expect(html).not.toContain("WEG-Verwaltung Nord");
    expect(html).not.toContain("Hausverwaltung Berger");
    expect(html).not.toContain("Thomas Berger");
    expect(html).toContain(`${anna.email.charAt(0)}\u2022\u2022\u2022@hv-berger.example`);
    expect(html).not.toContain(anna.email);
    expect(await prefRows(anna.id, tenantA)).toHaveLength(0);
    expect(await prefRows(anna.id, tenantB)).toHaveLength(0);
  });

  test("confirming switches off B only, A stays untouched, and the page repeats the split", async () => {
    const { anna } = await scenario();
    const dora = await person("Dora Fremd", [tenantC]);

    const res = await confirmForm(await tokenFor(anna.id, tenantA));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toContain(WORKS_ELSEWHERE_DONE_SENTENCE);
    expect(html.indexOf(LOCKED_HERE_SENTENCE)).toBeLessThan(
      html.indexOf(WORKS_ELSEWHERE_DONE_SENTENCE),
    );
    expect(html).not.toContain("You will no longer get these emails");
    expect(html.split(LOCKED_HERE_SENTENCE)).toHaveLength(2);
    expect(html).not.toContain(LOCKED_OTHER_SENTENCE);
    expect(html).not.toContain("WEG-Verwaltung Nord");
    expect(html).not.toContain("Hausverwaltung Berger");
    expect(html).not.toContain("Thomas Berger");
    expect(await prefRows(anna.id, tenantB)).toHaveLength(1);
    expect(await prefRows(anna.id, tenantA)).toHaveLength(0);
    expect(await prefRows(dora.id, tenantC)).toHaveLength(0);
  });

  test("a link from a workspace that is not locked names only the locked other one", async () => {
    const { anna } = await scenario();
    const token = await tokenFor(anna.id, tenantB);

    for (const html of [
      await (await openPage(token)).text(),
      await (await confirmForm(token)).text(),
    ]) {
      expect(html.split(LOCKED_OTHER_SENTENCE)).toHaveLength(2);
      expect(html).not.toContain(LOCKED_HERE_SENTENCE);
      expect(html).not.toContain("From your other workspaces");
    }
  });

  test("locked here and in a second other workspace but free in a third gets one sentence for the others", async () => {
    const { anna } = await scenario();
    const clara = await person("Clara Fremd", [tenantC], ["TenantAdmin"]);
    await seedTenantMembership(stack.db, { userId: anna.id, tenantId: tenantC, roles: ["Member"] });
    await lockMail(clara.id, tenantC, true);
    try {
      const token = await tokenFor(anna.id, tenantA);
      const open = await (await openPage(token)).text();
      const done = await (await confirmForm(token)).text();

      for (const [html, sentence] of [
        [open, MIXED_ELSEWHERE_SENTENCE],
        [done, MIXED_ELSEWHERE_DONE_SENTENCE],
      ] as const) {
        expect(html.split(LOCKED_HERE_SENTENCE)).toHaveLength(2);
        expect(html.split(sentence)).toHaveLength(2);
        expect(html.indexOf(LOCKED_HERE_SENTENCE)).toBeLessThan(html.indexOf(sentence));
        expect(html).not.toContain("From your other workspaces");
        expect(html).not.toContain(LOCKED_OTHER_SENTENCE);
      }
      expect(await prefRows(anna.id, tenantB)).toHaveLength(1);
      expect(await prefRows(anna.id, tenantC)).toHaveLength(0);
    } finally {
      await lockMail(clara.id, tenantC, false);
    }
  });

  test("when every tenant is locked the page says so and does not say done", async () => {
    const thomas = await person("Thomas Eins", [tenantA], ["TenantAdmin"]);
    const lonely = await person("Anna Allein", [tenantA]);
    await lockMail(thomas.id, tenantA, true);

    const open = await (await openPage(await tokenFor(lonely.id, tenantA))).text();
    expect(open).toContain("These emails keep coming");
    expect(open).not.toContain("<button");
    expect(open).not.toContain(LOCKED_HERE_SENTENCE);
    expect(open).not.toContain(LOCKED_OTHER_SENTENCE);

    const res = await confirmForm(await tokenFor(lonely.id, tenantA));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("These emails keep coming");
    expect(html).not.toContain(LOCKED_HERE_SENTENCE);
    expect(html).not.toContain(LOCKED_OTHER_SENTENCE);
    expect(html).not.toContain("You have been unsubscribed");
    expect(await prefRows(lonely.id, tenantA)).toHaveLength(0);
  });

  test("the link of an operator mail sees the team's lock on the topic it shares with members", async () => {
    const thomas = await person("Thomas Betrieb", [tenantA], ["TenantAdmin"]);
    const operator = await person("Olga Betrieb", [tenantA]);
    await lockMail(thomas.id, tenantA, true, "outages");
    const token = await tokenFor(operator.id, tenantA, OPERATOR);

    for (const html of [
      await (await openPage(token)).text(),
      await (await confirmForm(token)).text(),
    ]) {
      expect(html).toContain("These emails keep coming");
    }
    expect(await prefRows(operator.id, tenantA)).toHaveLength(0);
  });

  test("the one-click request of a mail client still answers 200, and writes nothing where it is locked", async () => {
    const thomas = await person("Thomas Zwei", [tenantA], ["TenantAdmin"]);
    const lonely = await person("Anna Einzeln", [tenantA]);
    await lockMail(thomas.id, tenantA, true);

    const res = await oneClick(await tokenFor(lonely.id, tenantA));

    expect(res.status).toBe(200);
    expect(await prefRows(lonely.id, tenantA)).toHaveLength(0);
  });

  test("an old link of what is a security mail today says the mails keep coming, on opening and on every click", async () => {
    const anna = await person("Anna Sicher", [tenantA, tenantB]);
    const token = await tokenFor(anna.id, tenantB, SECURITY);

    const open = await (await openPage(token)).text();
    expect(open).toContain("These emails keep coming");
    expect(open).not.toContain("<button");

    const confirmed = await confirmForm(token);
    expect(confirmed.status).toBe(200);
    expect(await confirmed.text()).toContain("These emails keep coming");
    expect((await oneClick(token)).status).toBe(200);
    expect(await prefRows(anna.id, tenantB)).toHaveLength(0);
  });

  test("a notification without a catalog entry keeps the old page and acts on the token's tenant only", async () => {
    const anna = await person("Anna Alt", [tenantA, tenantB]);
    const token = await tokenFor(anna.id, tenantA, PLAIN);

    const html = await (await openPage(token)).text();
    expect(html).not.toContain("WEG-Verwaltung Nord");

    const res = await confirmForm(token);
    expect(res.status).toBe(200);
    expect(await prefRows(anna.id, tenantA)).toHaveLength(1);
    expect(await prefRows(anna.id, tenantB)).toHaveLength(0);
  });
});

// Anna belongs to A and B. Her topic "Deadlines" is switched off by the link, and the undo comes
// from the page.
const undoTokenOf = (html: string): string | undefined =>
  /action="\/api\/delivery\/resubscribe">\s*<input type="hidden" name="token" value="([^"]+)"/.exec(
    html,
  )?.[1];

const undo = (resubscribeToken: string) =>
  stack.app.request("/api/delivery/resubscribe", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `token=${encodeURIComponent(resubscribeToken)}`,
  });

const setMail = (
  userId: string,
  tenantId: TenantId,
  notificationType: string,
  mode: "immediate" | "when-unread" | "never",
) =>
  stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType, channel: "email", mode },
    createTestUser({ id: userId, tenantId, roles: ["Member"] }),
  );

const settingsOf = (userId: string, tenantId: TenantId) =>
  stack.http.queryOk<NotificationSettingsResult>(
    "delivery:query:notification-settings",
    {},
    createTestUser({ id: userId, tenantId, roles: ["Member"] }),
  );

const emailStateOf = async (userId: string, tenantId: TenantId) => {
  const result = await settingsOf(userId, tenantId);
  const category = result.categories.find((c) => c.category === "deadlines");
  return result.tenants.map((tenant) => ({
    tenantId: tenant.tenantId,
    ...category?.perTenant
      .find((t) => t.tenantId === tenant.tenantId)
      ?.channels.find((c) => c.channel === "email"),
  }));
};

describe("the link switches off the whole topic", () => {
  // The scenarios above lock tenant A; the topic cases need it open.
  beforeAll(async () => {
    const thomas = await person("Thomas Offen", [tenantA], ["TenantAdmin"]);
    await lockMail(thomas.id, tenantA, false);
  });

  test("the page asks about the topic, 'So lassen' changes nothing, confirming writes the category row and Settings show Nie", async () => {
    const anna = await person("Anna Thema", [tenantA, tenantB]);
    const token = await tokenFor(anna.id, tenantA);

    const page = await (await openPage(token)).text();
    expect(page).toContain("Stop Deadlines by email?");
    expect(page).toContain("Keep it");

    const kept = await stack.app.request(
      `${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}&keep=1`,
    );
    expect(kept.status).toBe(200);
    expect(await kept.text()).toContain("Nothing changes");
    expect(await prefRows(anna.id, tenantA)).toHaveLength(0);
    expect(await prefRows(anna.id, tenantB)).toHaveLength(0);

    const done = await (await confirmForm(token)).text();
    expect(done).toContain("Deadlines");
    const rowsA = await prefRows(anna.id, tenantA);
    expect(rowsA.map((row) => row.notificationType)).toEqual(["category:deadlines"]);
    const states = await emailStateOf(anna.id, tenantA);
    expect(states.map((state) => state.effective)).toEqual(["never", "never"]);
    expect(states.map((state) => state.own)).toEqual(["never", "never"]);
  });

  test("a stronger single row is switched off too and undo puts back its earlier value, in both tenants", async () => {
    const anna = await person("Anna Stark", [tenantA, tenantB]);
    await setMail(anna.id, tenantA, NOTICE, "immediate");
    await setMail(anna.id, tenantB, NOTICE, "when-unread");

    const done = await (await confirmForm(await tokenFor(anna.id, tenantA))).text();

    for (const tenantId of [tenantA, tenantB]) {
      const rows = await prefRows(anna.id, tenantId);
      expect(rows.find((row) => row.notificationType === NOTICE)?.enabled).toBe(false);
    }
    expect((await emailStateOf(anna.id, tenantA)).map((state) => state.effective)).toEqual([
      "never",
      "never",
    ]);

    const undoToken = undoTokenOf(done);
    expect(undoToken).toBeDefined();
    expect(done).toContain("Switch back on as before");
    const res = await undo(undoToken ?? "");
    expect(res.status).toBe(200);

    const stateA = await prefRows(anna.id, tenantA);
    const stateB = await prefRows(anna.id, tenantB);
    expect(stateA.find((row) => row.notificationType === NOTICE)?.enabled).toBe(true);
    expect(stateB.find((row) => row.notificationType === NOTICE)).toMatchObject({
      enabled: true,
      onlyUnread: true,
    });
  });

  test("undo writes nothing where the person has left since, and restores the rest", async () => {
    const anna = await person("Anna Weg", [tenantA, tenantB]);
    await setMail(anna.id, tenantA, NOTICE, "immediate");
    await setMail(anna.id, tenantB, NOTICE, "immediate");
    const undoToken = undoTokenOf(
      await (await confirmForm(await tokenFor(anna.id, tenantA))).text(),
    );
    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { userId: anna.id, tenantId: tenantB },
      {
        projectionOnly: "test ends the membership between unsubscribe and undo",
      },
    );
    const before = await prefRows(anna.id, tenantB);

    expect((await undo(undoToken ?? "")).status).toBe(200);

    expect(await prefRows(anna.id, tenantB)).toEqual(before);
    const restored = await prefRows(anna.id, tenantA);
    expect(restored.find((row) => row.notificationType === NOTICE)?.enabled).toBe(true);
  });

  test("a plain undo restores the topic default and names it on the button", async () => {
    const anna = await person("Anna Zurueck", [tenantA, tenantB]);
    const done = await (await confirmForm(await tokenFor(anna.id, tenantA))).text();
    expect(done).toContain("Switch back on");

    await undo(undoTokenOf(done) ?? "");

    const states = await emailStateOf(anna.id, tenantA);
    expect(states.map((state) => state.effective)).toEqual(["immediate", "immediate"]);
  });

  test("after an undo a person without an own choice follows the team default again, and can switch off again", async () => {
    const anna = await person("Anna Folgt", [tenantB]);
    const thomas = await person("Thomas Nord", [tenantB], ["TenantAdmin"]);
    const teamDefault = (mode: "immediate" | "never") =>
      stack.http.writeOk(
        "delivery:write:set-policy",
        { category: "deadlines", channel: "email", mode, locked: false },
        createTestUser({ id: thomas.id, tenantId: tenantB, roles: ["TenantAdmin"] }),
      );
    const emailNow = async () => (await emailStateOf(anna.id, tenantB))[0];
    const switchOff = async () => (await confirmForm(await tokenFor(anna.id, tenantB))).text();
    await teamDefault("immediate");

    await undo(undoTokenOf(await switchOff()) ?? "");
    expect(await emailNow()).toMatchObject({ own: null, effective: "immediate" });
    await teamDefault("never");
    expect(await emailNow()).toMatchObject({ own: null, effective: "never" });

    await teamDefault("immediate");
    await switchOff();
    expect(await emailNow()).toMatchObject({ own: "never", effective: "never" });
  });

  test("unsubscribing a topic that is already off offers no undo, and an undo token with nothing to restore does not claim success", async () => {
    const anna = await person("Anna Zweimal", [tenantA, tenantB]);
    const token = await tokenFor(anna.id, tenantA);
    expect(undoTokenOf(await (await confirmForm(token)).text())).toBeDefined();

    const again = await (await confirmForm(token)).text();
    expect(undoTokenOf(again)).toBeUndefined();
    expect(again).not.toContain("Switch back on");

    const emptyRestoreToken = await signResubscribeToken(
      {
        kind: "user",
        userId: anna.id,
        tenantId: tenantA,
        notificationType: NOTICE,
        channel: "email",
        locale: undefined,
      },
      new TextEncoder().encode(SECRET),
      [],
    );
    const res = await undo(emptyRestoreToken);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("subscribed again");
    expect((await emailStateOf(anna.id, tenantA)).map((state) => state.effective)).toEqual([
      "never",
      "never",
    ]);
  });

  test("an old undo token without restore keeps the old single-notification behaviour", async () => {
    const anna = await person("Anna Alttoken", [tenantA]);
    await setMail(anna.id, tenantA, PLAIN, "never");
    const token = await signResubscribeToken(
      {
        kind: "user",
        userId: anna.id,
        tenantId: tenantA,
        notificationType: PLAIN,
        channel: "email",
        locale: undefined,
      },
      new TextEncoder().encode(SECRET),
    );

    const res = await undo(token);

    expect(res.status).toBe(200);
    expect(
      (await prefRows(anna.id, tenantA)).find((row) => row.notificationType === PLAIN)?.enabled,
    ).toBe(true);
  });

  test("a tenant that fails leaves the others written and the page does not say done", async () => {
    const anna = await person("Anna Fehler", [tenantA, tenantB]);
    // 762 is tenantB
    await rawSql`
      CREATE OR REPLACE FUNCTION unsub_cat_fail() RETURNS trigger AS $$
      BEGIN
        IF NEW.tenant_id = '00000000-0000-4000-8000-000000000762'::uuid THEN
          RAISE EXCEPTION 'unsub-cat forced failure';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`;
    await rawSql`CREATE TRIGGER unsub_cat_fail BEFORE INSERT OR UPDATE ON read_notification_preferences FOR EACH ROW EXECUTE FUNCTION unsub_cat_fail()`;
    let failedPageUndoToken: string | undefined;
    try {
      const res = await confirmForm(await tokenFor(anna.id, tenantA));
      const html = await res.text();
      expect(res.status).toBe(500);
      expect(html).not.toContain("Done.");
      expect(await prefRows(anna.id, tenantB)).toHaveLength(0);
      failedPageUndoToken = undoTokenOf(html);
    } finally {
      await rawSql`DROP TRIGGER unsub_cat_fail ON read_notification_preferences`;
    }
    expect(failedPageUndoToken).toBeDefined();
    await undo(failedPageUndoToken ?? "");
    expect((await emailStateOf(anna.id, tenantA)).map((state) => state.effective)).toEqual([
      "immediate",
      "immediate",
    ]);
    expect((await prefRows(anna.id, tenantA)).map((row) => row.notificationType)).toEqual([
      "category:deadlines",
    ]);
  });
});

describe("the plan reads the whole topic", () => {
  const planOf = (userId: string, tenantId: TenantId) =>
    stack.http.queryOk<{ entries: { tenantId: string; state: string }[] }>(
      DeliveryQueries.unsubscribePlan,
      { userId, notificationType: NOTICE, channel: "email" },
      createTestUser({ id: userId, tenantId, roles: ["SystemAdmin"] }),
    );

  test("one notification switched off earlier is not 'already off' while another of the topic still mails", async () => {
    const anna = await person("Anna Einzeln", [tenantA, tenantB]);
    for (const tenantId of [tenantA, tenantB]) await setMail(anna.id, tenantId, NOTICE, "never");

    const plan = await planOf(anna.id, tenantA);
    expect(plan.entries.map((entry) => entry.state)).toEqual([
      "will-unsubscribe",
      "will-unsubscribe",
    ]);

    for (const tenantId of [tenantA, tenantB]) await setMail(anna.id, tenantId, REMINDER, "never");
    const allOff = await planOf(anna.id, tenantA);
    expect(allOff.entries.map((entry) => entry.state)).toEqual(["already-off", "already-off"]);
  });
});
