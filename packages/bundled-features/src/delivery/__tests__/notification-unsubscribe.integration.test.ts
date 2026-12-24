// The unsubscribe link of a catalog notification across a person's administrations: the page says
// where it works and where it does not, a locked default is never answered with "done", and
// opening the page changes nothing.

import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { type Account, storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { DELIVERY_UNSUBSCRIBE_PATH } from "../constants.ts";
import { notificationPreferencesTable } from "../tables.ts";
import { signResubscribeToken, signUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { DeliveryQueries } from "../web/public-names.ts";
import {
  categoryTexts,
  chooseMode,
  deliverySuite,
  leaveTenant,
  notice,
  setTeamDefault,
  UNSUBSCRIBE_SECRET,
} from "./delivery-stage.ts";

const NOTICE = "topics:notify:duty";
const REMINDER = "topics:notify:duty-reminder";
const PLAIN = "topics:notify:plain";
const SECURITY = "topics:notify:password";
const OPERATOR = "topics:notify:outage-operator";
const TOPIC = "category:duties";

const byMail = { channels: { email: "on" } } as const;
const topics = defineFeature("topics", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(
    categoryTexts({
      duties: ["Duties", "Duties and approvals."],
      outages: ["Outages", "When something is down."],
      passwords: ["Passwords", "Changed passwords."],
    }),
  );
  // The operator entry first on purpose: the team's lock must not depend on the order.
  r.notification({
    name: "outage-operator",
    unsubscribe: true,
    catalog: notice("outages", 24, { ...byMail, audience: "operator" }),
  });
  r.notification({ name: "outage", unsubscribe: true, catalog: notice("outages", 24, byMail) });
  r.notification({
    name: "duty",
    unsubscribe: true,
    catalog: notice("duties", 24, { channels: { inApp: "on", push: "on", email: "on" } }),
  });
  r.notification({ name: "duty-reminder", unsubscribe: true, catalog: notice("duties", 24) });
  r.notification({ name: "plain", unsubscribe: true });
  r.notification({
    name: "password",
    catalog: notice("passwords", 1, { ...byMail, kind: "security" }),
  });
});

const DB_NAME = `kumiko_test_unsubcat_${Date.now().toString(36)}`;
const { stack } = deliverySuite({ features: [topics], dbName: DB_NAME });

const WORKSPACES = ["Hausverwaltung Berger", "WEG-Verwaltung Nord", "Fremde GmbH"] as const;
const LEADER = "Thomas Berger";

/** Anna in new workspaces of her own; her session is in the first. */
async function annaIn(workspaces: 1 | 2 | 3 = 2) {
  const [here, there = here, third = here] = await Promise.all(
    WORKSPACES.slice(0, workspaces).map((name) => storedTenant(stack, name)),
  );
  if (!here || !there || !third) throw new Error("no workspace");
  const tenants = [...new Set([here, there, third])];
  const email = `${randomUUID()}@hv-berger.example`;
  const roles = ["Member"];
  const anna = await storedAccount(stack, { roles, tenants, email, displayName: "Anna Keller" });
  return { anna, here, there, third };
}

/** A stored leader fixes the mails of the topic for everyone in the workspace. */
async function lockMail(tenantId: TenantId, category = "duties") {
  const roles = ["TenantAdmin"];
  const leader = { roles, tenants: [tenantId], displayName: LEADER };
  const thomas = await storedAccount(stack, leader);
  const policy = { category, mode: "immediate", locked: true };
  expect((await setTeamDefault(stack, thomas, policy, thomas)).status).toBe(200);
}

const linkOf = ({ id: userId }: Account, tenantId: TenantId, notificationType = NOTICE) =>
  signUnsubscribeToken(
    { userId, tenantId, notificationType, channel: "email" },
    UNSUBSCRIBE_SECRET,
  );

const postForm = (path: string, body: string) =>
  stack.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
const pageOf = (token: string) => `${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`;
const openPage = (token: string) => stack.app.request(pageOf(token));
const confirmPage = (token: string) =>
  postForm(DELIVERY_UNSUBSCRIBE_PATH, `token=${encodeURIComponent(token)}`);
const oneClick = (token: string) => postForm(pageOf(token), "List-Unsubscribe=One-Click");
const undo = (token: string) =>
  postForm("/api/delivery/resubscribe", `token=${encodeURIComponent(token)}`);
const undoTokenOf = (html: string): string | undefined =>
  /action="\/api\/delivery\/resubscribe">\s*<input type="hidden" name="token" value="([^"]+)"/.exec(
    html,
  )?.[1];
