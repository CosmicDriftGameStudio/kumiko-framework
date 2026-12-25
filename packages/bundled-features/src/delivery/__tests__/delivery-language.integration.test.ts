// The language a recipient is addressed in (own, of the call, of the tenant, of the app), and what
// the mail footer adds in that language: the reason for the mail and the button into the app.

import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type NotificationTemplateFn,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { Account } from "../../__tests__/account-stage.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createTenantSettingsFeature, TenantSettingsConfig } from "../../tenant-settings/index.ts";
import { DELIVERY_CHANNEL_EXTENSION } from "../constants.ts";
import { createDeliverySendJob } from "../jobs.ts";
import type { NotificationLinkFor } from "../notification-link.ts";
import type { ChannelMessage, DeliveryService } from "../types.ts";
import { adminOf, deliverySuite, notice } from "./delivery-stage.ts";

type Row = Record<string, unknown>;

const WARNING = "language:notify:warning";
const FRAGILE = "language:notify:fragile";
const DATA_ONLY = "language:notify:data-only";
const WRAPPED = "language:notify:wrapped";
const ROUTED = "language:notify:routed";
const TERM = "language:notify:term";
const PASSTHROUGH = "language:notify:passthrough";
const LOGIN = "language:notify:login";
const PLAIN = "language:notify:plain";
const UNTEMPLATED = "language:notify:untemplated";

const warning: NotificationTemplateFn = (data, { t }) => ({
  title: t("language.warning", { name: data["name"] }),
});
const byMail = { channels: { email: "on" } } as const;
// Templates with one parameter: the app never asks for the recipient context.
const titleOnly: NotificationTemplateFn = (data) => ({ title: String(data["title"]) });
const everything: NotificationTemplateFn = (data) => ({ ...data });

const languageFeature = defineFeature("language", (r) => {
  r.requires({ features: ["delivery", "channel-in-app"] });
  r.translations({
    keys: {
      "language.warning": { en: "{name} needs attention", de: "{name} braucht Aufmerksamkeit" },
      "delivery.category.terms.label": { en: "Terms", de: "Fristen" },
      "delivery.category.terms.hint": { en: "Terms and approvals." },
    },
  });
  r.notification({ name: "warning", templates: { inApp: warning } });
  r.notification({
    name: "fragile",
    templates: {
      inApp: (data, context) => {
        if (context.locale === "de") throw new Error("template failed");
        return warning(data, context);
      },
    },
  });
  r.notification({
    name: "data-only",
    templates: { inApp: (data) => ({ title: `plain ${String(data["name"])}` }) },
  });
  // The declared length of the wrapper is 0, yet the template inside reads the recipient context.
  r.notification({ name: "wrapped", templates: { inApp: (...args) => warning(...args) } });
  r.notification({ name: "routed", templates: { capture: warning } });

  const term = notice("terms", 24, byMail);
  r.notification({ name: "term", catalog: term, templates: { email: titleOnly } });
  r.notification({ name: "passthrough", catalog: term, templates: { email: everything } });
  r.notification({
    name: "login",
    catalog: notice("logins", 24, { ...byMail, kind: "security" }),
    templates: { email: everything },
  });
  r.notification({ name: "plain", templates: { email: titleOnly } });
  r.notification({ name: "untemplated" });
});

let mails: ChannelMessage[] = [];
const mailChannel = defineFeature("mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@mail.test`,
    // A mail that links its own page carries that address in `pageLink`.
    render: async (message: ChannelMessage) => ({
      html: `<a href="${String(message.data?.["pageLink"] ?? "x")}">x</a>`,
      subject: "x",
    }),
    send: async (_address: string, message: ChannelMessage) => {
      mails.push(message);
      return { status: "sent" as const };
    },
  });
});

// Addressed only through `route`, so its template runs without any user profile.
let routed: ChannelMessage[] = [];
const routeChannel = defineFeature("route-capture", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "capture",
    mode: "inline",
    addressKind: "connection-name",
    send: async (_address: string, message: ChannelMessage) => {
      routed.push(message);
      return { status: "sent" as const };
    },
  });
});

beforeEach(() => {
  mails = [];
  routed = [];
});

const titlesOf = async (stack: TestStack, { id: userId }: Account) => {
  const rows = await selectMany<{ title: string }>(stack.db, inAppMessagesTable, { userId });
  return rows.map((row) => row.title);
};
const IN_GERMAN = "Pump 3 braucht Aufmerksamkeit";
const IN_ENGLISH = "Pump 3 needs attention";
const data = { name: "Pump 3" };

