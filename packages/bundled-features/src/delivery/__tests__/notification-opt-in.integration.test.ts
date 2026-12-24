// Consent to a notification: one with requiresOptIn reaches a user only through an explicit
// choice for exactly this notification and channel, and `opted-in-user-ids` tells who gets one.

import { describe, expect, test } from "bun:test";
import {
  createSystemUser,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { colleagueOf, expectSuccess, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { Account } from "../../__tests__/account-stage.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { upsertPreference } from "../upsert-preference.ts";
import {
  categoryTexts,
  deliverySuite,
  notice,
  operator,
  setTeamDefault,
} from "./delivery-stage.ts";

const NEWS = "app:notify:news";
const DIGEST = "app:notify:daily-digest";
const FORMER_DIGEST = "app:notify:digest";
const INVOICE = "app:notify:invoice-ready";
const BRIEFING = "app:notify:briefing";
const BELL_ONLY = "app:notify:briefing-ready";
const ADMIN_DIGEST = "app:notify:admin-digest";
const BRIEFINGS = "category:daily-briefing";

const { stack, send, member, fateOf, mailsTo, transport } = deliverySuite({
  jobs: "none",
  features: [
    defineFeature("app", (r) => {
      r.requires({ features: ["delivery"] });
      r.translations(
        categoryTexts({
          "daily-briefing": ["Briefing", "Every morning."],
          "admin-digests": ["Digest", "For admins."],
          "operator-notes": ["Operator", "For the operator."],
          "address-notes": ["Address", "For addresses."],
        }),
      );
      r.notification({ name: "news", unsubscribe: true, requiresOptIn: true });
      r.notification({ name: "daily-digest", renamedFrom: [FORMER_DIGEST] });
      r.notification({ name: "invoice-ready" });
      const byMail = { channels: { email: "on" } } as const;
      const briefing = (channels: Record<string, "on" | "off">) =>
        notice("daily-briefing", 1, { channels });
      r.notification({ name: "briefing", catalog: briefing({ email: "off" }) });
      r.notification({ name: "briefing-ready", catalog: briefing({ inApp: "on" }) });
      r.notification({
        name: "admin-digest",
        catalog: notice("admin-digests", 1, { ...byMail, recipientRoles: ["TenantAdmin"] }),
      });
      for (const audience of ["operator", "address"] as const) {
        r.notification({
          name: `${audience}-note`,
          catalog: notice(`${audience}-notes`, 1, { ...byMail, audience }),
        });
      }
    }),
  ],
});

type Choice = readonly [notificationType: string, channel: string, enabled: boolean];

async function storeChoices(tenantId: TenantId, userId: string, choices: readonly Choice[]) {
  for (const [notificationType, channel, enabled] of choices) {
    const row = { tenantId, userId, notificationType, channel, enabled };
    const db = createTenantDb({ db: stack.db, tenantId });
    expectSuccess(await upsertPreference(db, createSystemUser(tenantId), row));
  }
}

/** A new tenant with these members and what each of them chose. */
async function tenantOf(members: Readonly<Record<string, readonly Choice[]>>, roles = ["User"]) {
  const { tenantId } = userOfNewTenant([]);
  for (const [userId, choices] of Object.entries(members)) {
    await seedTenantMembership(stack.db, { userId, tenantId, roles });
    await storeChoices(tenantId, userId, choices);
  }
  return tenantId;
}

const optedIn = (tenantId: TenantId, notificationType: string, channel = "email", more = {}) =>
  // In-process: a job's system user cannot sign in over HTTP, its role is stripped from a session.
  stack.dispatcher.query(
    DeliveryQueries.optedInUserIds,
    { notificationType, channel, ...more },
    createSystemUser(tenantId),
  );

describe("who gets a notification, as a job asks", () => {
  test.each<[string, string, string, Record<string, readonly Choice[]>, string[]]>([
    [
      "an enabled row counts for exactly its type and channel",
      INVOICE,
      "email",
      {
        on: [[INVOICE, "email", true]],
        off: [[INVOICE, "email", false]],
        "in-app-only": [[INVOICE, "inApp", true]],
        "other-type": [[DIGEST, "email", true]],
      },
      ["on"],
    ],
    [
      "the ids are sorted, each is there once",
      DIGEST,
      "push",
      {
        c: [[DIGEST, "push", true]],
        a: [
          [FORMER_DIGEST, "push", true],
          [DIGEST, "push", true],
        ],
        b: [[DIGEST, "push", true]],
      },
      ["a", "b", "c"],
    ],
    [
      "a row under a former name counts unless there is an exact one",
      DIGEST,
      "email",
      {
        "only-former": [[FORMER_DIGEST, "email", true]],
        "exact-off": [
          [FORMER_DIGEST, "email", true],
          [DIGEST, "email", false],
        ],
        "exact-on": [
          [FORMER_DIGEST, "email", false],
          [DIGEST, "email", true],
        ],
      },
      ["exact-on", "only-former"],
    ],
    [
      "asked for by its former name it is the same notification",
      FORMER_DIGEST,
      "email",
      { on: [[DIGEST, "email", true]] },
      ["on"],
    ],
    [
      "a choice for the category counts unless the notification has its own",
      BRIEFING,
      "email",
      {
        on: [[BRIEFINGS, "email", true]],
        off: [[BRIEFINGS, "email", false]],
        "on-own-off": [
          [BRIEFINGS, "email", true],
          [BRIEFING, "email", false],
        ],
        "off-own-on": [
          [BRIEFINGS, "email", false],
          [BRIEFING, "email", true],
        ],
      },
      ["off-own-on", "on"],
    ],
    [
      "a notification of the category that never goes out by mail has nobody",
      BELL_ONLY,
      "email",
      { on: [[BRIEFINGS, "email", true]] },
      [],
    ],
    [
      "a wildcard is no opt-in",
      INVOICE,
      "email",
      {
        "any-type": [["*", "email", true]],
        exact: [[INVOICE, "email", true]],
      },
      ["exact"],
    ],
  ])("%s", async (_name, type, channel, members, userIds) => {
    await tenantOf({ foreign: [[type, channel, true]] });
    const tenantId = await tenantOf(members);
    expect(await optedIn(tenantId, type, channel)).toEqual({ userIds });
  });

  test("a removed member keeps the preference row but is no longer listed", async () => {
    const [staying = "", removed = ""] = [crypto.randomUUID(), crypto.randomUUID()].sort();
    const wanted: Choice[] = [[INVOICE, "email", true]];
    const tenantId = await tenantOf({ [staying]: wanted, [removed]: wanted });
    expect(await optedIn(tenantId, INVOICE)).toEqual({ userIds: [staying, removed] });

    await stack.http.writeOk(TenantHandlers.removeMember, { userId: removed, tenantId }, operator);
    expect(await optedIn(tenantId, INVOICE)).toEqual({ userIds: [staying] });
  });

  test("a team default reaches who chose nothing, unless only explicit opt-ins count", async () => {
    const tenantId = await tenantOf({
      ordered: [[BRIEFING, "email", true]],
      refuses: [[BRIEFINGS, "email", false]],
      silent: [],
    });
    expect(await optedIn(tenantId, BRIEFING)).toEqual({ userIds: ["ordered"] });

    const policy = { category: "daily-briefing", mode: "immediate" };
    expect((await setTeamDefault(stack, { id: "any", tenantId }, policy)).status).toBe(200);
    expect(await optedIn(tenantId, BRIEFING)).toEqual({ userIds: ["ordered", "silent"] });
    expect(await optedIn(tenantId, BRIEFING, "email", { explicitOptInOnly: true })).toEqual({
      userIds: ["ordered"],
    });
  });

  test("switching the category on counts as an explicit opt-in, a never for the notification wins", async () => {
    const picker = userOfNewTenant(["User"]);
    const colleague = colleagueOf(picker);
    for (const { id: userId } of [picker, colleague]) {
      await seedTenantMembership(stack.db, { userId, tenantId: picker.tenantId, roles: ["User"] });
    }
    await storeChoices(picker.tenantId, colleague.id, [
      [BRIEFING, "email", false],
      [BRIEFINGS, "email", true],
    ]);
    const switchOn = { notificationType: BRIEFINGS, channel: "email", enabled: true };
    await stack.http.writeOk(DeliveryHandlers.setPreference, switchOn, picker);

    expect(await optedIn(picker.tenantId, BRIEFING, "email", { explicitOptInOnly: true })).toEqual({
      userIds: [picker.id],
    });
  });

  test("a notification for some roles has only their holders, whatever others chose", async () => {
    const tenantId = await tenantOf({ seller: [], choosy: [[ADMIN_DIGEST, "email", true]] });
    await seedTenantMembership(stack.db, { userId: "boss", tenantId, roles: ["TenantAdmin"] });
    expect(await optedIn(tenantId, ADMIN_DIGEST)).toEqual({ userIds: ["boss"] });
  });

  test("a notification for the operator or for addresses has no members", async () => {
    const tenantId = await tenantOf({ boss: [] }, ["TenantAdmin"]);
    expect(await optedIn(tenantId, ADMIN_DIGEST)).toEqual({ userIds: ["boss"] });
    for (const audience of ["operator", "address"]) {
      expect(await optedIn(tenantId, `app:notify:${audience}-note`)).toEqual({ userIds: [] });
    }
  });

  test("the wildcard is refused as a type, and a TenantAdmin altogether", async () => {
    const admin = userOfNewTenant(["TenantAdmin"]);
    await expect(optedIn(admin.tenantId, "*")).rejects.toThrow("Validation failed");
    const asked = { notificationType: INVOICE, channel: "email" };
    expect((await stack.http.query(DeliveryQueries.optedInUserIds, asked, admin)).status).toBe(403);
  });
});

describe("a notification that needs consent", () => {
  const REFUSED = "skipped:preference_disabled";
  const data = { title: "News", body: "Hello" };
  const sendNews = ({ id: to, tenantId }: Account, priority: "critical" | "normal" = "normal") =>
    send(tenantId, NEWS, { to, priority, data });
  // The way a settings screen or a sign-up confirmation stores it.
  const consent = (person: Account) =>
    stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: NEWS, channel: "email", enabled: true },
      person,
    );

  test.each<[string, "critical" | "normal", Choice[]]>([
    ["nothing", "normal", []],
    ["nothing, even if it is critical", "critical", []],
    ["mail for any type", "normal", [["*", "email", true]]],
    ["any channel for this type", "normal", [[NEWS, "*", true]]],
  ])("does not go to a member who chose %s", async (_choice, priority, choices) => {
    const person = await member();
    await storeChoices(person.tenantId, person.id, choices);
    await sendNews(person, priority);
    expect(await fateOf(person, NEWS)).toEqual({ mails: [], waiting: 0, log: [REFUSED] });

    await consent(person);
    await sendNews(person, priority);
    expect(await fateOf(person, NEWS)).toMatchObject({ mails: ["News"], log: ["sent", REFUSED] });
  });

  test("goes out after the consent until the opt-out, and again after the undo", async () => {
    const person = await member();
    const mailCount = async () => {
      await sendNews(person);
      return mailsTo(person).length;
    };
    await consent(person);
    await consent(person);
    expect(await mailCount()).toBe(1);

    const link = mailsTo(person)[0]?.headers?.["List-Unsubscribe"] ?? "";
    expect(link).toStartWith("<https://app.test/api/delivery/unsubscribe?token=");
    const { pathname, search } = new URL(link.slice(1, -1));
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    const click = { method: "POST", headers, body: "List-Unsubscribe=One-Click" };
    expect((await stack.app.request(pathname + search, click)).status).toBe(200);
    expect(await mailCount()).toBe(1);

    const support = colleagueOf(person, ["SystemAdmin"]);
    const target = { userId: person.id, notificationType: NEWS, channel: "email" };
    await stack.http.writeOk(DeliveryHandlers.resubscribeUser, target, support);
    expect(await mailCount()).toBe(2);
    await stack.http.writeOk(DeliveryHandlers.unsubscribeUser, target, support);
    expect(await mailCount()).toBe(2);
  });

  test("never goes to a bare address, which gets others", async () => {
    const { tenantId } = userOfNewTenant([]);
    const route = { email: `${crypto.randomUUID()}@external.test` };
    await send(tenantId, NEWS, { route, data });
    await send(tenantId, INVOICE, { route, data: { title: "Invoice", body: "Hello" } });
    const received = transport.sent.filter((mail) => mail.to === route.email);
    expect(received.map((mail) => mail.subject)).toEqual(["Invoice"]);
  });
});