/** Confirms the link and takes the undo from the page that follows. */
async function confirmForUndo(token: string): Promise<string> {
  const undoToken = undoTokenOf(await (await confirmPage(token)).text());
  if (undoToken === undefined) throw new Error("the page offers no undo");
  return undoToken;
}

const LOCKED_HERE = "From this workspace these emails keep coming. That was set here for everyone.";
const LOCKED_OTHER =
  "In another workspace these emails keep coming. That was set there for everyone.";
const STOPS_ELSEWHERE = "From your other workspaces you will no longer get them.";
const STOPPED_ELSEWHERE = "From your other workspaces they no longer come.";
const MIXED =
  "In some of your other workspaces you will no longer get them; in others they keep coming because that was set there for everyone.";
const MIXED_DONE =
  "In some of your other workspaces they no longer come; in others they keep coming because that was set there for everyone.";
const APP_STAYS = "In the app everything stays as before.";
const KEEP_COMING = "These emails keep coming";
const STOPS_HERE = "You will no longer get these emails";
const DONE = "Done. Duties no longer comes by email.";
const SAVED = "Saved. Duties keeps coming from this workspace.";
const STATEMENTS = new RegExp(
  [
    "(?:From this|In another) workspace [^<]*?everyone\\.",
    "(?:From|In some of) your other workspaces [^.<]*\\.",
    "In the app [^.<]*\\.",
    KEEP_COMING,
    STOPS_HERE,
    "(?:Done|Saved)\\. [^<]*",
    "You have been unsubscribed",
    "on your phone",
  ].join("|"),
  "g",
);

const NAMES = new RegExp([...WORKSPACES, LEADER].join("|"), "g");

/** Everything the page says about where mails stop or keep coming, in its order. */
async function statementsOf(response: Response) {
  const html = await response.text();
  const found = (texts: RegExp): string[] => [...(html.match(texts) ?? [])];
  return { status: response.status, says: found(STATEMENTS), named: found(NAMES) };
}
/** The workspace of the link is on the page once, as the brand of its mails; nobody else is. */
const says = (...sentences: string[]) => ({
  status: 200,
  says: sentences,
  named: [WORKSPACES[0]],
});

/** The mail choices stored for the person in one workspace. */
async function storedChoices({ id: userId }: Account, tenantId: TenantId) {
  const rows = await selectMany<{
    notificationType: string;
    enabled: boolean;
    onlyUnread?: boolean;
  }>(stack.db, notificationPreferencesTable, { userId, tenantId });
  const choice = (row: (typeof rows)[number]) =>
    row.enabled ? (row.onlyUnread ? "when-unread" : "on") : "off";
  return Object.fromEntries(rows.map((row) => [row.notificationType, choice(row)]));
}

/** The mails of the topic on the settings screen: own choice and what holds, per workspace. */
async function shownInSettings(person: Account) {
  const { categories, tenants } = await stack.http.queryOk<NotificationSettingsResult>(
    DeliveryQueries.notificationSettings,
    {},
    person,
  );
  const topic = categories.find(({ category }) => category === "duties");
  return tenants.map(({ tenantId }) => {
    const mine = topic?.perTenant.find((entry) => entry.tenantId === tenantId);
    const email = mine?.channels.find(({ channel }) => channel === "email");
    return { own: email?.own, effective: email?.effective };
  });
}
const SWITCHED_OFF = { own: "never", effective: "never" } as const;
const NO_CHOICE = { own: null, effective: "immediate" } as const;

const chooseMail = async (
  person: Account,
  tenantId: TenantId,
  type: string,
  mode: "immediate" | "when-unread" | "never",
) => expect((await chooseMode(stack, { ...person, tenantId }, type, mode)).status).toBe(200);