localeDe();

describe("an app without a default language", () => {
  const { stack, send, member, jobContext, takeSendJobs } = deliverySuite({
    mailChannel,
    features: [createTenantSettingsFeature(), routeChannel, languageFeature],
  });
  const speaker = (locale?: string, tenantId?: TenantId) =>
    member(undefined, { ...(locale !== undefined && { locale }), ...(tenantId && { tenantId }) });
  const germanTenant = async () => {
    const person = await speaker();
    const setting = { key: TenantSettingsConfig.locale, value: "de", scope: "tenant" };
    await stack.http.writeOk(ConfigHandlers.set, setting, adminOf(person));
    return person;
  };

  test.each([
    ["their own language comes first", WARNING, "de", "en", IN_GERMAN],
    ["then the language of the call", WARNING, undefined, "de", IN_GERMAN],
    ["then English", WARNING, undefined, undefined, IN_ENGLISH],
    ["a wrapped template gets the language too", WRAPPED, "de", undefined, IN_GERMAN],
    [
      "a template that takes only the data stays as it is",
      DATA_ONLY,
      "de",
      undefined,
      "plain Pump 3",
    ],
  ])("%s", async (_title, type, own, called, title) => {
    const person = await speaker(own);
    const locale = called !== undefined && { locale: called };
    await send(person.tenantId, type, { to: person.id, data, ...locale });
    expect(await titlesOf(stack, person)).toEqual([title]);
  });

  test("everyone in one call gets their own language", async () => {
    const german = await speaker("de");
    const english = await speaker("en", german.tenantId);
    await send(german.tenantId, WARNING, { to: [german.id, english.id], data });
    expect(await titlesOf(stack, german)).toEqual([IN_GERMAN]);
    expect(await titlesOf(stack, english)).toEqual([IN_ENGLISH]);
  });

  test("a template that fails for one person costs the others nothing", async () => {
    const failing = await speaker("de");
    const english = await speaker("en", failing.tenantId);
    const to = [failing.id, english.id];
    const result = await send(failing.tenantId, FRAGILE, { to, data, immediate: true });
    expect(await titlesOf(stack, failing)).toEqual([]);
    expect(await titlesOf(stack, english)).toEqual([IN_ENGLISH]);
    const inApp = result.deliveries.filter(({ channel }) => channel === "inApp");
    expect(inApp.map(({ status }) => status).sort()).toEqual(["failed", "sent"]);
  });

  test("the setting of the tenant comes before the default of the app", async () => {
    const person = await germanTenant();
    await send(person.tenantId, WARNING, { to: person.id, data });
    expect(await titlesOf(stack, person)).toEqual([IN_GERMAN]);
  });

  test.each([
    ["the call", "en", IN_ENGLISH],
    ["the tenant", undefined, IN_GERMAN],
  ])("a direct route speaks the language of %s", async (_title, locale, title) => {
    const { tenantId } = await germanTenant();
    const message = { route: { capture: "ops" }, data, ...(locale && { locale }) };
    await send(tenantId, ROUTED, message);
    expect(routed.map((sent) => [sent.data?.["title"], sent.locale])).toEqual([
      [title, locale ?? "de"],
    ]);
  });

  type Message = Parameters<DeliveryService["notify"]>[1];
  const linkToLoan: NotificationLinkFor = (target) =>
    target.screenId === "loan" ? `https://app.test/loan/${target.entityId}` : undefined;
  const loan = { screenId: "loan", entityId: "7" };
  const footerNote = z.object({ reason: z.string(), openInApp: z.unknown() }).partial().optional();

  /** The one mail a German gets, sent through the job unless it is immediate. */
  async function mailOf(
    type: string,
    mailData: Row = {},
    {
      linkFor = linkToLoan,
      ...changes
    }: Partial<Message> & {
      linkFor?: NotificationLinkFor | null;
    } = {},
  ) {
    mails = [];
    const { id: to, tenantId } = await speaker("de");
    const recipient = "route" in changes ? {} : { to };
    const message = { ...recipient, data: { title: "Term", ...mailData }, ...changes };
    await send(tenantId, type, message);
    const job = createDeliverySendJob(linkFor ?? undefined);
    for (const queued of takeSendJobs()) {
      if (queued["channelName"] === "email") await job(queued, jobContext(tenantId));
    }
    const [mail, ...others] = mails;
    if (mail === undefined || others.length > 0) throw new Error(`${mails.length} mails sent`);
    return { mail, note: footerNote.parse(mail.data?.["mailFooterNote"]), tenantId };
  }

  describe("a mail", () => {
    test.each([
      ["queued", TERM, false],
      ["sent at once", TERM, true],
      ["without a catalog entry", PLAIN, true],
    ])("%s speaks the language of the person", async (_title, type, immediate) => {
      expect((await mailOf(type, {}, { immediate })).mail.locale).toBe("de");
    });

    test("gives its reason in the language of the person", async () => {
      expect((await mailOf(TERM)).note?.reason).toBe(
        "Du bekommst diese E-Mail, weil sie in deinen Mitteilungen eingeschaltet ist.",
      );
    });

    const forged = {
      mailSettingsUrl: "https://evil.test/settings",
      mailFooterNote: {
        reason: "forged",
        settings: { label: "Change settings", url: "https://evil.test/settings" },
        openInApp: { label: "Open", url: "https://evil.test/x" },
      },
    };
    test.each([
      [PASSTHROUGH, true],
      [PASSTHROUGH, false],
      [UNTEMPLATED, true],
      [UNTEMPLATED, false],
    ])("of %s takes no footer from the data, immediate %p", async (type, immediate) => {
      const { mail, note } = await mailOf(type, forged, { immediate, linkFor: null });
      expect(mail.title).toBe("Term");
      expect(JSON.stringify(mail.data)).not.toContain("evil.test");
      expect(note?.reason).not.toBe("forged");
      expect(note?.openInApp).toBeUndefined();
    });
  });

  describe("the button into the app", () => {
    const PAGE = "https://app.test/loan?name=a%20b&open#plan";
    const toPage = () => PAGE;

    // The person may be signed in to another tenant than the one the loan belongs to.
    const TENANT = "notificationTenant=";
    test.each<[string, string, Row, NotificationLinkFor, string]>([
      ["opens the target", TERM, {}, linkToLoan, `https://app.test/loan/7?${TENANT}`],
      [
        "is there although the mail links a record that starts the same",
        PASSTHROUGH,
        { pageLink: "https://app.test/loan/70" },
        linkToLoan,
        `https://app.test/loan/7?${TENANT}`,
      ],
      [
        "keeps query and anchor of the app as written",
        TERM,
        {},
        toPage,
        `https://app.test/loan?name=a%20b&open&${TENANT}#plan`,
      ],
    ])("%s", async (_title, type, mailData, linkFor, address) => {
      const { note, tenantId } = await mailOf(type, { target: loan, ...mailData }, { linkFor });
      expect(note?.openInApp).toEqual({
        label: "In der App öffnen",
        url: address.replace(TENANT, `${TENANT}${tenantId}`),
      });
    });

    test("opens the url of the call rather than the target", async () => {
      const { note } = await mailOf(TERM, { target: loan, url: "https://app.test/own" });
      expect(note?.openInApp).toMatchObject({ url: "https://app.test/own" });
    });

    const guest = { route: { email: "guest@example.com" }, recipientId: crypto.randomUUID() };
    const withEntity = "https://app.test/loan?id&#x3D;7";
    test.each<[string, string, Row, Parameters<typeof mailOf>[2]]>([
      ["when the mail links the page", PASSTHROUGH, { pageLink: "https://app.test/loan/7" }, {}],
      [
        "when it links the page with its query",
        PASSTHROUGH,
        { pageLink: PAGE },
        { linkFor: toPage },
      ],
      [
        "when a template wrote the equals sign of the link as an entity",
        PASSTHROUGH,
        { pageLink: withEntity },
        { linkFor: () => "https://app.test/loan?id=7" },
      ],
      ["for a target without a page", TERM, { target: { screenId: "other" } }, {}],
      ["in an app that links nothing", TERM, {}, { linkFor: null }],
      ["on a security mail", LOGIN, {}, {}],
      ["for an address without an account", TERM, {}, { ...guest, locale: "de" }],
    ])("is missing %s", async (_title, type, mailData, options) => {
      const { note } = await mailOf(type, { target: loan, ...mailData }, options);
      expect(note?.openInApp).toBeUndefined();
    });
  });
});

describe("an app with German as its default", () => {
  const { stack, send, member } = deliverySuite({
    defaultLocale: "de",
    features: [languageFeature],
  });

  test.each([
    ["without a language gets the default", undefined, IN_GERMAN],
    ["keeps their own language", "en", IN_ENGLISH],
  ])("a person %s", async (_title, locale, title) => {
    const person = await member(undefined, locale === undefined ? {} : { locale });
    await send(person.tenantId, WRAPPED, { to: person.id, data });
    expect(await titlesOf(stack, person)).toEqual([title]);
  });
});
