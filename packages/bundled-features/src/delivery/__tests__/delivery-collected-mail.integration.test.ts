// What the collected mail says: one mail per person with every waiting item, end to end with the
// real stack and the normal core path.

import { describe, expect, test } from "bun:test";
import {
  defineFeature,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { storedTenant } from "../../__tests__/account-stage.ts";
import type { NotificationLinkFor } from "../notification-link.ts";
import {
  adminOf,
  chooseMode,
  DEADLINE,
  deliverySuite,
  enterAbsence,
  notice,
  QUEUED_AT,
  REPORT,
  SETTINGS_URL,
} from "./delivery-stage.ts";

const OWN_TEMPLATES = "words:notify:owntemplates";
const NO_TITLE = "words:notify:notitle";
const NAME_ONLY = "words:notify:nameonly";
const WITH_WORDS = "words:notify:withwords";

/** Kinds that bring their own mail words; the in-app list says more than the mail may. */
const ownWords = defineFeature("words", (r) => {
  r.requires({ features: ["delivery"] });
  const required = templateVariable.text({ required: true });
  const inApp = () => ({ title: "Shown in the list", body: "In-app text with 4,200 EUR" });
  const meta = { en: { subject: "A deadline needs you" } };
  r.notification({
    name: "owntemplates",
    catalog: notice("deadlines", 24),
    templates: { email: () => ({ title: "Something new, please sign in" }), inApp },
  });
  r.notification({
    name: "notitle",
    catalog: notice("deadlines", 24, { substitute: true }),
    templates: { email: () => ({}), inApp },
  });
  r.notification({
    name: "nameonly",
    variables: { who: required },
    template: { en: { body: '<p>Hello <span data-variable="who"></span></p>' } },
    meta,
    catalog: notice("deadlines", 24),
    templates: { inApp },
  });
  r.notification({
    name: "withwords",
    variables: { title: required, body: required },
    template: {
      en: {
        body: '<h1><span data-variable="title"></span></h1><p><span data-variable="body"></span></p>',
      },
    },
    meta,
    catalog: notice("deadlines", 24, { substitute: true }),
    templates: { inApp },
  });
});

const suite = deliverySuite({ features: [ownWords] });
const { stack, settings, member, memberWithItem, queueItem, collect, mailsTo, fateOf } = suite;

const ONE_ITEM = "1 new notification in Acme";
const IN_ONE_MAIL = { mails: [ONE_ITEM], waiting: 0, log: ["skipped:collected_into"] };

type Recipient = Parameters<typeof fateOf>[0];

/** The text of the only mail the person got; the mail writes "=" in links as an entity. */
function htmlTo(person: Recipient): string {
  const mails = mailsTo(person);
  expect(mails).toHaveLength(1);
  return (mails[0]?.html ?? "").replaceAll("&#x3D;", "=");
}

/** The mail with a single item of that kind. */
async function mailWith(
  data?: Record<string, unknown>,
  type?: string,
  linkFor?: NotificationLinkFor,
): Promise<{ readonly html: string; readonly tenantId: TenantId }> {
  const person = await memberWithItem(data, type === undefined ? {} : { type });
  await collect(person, linkFor && { linkFor });
  return { html: htmlTo(person), tenantId: person.tenantId };
}

function expectWords(html: string, present: readonly string[], absent: readonly string[] = []) {
  for (const word of present) expect(html).toContain(word);
  for (const word of absent) expect(html).not.toContain(word);
}

const collecting = (types: readonly string[], mode: DeliveryMode = "collected") =>
  member(mode, { types });

describe("the items of one mail", () => {
  test("one mail per person with count and tenant in the subject, items by importance and kind", async () => {
    const person = await collecting([DEADLINE, REPORT]);
    await queueItem(person, { title: "Low one" }, { type: REPORT, priority: "low" });
    await queueItem(person, { title: "Budget", url: "https://app.test/budget/1" });
    await queueItem(person, { title: "Quarter report", body: "Ready to read" }, { type: REPORT });
    await collect(person);

    const subject = "3 new notifications in Acme";
    expect(await fateOf(person)).toEqual({ ...IN_ONE_MAIL, mails: [subject] });
    const html = htmlTo(person);
    // normal before low, grouped under the category headings
    expect(html.indexOf("Budget")).toBeLessThan(html.indexOf("Low one"));
    expect(html.indexOf("Quarter report")).toBeLessThan(html.indexOf("Low one"));
    expectWords(
      html,
      [
        "3 new notifications in Acme.",
        "Deadlines",
        "Reports",
        "Budget",
        "Quarter report",
        "Ready to read",
        'href="https://app.test/budget/1"',
        "settings/notifications",
      ],
      ["Digest", "Batch", "Bündelung", "Intervall"],
    );
    // only one item has a target: no link for the others
    expect(html.match(/>Open</g)).toHaveLength(1);
  });

  test("a single item says 1 new notification, and the tenant name is the right one", async () => {
    const tenants = [await storedTenant(stack, "Acme"), await storedTenant(stack, "Beta")] as const;
    const person = await member("collected", { tenants });
    const inBeta = { ...person, tenantId: tenants[1] };
    await chooseMode(stack, inBeta, DEADLINE, "collected");
    await queueItem(inBeta, { title: "Only one" });
    await collect(inBeta);
    expect(mailsTo(inBeta).map((mail) => mail.subject)).toEqual(["1 new notification in Beta"]);
    expect(htmlTo(inBeta)).toContain("1 new notification in Beta.");
  });

  test("more notices than one mail lists are counted and the app is linked", async () => {
    const person = await member("collected");
    for (let i = 0; i < 52; i++) await queueItem(person, { title: `Notice ${i}` });
    settings.tenantOrigin = "https://status.customer.test";
    await collect(person);
    expect(await fateOf(person)).toEqual({
      mails: ["52 new notifications in Acme"],
      waiting: 0,
      log: Array(52).fill("skipped:collected_into"),
    });
    expectWords(
      htmlTo(person),
      ["2 more notifications are waiting in the app.", 'href="https://app.test'],
      ["status.customer.test", "Notice 51<"],
    );
  });

  test("title in bold, arrival small, link below", async () => {
    const { html } = await mailWith({ title: "Styled", url: "https://app.test/x" });
    expect(html).toMatch(/<strong>\s*Styled\s*<\/strong>/);
    expect(html.indexOf("Styled")).toBeLessThan(html.indexOf("Open"));
  });
});

describe("the words of a line", () => {
  test.each([
    ["no title", { body: "Details here" }],
    ["an empty title", { title: "", body: "Details here" }],
  ])("%s: a readable name of the kind, never the technical type", async (_case, data) => {
    const { html } = await mailWith(data);
    expect(html).toMatch(/<strong>\s*Deadlines\s*<\/strong>/);
    expectWords(html, ["Details here"], [DEADLINE]);
  });

  const target = { screenId: "contracts:screen:detail", entityId: "7" };

  test.each([
    {
      name: "an own mail template: its words, never those of the in-app list",
      type: OWN_TEMPLATES,
      data: { title: "Contract 7", body: "By Friday" },
      present: ["Something new, please sign in"],
      absent: ["4,200 EUR"],
    },
    {
      name: "an own mail template without a title: the name of the kind, and no text",
      type: NO_TITLE,
      data: { title: "Contract 8", body: "Secret 99 EUR" },
      present: ["Deadlines"],
      absent: ["Secret 99 EUR"],
    },
    {
      name: "variables without title and body: the name of the kind and none of the call's words",
      type: NAME_ONLY,
      data: { who: "Anna", title: "Secret title", body: "Secret 99 EUR" },
      present: ["Deadlines"],
      absent: ["Secret title", "Secret 99 EUR", "4,200 EUR"],
    },
    {
      name: "variables with title and body: both from the call's data",
      type: WITH_WORDS,
      data: { title: "Approve budget", body: "By Friday" },
      present: ["Approve budget", "By Friday"],
      absent: ["4,200 EUR"],
    },
  ])("$name", async ({ type, data, present, absent }) => {
    const linkFor: NotificationLinkFor = (found) => `https://app.test/${found.screenId}`;
    const { html, tenantId } = await mailWith({ ...data, target }, type, linkFor);
    const link = `https://app.test/contracts:screen:detail?notificationTenant=${tenantId}`;
    expectWords(
      html,
      [...present, `href="${link}"`],
      [...absent, "undefined", "Shown in the list"],
    );
  });
});

describe("a line for a substitute", () => {
  test.each([
    ["with the words of the call, the absent person once", WITH_WORDS, "Approve the budget"],
    [
      "from a mail template without a title, the absent person and the kind",
      NO_TITLE,
      ": Deadlines",
    ],
  ])("%s", async (_case, type, words) => {
    const anna = await member("collected", { types: [type], displayName: "Anna Absent" });
    const ben = await member("collected", { types: [type], tenantId: anna.tenantId });
    await enterAbsence(stack, anna, ben, "2026-06-10", "2026-06-30", QUEUED_AT);
    await queueItem(anna, undefined, { type });
    await collect(anna);
    const html = htmlTo(ben);
    expectWords(html, ["Substitute for Anna", words]);
    expect(html.match(/Substitute for/g)).toHaveLength(1);
  });
});

describe("the link of a line", () => {
  const target = { screenId: "app:screen:cases", entityId: "7" };
  const caseLink: NotificationLinkFor = (found) => `https://app.test/cases/${found.entityId}`;

  test("comes from the app's option when the notification only names a target", async () => {
    const askedFor: TenantId[] = [];
    const { html, tenantId } = await mailWith(
      { title: "Case seven", target },
      DEADLINE,
      (found, args) => {
        askedFor.push(args.tenantId);
        return caseLink(found, args);
      },
    );
    expect(html).toContain(`href="https://app.test/cases/7?notificationTenant=${tenantId}"`);
    expect(new Set(askedFor)).toEqual(new Set([tenantId]));
  });

  test("a url of the notification wins over the option", async () => {
    const own = { title: "Own url", target, url: "https://app.test/own" };
    const { html } = await mailWith(own, DEADLINE, caseLink);
    expectWords(html, ['href="https://app.test/own"'], ["/cases/7"]);
  });

  test("an option that throws costs the line its link, not the mail", async () => {
    const { html } = await mailWith({ title: "Case eight", target }, DEADLINE, () => {
      throw new Error("mapping broke");
    });
    expectWords(html, ["Case eight"], ["/cases/"]);
  });

  test.each(["https://", "https://exa mple.com/x"])(
    "%s is no URL and loses its link, the mail goes out",
    async (url) => {
      const person = await memberWithItem({ title: "Broken link", url });
      await queueItem(person, { title: "Good link", url: "https://app.test/good" });
      await collect(person);
      expectWords(htmlTo(person), ["Broken link", "Good link", "https://app.test/good"]);
      expect(htmlTo(person).match(/>Open</g)).toHaveLength(1);
      expect((await fateOf(person)).waiting).toBe(0);
    },
  );
});

describe("sender and footer", () => {
  test("the mail carries the name and reply address the Verwaltung saved", async () => {
    const person = await memberWithItem();
    for (const [key, value] of [
      ["delivery:config:sender-name", "Hausverwaltung Berger"],
      ["delivery:config:reply-to", "post@berger.example"],
    ]) {
      await stack.http.writeOk(
        "config:write:set",
        { key, value, scope: "tenant" },
        adminOf(person),
      );
    }
    await collect(person);
    expect(mailsTo(person)).toHaveLength(1);
    expect(mailsTo(person)[0]).toMatchObject({
      fromName: "Hausverwaltung Berger",
      replyTo: "post@berger.example",
    });
  });

  const reason = "arrive together at fixed times of the day";
  const link = ["Change notification settings", `href="${SETTINGS_URL}"`];

  test("the footer has the reason and the settings link when the app names that address", async () => {
    expectWords((await mailWith()).html, [reason, ...link]);
  });

  test("the footer has only the reason without that address", async () => {
    const person = await memberWithItem();
    settings.settingsUrl = undefined;
    await collect(person);
    expectWords(htmlTo(person), [reason], link);
  });
});