test("a channel the app has not mounted gets no switch, whatever the catalog allows", async () => {
  const { anna } = await annaIn(1);
  const { categories } = await stack.http.queryOk<NotificationSettingsResult>(
    DeliveryQueries.notificationSettings,
    {},
    anna,
  );
  const topic = categories.find(({ category }) => category === "duties");
  expect({
    channels: topic?.channels,
    here: topic?.perTenant[0]?.channels.map(({ channel }) => channel),
  }).toEqual({ channels: ["inApp", "email"], here: ["inApp", "email"] });
});

describe("the page names where the link works and where not", () => {
  test("opening it writes nothing and shows the address only masked", async () => {
    const { anna, here, there } = await annaIn();
    await lockMail(here);

    const page = await openPage(await linkOf(anna, here));

    const html = await page.clone().text();
    expect(await statementsOf(page)).toEqual(says(LOCKED_HERE, STOPS_ELSEWHERE, APP_STAYS));
    expect(html).toContain(`${anna.email.charAt(0)}\u2022\u2022\u2022@hv-berger.example`);
    expect(html).not.toContain(anna.email);
    expect(await storedChoices(anna, here)).toEqual({});
    expect(await storedChoices(anna, there)).toEqual({});
  });

  test("confirming switches off only where nothing is locked, and the page says so", async () => {
    const { anna, here, there } = await annaIn();
    await lockMail(here);
    const stranger = await annaIn(1);

    const done = await statementsOf(await confirmPage(await linkOf(anna, here)));

    expect(done).toEqual(says(SAVED, SAVED, LOCKED_HERE, STOPPED_ELSEWHERE, APP_STAYS));
    expect(await storedChoices(anna, there)).toEqual({ [TOPIC]: "off" });
    expect(await storedChoices(anna, here)).toEqual({});
    expect(await storedChoices(stranger.anna, stranger.here)).toEqual({});
  });

  test("a link from a workspace that is not locked names only the locked other one", async () => {
    const { anna, here, there } = await annaIn();
    await lockMail(there);
    const token = await linkOf(anna, here);

    expect(await statementsOf(await openPage(token))).toEqual(
      says(STOPS_HERE, APP_STAYS, LOCKED_OTHER),
    );
    expect(await statementsOf(await confirmPage(token))).toEqual(
      says(DONE, DONE, APP_STAYS, LOCKED_OTHER),
    );
  });

  test("locked here and in one of two others gets one sentence for the others", async () => {
    const { anna, here, there, third } = await annaIn(3);
    await lockMail(here);
    await lockMail(third);
    const token = await linkOf(anna, here);

    expect(await statementsOf(await openPage(token))).toEqual(says(LOCKED_HERE, MIXED, APP_STAYS));
    expect(await statementsOf(await confirmPage(token))).toEqual(
      says(SAVED, SAVED, LOCKED_HERE, MIXED_DONE, APP_STAYS),
    );
    expect(await storedChoices(anna, there)).toEqual({ [TOPIC]: "off" });
    expect(await storedChoices(anna, third)).toEqual({});
  });

  test.each([
    { name: "the topic is locked in every workspace", type: NOTICE, locked: "duties" },
    {
      name: "an operator mail shares the locked topic of the team",
      type: OPERATOR,
      locked: "outages",
    },
    { name: "an old link is of what is a security mail today", type: SECURITY, locked: undefined },
  ])("where nothing can stop, no click says done or writes: $name", async ({ type, locked }) => {
    const { anna, here } = await annaIn(1);
    if (locked) await lockMail(here, locked);
    const token = await linkOf(anna, here, type);

    const page = await openPage(token);
    expect(await page.clone().text()).not.toContain("<button");
    expect(await statementsOf(page)).toEqual(says(KEEP_COMING, KEEP_COMING));
    expect(await statementsOf(await confirmPage(token))).toEqual(says(KEEP_COMING, KEEP_COMING));
    expect((await oneClick(token)).status).toBe(200);
    expect(await storedChoices(anna, here)).toEqual({});
  });

  test("a notification without a catalog entry acts on the link's workspace only", async () => {
    const { anna, here, there } = await annaIn();
    const token = await linkOf(anna, here, PLAIN);

    expect((await statementsOf(await openPage(token))).named).toEqual([WORKSPACES[0]]);

    expect((await confirmPage(token)).status).toBe(200);
    expect(await storedChoices(anna, here)).toEqual({ [PLAIN]: "off" });
    expect(await storedChoices(anna, there)).toEqual({});
  });
});

