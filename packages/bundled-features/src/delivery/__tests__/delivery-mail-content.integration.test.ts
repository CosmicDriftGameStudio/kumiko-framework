// What the mail program gets once the real mail channel rendered a declared notification: text
// part, sender of the stored template, and rich text without anything that runs. The sender test
// button of the settings says "sent" only when such a mail really went out.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { expectSuccess } from "@cosmicdrift/kumiko-testing/helpers";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { seedSystemTemplate } from "../../template-resolver/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryHandlers } from "../constants.ts";
import { deliverySuite, REPORT } from "./delivery-stage.ts";

const required = { required: true } as const;
const { stack, send, member, mailsTo, attemptsOf, takeSendJobs, runSendJobs, transport } =
  deliverySuite({
    features: [
      defineFeature("content", (r) => {
        r.requires({ features: ["delivery"] });
        r.notification({
          name: "sign-in",
          variables: { actionUrl: templateVariable.link(required) },
          template: { en: { body: '<p><a data-button href="{{actionUrl}}">Sign in</a></p>' } },
          meta: { en: { subject: "Welcome" } },
        });
        r.notification({
          name: "invoice",
          template: { en: { body: "<p>Hello</p>" } },
          meta: { en: { subject: "Hello" } },
        });
        r.notification({
          name: "note",
          variables: {
            note: templateVariable.richText(required),
            plain: templateVariable.text(required),
          },
          template: {
            en: {
              body:
                '<p><span data-variable="note"></span></p>' +
                '<p>Plain: <span data-variable="plain"></span></p>',
            },
          },
          meta: { en: { subject: "Note" } },
        });
      }),
    ],
  });

// The declaration in code has no sender fields; they come from the stored template.
beforeAll(() =>
  seedSystemTemplate(stack.db, {
    slug: "content:notify:invoice",
    kind: "mail",
    locale: "en",
    content: "<p>Hello</p>",
    contentFormat: "html",
    meta: {
      subject: "Hello",
      senderName: "Nordlicht Immobilien GmbH",
      replyTo: "buchhaltung@nordlicht-immobilien.de",
    },
    ifExists: "update",
  }),
);

/** The mail the send job hands to the transport. */
async function mailOf(name: string, data: Record<string, unknown>) {
  const tenantId = await storedTenant(stack);
  const to = `${crypto.randomUUID()}@example.com`;
  await send(tenantId, `content:notify:${name}`, { route: { email: to }, data });
  await runSendJobs(tenantId, takeSendJobs());
  const [mail, ...others] = transport.sent.filter((sent) => sent.to === to);
  expect(others).toEqual([]);
  return { ...mail, html: mail?.html ?? "" };
}

test("the text part carries the link of the button", async () => {
  const mail = await mailOf("sign-in", { actionUrl: "https://app.test/login" });
  expect(mail.text).toContain("https://app.test/login");
  expect(mail.html).toContain('href="https://app.test/login"');
});

test.each([
  ["the template", {}, "buchhaltung@nordlicht-immobilien.de"],
  ["the call, which wins over the template", { replyTo: "a@example.com" }, "a@example.com"],
])("sender name of the template, reply address of %s", async (_title, data, replyTo) => {
  const sender = { fromName: "Nordlicht Immobilien GmbH", replyTo };
  expect(await mailOf("invoice", data)).toMatchObject(sender);
});

describe("rich text", () => {
  test("keeps formatting and links; a text variable with markup stays escaped", async () => {
    const { html } = await mailOf("note", {
      note:
        "<p><strong>fett</strong> <em>kursiv</em></p><ul><li>eins</li></ul>" +
        '<p><a href="https://example.com/doc">Doc</a></p>',
      plain: "<b>not bold</b>",
    });
    for (const kept of [
      "<strong>fett</strong>",
      "<em>kursiv</em>",
      "<li><p>eins</p></li>",
      'href="https://example.com/doc"',
      "&lt;b&gt;not bold&lt;/b&gt;",
    ]) {
      expect(html).toContain(kept);
    }
    expect(html).not.toContain("<b>not bold</b>");
  });

  test("scripts, event handlers and javascript links never arrive as live markup", async () => {
    const { html } = await mailOf("note", {
      note:
        '<p onclick="steal()">hi</p><script>steal()</script>' +
        '<a href="javascript:steal()">x</a>',
      plain: "ok",
    });
    expect(html).toContain("hi");
    expect(html).not.toMatch(/<script|<p onclick|href="javascript:/);
  });
});

describe("the sender test", () => {
  const { sendSenderTest, recordMailFeedback } = DeliveryHandlers;
  const FAILED = { i18nKey: "delivery.errors.senderTestFailed" };

  test("succeeds once a mail went to the own address of the admin", async () => {
    const admin = await member(undefined, { roles: ["TenantAdmin"] });
    expect(await stack.http.writeOk(sendSenderTest, {}, admin)).toMatchObject({ kind: "sent" });
    expect(mailsTo(admin)).toHaveLength(1);
  });

  test("fails when an earlier mail to that address bounced", async () => {
    const admin = await member(undefined, { roles: ["TenantAdmin"] });
    await send(admin.tenantId, REPORT, { to: admin.id, data: { title: "Report", body: "Done" } });
    await runSendJobs(admin.tenantId);
    const [bounced] = await attemptsOf(admin, REPORT);
    const feedback = {
      deliveryAttemptId: bounced?.id,
      outcome: "undeliverable",
      blocksAddress: true,
      providerEventId: `bounce-${admin.id}`,
    };
    const provider = createSystemUser(SYSTEM_TENANT_ID);
    expectSuccess(await stack.dispatcher.write(recordMailFeedback, feedback, provider));

    expect(await stack.http.writeErr(sendSenderTest, {}, admin)).toMatchObject(FAILED);
    expect(mailsTo(admin)).toHaveLength(1);
  });

  describe("in an app that cannot render mails", () => {
    const sentTo: string[] = [];
    const brokenMail = defineFeature("broken-mail", (r) => {
      r.requires({ features: ["delivery"] });
      r.applyExtension({
        name: DELIVERY_CHANNEL_EXTENSION,
        entity: "email",
        mode: "queued",
        resolve: async (userId: string) => `${userId}@mail.test`,
        render: async () => {
          throw new Error("no mail template renderer");
        },
        send: async (address: string) => {
          sentTo.push(address);
          return { status: "sent" as const };
        },
      });
    });
    const broken = deliverySuite({ mailChannel: brokenMail });

    test("fails, and nothing went out", async () => {
      const admin = await broken.member(undefined, { roles: ["TenantAdmin"] });
      const refused = await broken.stack.http.writeErr(sendSenderTest, {}, admin);
      expect(refused).toMatchObject(FAILED);
      expect(sentTo).toEqual([]);
    });
  });
});