describe("the link switches off the whole topic", () => {
  test("keeping it changes nothing, confirming shows in the settings", async () => {
    const { anna, here, there } = await annaIn();
    const token = await linkOf(anna, here);

    const page = await (await openPage(token)).text();
    expect(page).toContain("Stop Duties by email?");
    expect(page).toContain("Keep it");

    const kept = await stack.app.request(`${pageOf(token)}&keep=1`);
    expect(kept.status).toBe(200);
    expect(await kept.text()).toContain("Nothing changes");
    expect(await storedChoices(anna, here)).toEqual({});
    expect(await storedChoices(anna, there)).toEqual({});

    expect(await (await confirmPage(token)).text()).toContain("Duties");
    expect(await storedChoices(anna, here)).toEqual({ [TOPIC]: "off" });
    expect(await shownInSettings(anna)).toEqual([SWITCHED_OFF, SWITCHED_OFF]);
  });

  test("a stronger choice for one notification goes off too, and undo restores it", async () => {
    const { anna, here, there } = await annaIn();
    await chooseMail(anna, here, NOTICE, "immediate");
    await chooseMail(anna, there, NOTICE, "when-unread");

    const done = await (await confirmPage(await linkOf(anna, here))).text();

    expect(done).toContain("Switch back on as before");
    expect(await storedChoices(anna, here)).toEqual({ [NOTICE]: "off", [TOPIC]: "off" });
    expect(await storedChoices(anna, there)).toEqual({ [NOTICE]: "off", [TOPIC]: "off" });
    expect((await shownInSettings(anna)).map(({ effective }) => effective)).toStrictEqual([
      "never",
      "never",
    ]);

    expect((await undo(undoTokenOf(done) ?? "")).status).toBe(200);
    expect(await storedChoices(anna, here)).toMatchObject({ [NOTICE]: "on" });
    expect(await storedChoices(anna, there)).toMatchObject({ [NOTICE]: "when-unread" });
  });

  test("undo writes nothing where the person has left since, and restores the rest", async () => {
    const { anna, here, there } = await annaIn();
    await chooseMail(anna, here, NOTICE, "immediate");
    await chooseMail(anna, there, NOTICE, "immediate");
    const undoToken = await confirmForUndo(await linkOf(anna, here));
    await leaveTenant(stack, { ...anna, tenantId: there });

    expect((await undo(undoToken)).status).toBe(200);

    expect(await storedChoices(anna, there)).toEqual({ [NOTICE]: "off", [TOPIC]: "off" });
    expect(await storedChoices(anna, here)).toMatchObject({ [NOTICE]: "on" });
  });

  test("without an own choice before, undo goes back to the topic default", async () => {
    const { anna, here } = await annaIn();
    const done = await (await confirmPage(await linkOf(anna, here))).text();
    expect(done).toContain("Switch back on");

    await undo(undoTokenOf(done) ?? "");

    expect(await shownInSettings(anna)).toEqual([NO_CHOICE, NO_CHOICE]);
  });

  test("after an undo the team default counts again, and switching off works again", async () => {
    const { anna, here } = await annaIn(1);
    const teamDefault = async (mode: "immediate" | "never") => {
      const response = await setTeamDefault(stack, anna, { category: "duties", mode });
      expect(response.status).toBe(200);
    };
    const link = await linkOf(anna, here);
    await teamDefault("immediate");

    await undo(await confirmForUndo(link));
    expect(await shownInSettings(anna)).toEqual([NO_CHOICE]);
    await teamDefault("never");
    expect(await shownInSettings(anna)).toEqual([{ own: null, effective: "never" }]);

    await teamDefault("immediate");
    await confirmPage(link);
    expect(await shownInSettings(anna)).toEqual([SWITCHED_OFF]);
  });

  test("a topic already off offers no undo, and an empty undo claims no success", async () => {
    const { anna, here } = await annaIn();
    const link = await linkOf(anna, here);
    await confirmForUndo(link);

    const again = await (await confirmPage(link)).text();
    expect(undoTokenOf(again)).toBeUndefined();
    expect(again).not.toContain("Switch back on");

    const refused = await undo(await undoTokenFor(anna, NOTICE, []));
    expect(refused.status).toBe(500);
    expect(await refused.text()).not.toContain("subscribed again");
    expect(await shownInSettings(anna)).toEqual([SWITCHED_OFF, SWITCHED_OFF]);
  });

  test("an old undo link, which lists nothing, switches its notification back on", async () => {
    const { anna, here } = await annaIn(1);
    await chooseMail(anna, here, PLAIN, "never");

    expect((await undo(await undoTokenFor(anna, PLAIN))).status).toBe(200);

    expect(await storedChoices(anna, here)).toEqual({ [PLAIN]: "on" });
  });

  const undoTokenFor = (
    { id: userId, tenantId }: Account,
    notificationType: string,
    restore?: [],
  ) =>
    signResubscribeToken(
      { kind: "user", userId, tenantId, notificationType, channel: "email", locale: undefined },
      new TextEncoder().encode(UNSUBSCRIBE_SECRET),
      restore,
    );

  // A trigger makes Postgres reject the write for real, not a stubbed answer.
  test("when one workspace fails the others are written, and the page is no success", async () => {
    const { anna, here, there } = await annaIn();
    const link = await linkOf(anna, here);
    const baseUrl = process.env["TEST_DATABASE_URL"];
    if (!baseUrl) throw new Error("Missing required env var: TEST_DATABASE_URL");
    const rawSql = new Bun.SQL(baseUrl.replace(/\/[^/]+$/, `/${DB_NAME}`), { max: 1 });
    await rawSql`CREATE TABLE failing_tenant (id uuid)`;
    // The app writes as a role that owns none of the tables made here.
    await rawSql`GRANT SELECT ON failing_tenant TO PUBLIC`;
    await rawSql`INSERT INTO failing_tenant VALUES (${there})`;
    await rawSql`
      CREATE FUNCTION fail_one_tenant() RETURNS trigger AS $$
      BEGIN
        IF EXISTS (SELECT FROM failing_tenant WHERE id = NEW.tenant_id) THEN
          RAISE EXCEPTION 'forced failure';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`;
    await rawSql`CREATE TRIGGER fail_one_tenant BEFORE INSERT OR UPDATE
      ON read_notification_preferences FOR EACH ROW EXECUTE FUNCTION fail_one_tenant()`;
    let undoToken: string | undefined;
    try {
      const page = await confirmPage(link);
      const html = await page.text();
      expect(page.status).toBe(500);
      expect(html).not.toContain("Done.");
      expect(await storedChoices(anna, there)).toEqual({});
      undoToken = undoTokenOf(html);
    } finally {
      await rawSql`DROP TRIGGER fail_one_tenant ON read_notification_preferences`;
      await rawSql.close();
    }
    expect(undoToken).toBeDefined();
    await undo(undoToken ?? "");
    expect((await shownInSettings(anna)).map(({ effective }) => effective)).toStrictEqual([
      "immediate",
      "immediate",
    ]);
    expect(Object.keys(await storedChoices(anna, here))).toEqual([TOPIC]);
  });
});

test("the plan calls a topic off only when all of its notifications are", async () => {
  const { anna, here, there } = await annaIn();
  const plannedStates = async () => {
    const { entries } = await stack.http.queryOk<{ entries: { state: string }[] }>(
      DeliveryQueries.unsubscribePlan,
      { userId: anna.id, notificationType: NOTICE, channel: "email" },
      createTestUser({ id: anna.id, tenantId: here, roles: ["SystemAdmin"] }),
    );
    return entries.map(({ state }) => state);
  };
  for (const tenantId of [here, there]) await chooseMail(anna, tenantId, NOTICE, "never");
  expect(await plannedStates()).toEqual(["will-unsubscribe", "will-unsubscribe"]);

  for (const tenantId of [here, there]) await chooseMail(anna, tenantId, REMINDER, "never");
  expect(await plannedStates()).toEqual(["already-off", "already-off"]);
});
