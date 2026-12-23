// Both run the real write rules and the real mail renderer; nothing is stored.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { runAsAgentToolCallEntry } from "@cosmicdrift/kumiko-framework/internal/request-context";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { maskRecipientAddress } from "../../delivery/mask-recipient-address.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { createMailFoundationFeature } from "../../mail-foundation/feature.ts";
import { tenantMailTransport } from "../../mail-foundation/index.ts";
import {
  createMailTransportInMemoryFeature,
  getInbox,
} from "../../mail-transport-inmemory/index.ts";
import { seedNotificationTemplates } from "../seeding.ts";
import {
  DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY,
  TEST_MAIL_NOTIFICATION_TYPE,
} from "../web/constants.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import {
  layout,
  mail,
  mailerFeature,
  mailRenderer,
  PDF_FILE,
  pdf,
  says,
  templateSuite,
} from "./template-stage.ts";

const INVOICE = "inv-mailer:notify:invoice";
const LOCKED_MAIL = "inv-mailer:notify:locked";
const INCIDENT = "status-mailer:notify:incident";
const NOTICE = "status-mailer:notify:account-notice";
const NUMBER = '<span data-variable="invoiceNumber"></span>';
const LOGO = '<img data-resource="logo" alt="Logo">';

const mails = defineFeature("mail-texts", (r) => {
  r.translations({
    keys: { "mail-texts:example.headline": { de: "Neue Rechnung", en: "New invoice" } },
  });
});
const invoiceMailer = mailerFeature("inv-mailer", {
  invoice: {
    variables: {
      invoiceNumber: templateVariable.text({ required: true, example: "RE-2026-001" }),
      headline: templateVariable.text({ example: "mail-texts:example.headline" }),
      dueDate: templateVariable.date({ example: "2026-03-15" }),
      total: templateVariable.money({ example: { amount: 11900, currency: "EUR" } }),
      positions: templateVariable.list(
        { label: templateVariable.text(), price: templateVariable.money() },
        {
          example: [
            { label: "Beratung", price: 10000 },
            { label: "Lizenz", price: 1900 },
            { label: "Dritte Zeile", price: 1 },
          ],
        },
      ),
    },
    template: {
      de: {
        body: [
          `<p>Rechnung ${NUMBER}, fällig <span data-variable="dueDate"></span></p>`,
          '<p>Summe <span data-variable="total"></span></p>',
          '<table><tbody><tr data-each="positions">',
          '<td><p><span data-variable="label"></span></p></td>',
          '<td><p><span data-variable="price"></span></p></td>',
          "</tr></tbody></table>",
        ].join(""),
      },
    },
    meta: { de: { subject: "Rechnung {{invoiceNumber}}" } },
  },
  locked: {
    template: { de: { body: "<p>Gesperrt</p>" } },
    meta: { de: { subject: "Gesperrt" } },
  },
});
const status = {
  template: { de: { body: "<p>Something happened.</p>" } },
  meta: { de: { subject: "Status update" } },
};
const statusMailer = mailerFeature("status-mailer", {
  incident: { ...status, tenantTransport: true },
  "account-notice": status,
});

const transport = createInMemoryTransport();
const addressOf = (userId: string) => `${userId}@preview.test`;
const withoutAddress = userOfNewTenant(["SystemAdmin"]);
const tenantsWithStoppedMail = new Set<string>();

const { stack, as, system, inSystemTenant, storedFile, seedRow, forgetFile, freshSlug } =
  templateSuite({
    openSlugs: [INVOICE, INCIDENT, NOTICE, "default"],
    identity: true,
    files: { storageProvider: createInMemoryFileProvider() },
    features: [
      ...mailRenderer(),
      createDeliveryFeature(),
      createMailFoundationFeature(),
      createMailTransportInMemoryFeature(),
      createChannelEmailFeature({
        transport,
        tenantTransport: tenantMailTransport,
        resolveEmail: async (userId) => (userId === withoutAddress.id ? null : addressOf(userId)),
      }),
      mails,
      invoiceMailer,
      statusMailer,
    ],
    extraContext: (deps) =>
      createDeliveryTestContext(deps, {
        isChannelKilled: async (tenantId, channel) =>
          channel === "email" && tenantsWithStoppedMail.has(tenantId),
      }),
  });

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  const column = "<mj-text>SYSTEM_LAYOUT_MARKER</mj-text><mj-raw>{{{content}}}</mj-raw>";
  const section = `<mj-section><mj-column>${column}</mj-column></mj-section>`;
  await system.saveSystem(
    layout("mail-layout", "default", {
      content: `<mjml><mj-body>${section}</mj-body></mjml>`,
      contentFormat: "mjml",
      meta: {},
    }),
  );
});
beforeEach(() => {
  transport.sent.length = 0;
  transport.failNext = null;
});

type Caller = ReturnType<typeof as>;
type Check = { code: string; ok: boolean; params?: { missing?: string[] } };
type Preview = {
  kind: string;
  subject: string | null;
  html: string;
  displayHtml: string;
  checks: Check[];
  layout: { slug: string; regions: { header: string; footer: string } } | null;
  sampleValues: Record<string, unknown>;
  attachments: object[];
};

const STORED = { slug: INVOICE, kind: "mail", locale: "de" };
const STORED_MAIL = { slug: INVOICE, locale: "de" };
const draft = (content: string, more: object = {}) => ({
  ...STORED,
  content,
  meta: { subject: "Entwurf {{invoiceNumber}}" },
  ...more,
});
const HEADLINE = draft('<p><span data-variable="headline"></span></p>', {
  meta: { subject: "{{headline}} {{invoiceNumber}}" },
});
const preview = (caller: Caller, input: object) => caller.call<Preview>("preview", input);
const sendTest = (caller: Caller, input: object) =>
  caller.call<{ subject: string; checks: Check[] }>("sendTest", input);
const checkOf = ({ checks }: Preview, code: string) => checks.find((check) => check.code === code);
const missingIn = (html: string | undefined, ...texts: string[]) =>
  texts.filter((text) => !html?.includes(text));

const addLogo = async (caller: Caller, templateId: string) =>
  caller.call("resourceUpload", {
    templateId,
    key: "logo",
    sourceFileRefId: await caller.uploadImage(),
  });
const addOffer = async (caller: Caller, templateId: string, more: object = {}) =>
  caller.call<{ fileRefId: string }>("resourceUpload", {
    templateId,
    key: "offer",
    purpose: "attachment",
    fileName: "offer.pdf",
    sourceFileRefId: await caller.uploadPdf(),
    ...more,
  });
/** The tenant's own invoice mail with a logo and an attached PDF; its file id. */
const ownMailWithFiles = async (caller: Caller, status: "active" | "draft") => {
  const content = `<p>${LOGO}</p><p>Rechnung ${NUMBER}</p>`;
  const meta = { subject: "Rechnung {{invoiceNumber}}" };
  const { id } = await caller.save(mail(INVOICE, { content, meta, status }));
  await addLogo(caller, id);
  return (await addOffer(caller, id)).fileRefId;
};
const WITH_LOGO = draft(`<p>${LOGO}</p><p>ENTWURF ${NUMBER}</p>`);
const OFFER = { kind: "file", name: "offer.pdf", sizeBytes: PDF_FILE.length };

describe("the preview of a mail", () => {
  test("a stored mail renders with sample values and every list row", async () => {
    const { subject, html, checks } = await preview(as(), STORED);
    expect(subject).toBe("Rechnung RE-2026-001");
    const texts = ["RE-2026-001", "15. März 2026", "Beratung", "Lizenz", "Dritte Zeile"];
    expect(missingIn(html, ...texts)).toEqual([]);
    expect(checks.filter(({ ok }) => !ok)).toEqual([]);
  });

  test("a translated example comes in the language of the edited tab", async () => {
    const admin = as();
    const german = await preview(admin, HEADLINE);
    expect(german.subject).toBe("Neue Rechnung RE-2026-001");
    expect(german.html).toContain("Neue Rechnung");
    expect(german.sampleValues["headline"]).toBe("Neue Rechnung");
    const english = await preview(admin, { ...HEADLINE, locale: "en" });
    expect(english.subject).toBe("New invoice RE-2026-001");
  });

  test("an edited body replaces the stored one and is not saved", async () => {
    const admin = as();
    const edited = await preview(admin, draft(`<p>ENTWURF ${NUMBER}</p>`));
    expect(edited.subject).toBe("Entwurf RE-2026-001");
    expect(edited.html).toContain("ENTWURF RE-2026-001");
    expect(edited.html).not.toContain("Beratung");
    expect((await preview(admin, STORED)).html).toContain("Beratung");
  });

  test.each([
    [
      "an image without a file",
      draft(`<p>${NUMBER}</p><img data-resource="missing-logo">`),
      "resources_resolved",
      ["missing-logo"],
    ],
    [
      "no required placeholder",
      draft("<p>ohne Nummer</p>", { meta: { subject: "Ohne" } }),
      "required_placeholders",
      ["invoiceNumber"],
    ],
  ])("a body with %s fails its check", async (_, input, code, missing) => {
    expect(checkOf(await preview(as(), input), code)).toMatchObject({
      ok: false,
      params: { missing },
    });
  });

  test("given variables replace their examples, the others stay", async () => {
    const variables = { invoiceNumber: "RE-OVERRIDE-7" };
    const result = await preview(as(), { ...STORED, variables });
    expect(result.subject).toBe("Rechnung RE-OVERRIDE-7");
    expect(missingIn(result.html, "RE-OVERRIDE-7", "15. März 2026", "Beratung")).toEqual([]);
    expect(result.sampleValues).toMatchObject({ ...variables, dueDate: "2026-03-15" });
  });

  test("a given text is escaped", async () => {
    const variables = { invoiceNumber: "<script>alert(1)</script>" };
    const { html } = await preview(as(), { ...STORED, variables });
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;");
  });

  const user = as(userOfNewTenant(["User"]));
  test.each<[string, Caller, object, string]>([
    ["the role User", user, STORED, "403 access_denied"],
    [
      "a script",
      as(),
      draft(`<p>${NUMBER}</p><script>alert(1)</script>`),
      "400 validation_error content:script_element",
    ],
    [
      "a wrong amount",
      as(),
      { ...STORED, variables: { total: "viel" } },
      "400 validation_error variables.total:invalid_union",
    ],
    [
      "a wrong date",
      as(),
      { ...STORED, variables: { dueDate: "morgen" } },
      "400 validation_error variables.dueDate:invalid_union",
    ],
    [
      "an undeclared variable",
      as(),
      { ...STORED, variables: { nope: "x" } },
      "400 validation_error variables:unrecognized_keys",
    ],
  ])("refuses %s", async (_, caller, input, refusal) => {
    expect(await caller.refusal("preview", input)).toBe(refusal);
  });

  // Such a row predates the layout rules, so it is stored past them.
  test("a stored tenant layout that breaks the rules gives way to the system layout", async () => {
    const admin = as();
    const header = '<div data-header><a href="javascript:alert(1)">x</a></div>';
    const footer = "<div data-footer><p>TENANT_FOOTER_MARKER</p></div>";
    const content = `${header}<div data-content></div>${footer}`;
    const { tenantId } = admin.user;
    await seedRow({ ...layout("mail-layout", "default", { content }), tenantId });
    const { html } = await preview(admin, STORED);
    expect(html).toContain("SYSTEM_LAYOUT_MARKER");
    expect(html).not.toContain("TENANT_FOOTER_MARKER");
    expect(html).not.toContain("javascript:");
  });
});

describe("the preview of a document", () => {
  const frame = (slug: string, header: string, more: object = {}) =>
    layout("pdf-layout", slug, {
      content: [
        `<div data-header><p>${header}</p></div><div data-content></div>`,
        "<div data-footer><p>PDF_FOOTER</p></div>",
      ].join(""),
      ...more,
    });
  const edited = (slug: string, more: object = {}) => ({
    slug,
    kind: "document-pdf",
    locale: "de",
    content: "<p>Vertragstext</p>",
    ...more,
  });

  test("returns the body and the regions of its layout", async () => {
    const layoutSlug = freshSlug();
    await system.saveSystem(frame(layoutSlug, "PDF_HEADER"));
    const result = await preview(as(), edited(freshSlug(), { meta: { layoutSlug } }));
    expect(result).toMatchObject({
      kind: "document-pdf",
      subject: null,
      html: expect.stringContaining("Vertragstext"),
      layout: {
        slug: layoutSlug,
        regions: {
          header: expect.stringContaining("PDF_HEADER"),
          footer: expect.stringContaining("PDF_FOOTER"),
        },
      },
    });
  });

  test("shows a layout that is only a draft while the body is edited, else not", async () => {
    const admin = as();
    const [slug, layoutSlug] = [freshSlug(), freshSlug()];
    const meta = { layoutSlug };
    await admin.save(frame(layoutSlug, "DRAFT_HEADER", { status: "draft" }));
    await admin.save(pdf(slug, { meta, status: "active" }));
    expect((await preview(admin, edited(slug, { meta }))).layout).toMatchObject({
      slug: layoutSlug,
      regions: { header: expect.stringContaining("DRAFT_HEADER") },
    });
    const stored = await preview(admin, { slug, kind: "document-pdf", locale: "de" });
    expect(stored.layout).toBeNull();
  });

  test("without a layout of its own shows the open draft of the default layout", async () => {
    const admin = as();
    const slug = freshSlug();
    await admin.save(frame(slug, "ACTIVE_HEADER", { status: "active" }));
    const key = DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY;
    await admin.call(ConfigHandlers.set, { key, value: slug, scope: "tenant" });
    const blocks = [{ type: "paragraph", text: "DRAFT_HEADER" }];
    const header = { slug, kind: "pdf-layout", region: "header" };
    await admin.patch(header, [{ op: "replaceBody", blocks }]);
    expect((await preview(admin, edited(freshSlug()))).layout).toMatchObject({
      slug,
      regions: { header: expect.stringContaining("DRAFT_HEADER") },
    });
  });
});

describe("the files in a preview", () => {
  test.each([
    ["a stored mail", "active", STORED],
    ["an edited draft", "draft", WITH_LOGO],
  ] as const)("%s shows its logo and lists its attachment", async (_, status, input) => {
    const admin = as();
    await ownMailWithFiles(admin, status);
    const result = await preview(admin, input);
    expect(result.html).toContain("cid:logo");
    expect(result.displayHtml).toContain("data:image/");
    expect(result.displayHtml).not.toContain("cid:logo");
    expect(result.attachments).toContainEqual(OFFER);
    expect(result.attachments).toContainEqual(
      expect.objectContaining({ kind: "inline", name: "logo" }),
    );
    expect(checkOf(result, "resources_resolved")?.ok).toBe(true);
  });

  test("those of another tenant's mail are not used", async () => {
    await ownMailWithFiles(as(), "draft");
    const result = await preview(as(), WITH_LOGO);
    expect(result.attachments).toEqual([]);
    expect(checkOf(result, "resources_resolved")?.ok).toBe(false);
  });

  test("a linked PDF is listed under its rendered name", async () => {
    const admin = as();
    const templateSlug = freshSlug();
    await system.saveSystem(pdf(templateSlug));
    const content = `<p>Rechnung ${NUMBER}</p>`;
    const { id: templateId } = await admin.save(mail(INVOICE, { content, status: "draft" }));
    const fileName = "rechnung-{{invoiceNumber}}.pdf";
    const link = { templateId, key: "invoice", templateSlug, fileName };
    await admin.call("resourceLinkPdf", link);
    const result = await preview(admin, draft(content));
    expect(result.attachments).toEqual([
      { kind: "rendered-pdf", name: "rechnung-RE-2026-001.pdf", templateSlug },
    ]);
    expect(checkOf(result, "size_under_cap")?.ok).toBe(true);
  });

  test("the system mail's logo shows until the tenant has a mail of its own", async () => {
    const admin = as();
    const slug = freshSlug();
    const input = { ...STORED, slug, content: `<p>${LOGO}</p>`, meta: { subject: "Hallo" } };
    const { id } = await inSystemTenant.saveSystem(mail(slug, { content: input.content }));
    await addLogo(inSystemTenant, id);
    const borrowed = await preview(admin, input);
    expect(missingIn(borrowed.html, "cid:logo")).toEqual([]);
    expect(checkOf(borrowed, "resources_resolved")?.ok).toBe(true);

    await admin.save(mail(slug, { status: "draft" }));
    const own = await preview(admin, input);
    expect(own.html).not.toContain("cid:logo");
    expect(own.attachments).toEqual([]);
    expect(checkOf(own, "resources_resolved")?.ok).toBe(false);
  });

  test("the attachment of a locked mail is not offered", async () => {
    const admin = as();
    const forTenant = { tenantIdOverride: admin.user.tenantId };
    const own = mail(LOCKED_MAIL, says("Eigen", { status: "active", ...forTenant }));
    await addOffer(system, (await system.save(own)).id, forTenant);
    const input = { slug: LOCKED_MAIL, kind: "mail", locale: "de", ...says("Entwurf") };
    expect((await preview(admin, input)).attachments).toEqual([]);
  });
});

describe("a test mail", () => {
  const sentAttachments = () => transport.sent[0]?.attachments ?? [];

  test("brings the edited mail to the caller's own address, marked as a test", async () => {
    const admin = as();
    // A recipient in the payload changes nothing.
    const input = draft(`<p>ENTWURF ${NUMBER}</p>`, { to: "x@evil.test" });
    const subject = "[TEST] Entwurf RE-2026-001";
    expect((await sendTest(admin, input)).subject).toBe(subject);
    expect(transport.sent).toEqual([
      expect.objectContaining({
        to: addressOf(admin.user.id),
        subject,
        html: expect.stringContaining("ENTWURF RE-2026-001"),
      }),
    ]);
  });

  test.each([
    ["a stored mail", STORED_MAIL, "[TEST] Rechnung RE-2026-001", "Beratung"],
    [
      "given variables",
      { ...STORED_MAIL, variables: { invoiceNumber: "RE-OVERRIDE-9" } },
      "[TEST] Rechnung RE-OVERRIDE-9",
      "RE-OVERRIDE-9",
    ],
    ["a translated example", HEADLINE, "[TEST] Neue Rechnung RE-2026-001", "Neue Rechnung"],
    [
      "prefixSubject false",
      { ...STORED_MAIL, prefixSubject: false },
      "Rechnung RE-2026-001",
      "RE-2026-001",
    ],
  ])("is sent with %s", async (_, input, subject, text) => {
    expect((await sendTest(as(), input)).subject).toBe(subject);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({ subject, html: expect.stringContaining(text) });
  });

  test("has the sender name and the reply address of the mail", async () => {
    const sender = {
      senderName: "Nordlicht Immobilien GmbH",
      replyTo: "buchhaltung@nordlicht-immobilien.de",
    };
    await sendTest(as(), draft("<p>x</p>", { meta: { subject: "Entwurf", ...sender } }));
    expect(transport.sent).toEqual([
      expect.objectContaining({ fromName: sender.senderName, replyTo: sender.replyTo }),
    ]);
  });

  test.each([
    ["the stored mail's files", "active", STORED_MAIL, ["file", "inline"]],
    ["the draft's files", "draft", WITH_LOGO, ["file", "inline"]],
    [
      "the files with includeAttachments",
      "draft",
      { ...WITH_LOGO, includeAttachments: true },
      ["file", "inline"],
    ],
    [
      "only the logo without includeAttachments",
      "draft",
      { ...WITH_LOGO, includeAttachments: false },
      ["inline"],
    ],
  ] as const)("carries %s", async (_, status, input, kinds) => {
    const admin = as();
    const fileRefId = await ownMailWithFiles(admin, status);
    await sendTest(admin, input);
    expect(
      sentAttachments()
        .map(({ kind }) => kind)
        .sort(),
    ).toEqual([...kinds]);
    const offers = sentAttachments().filter(({ kind }) => kind === "file");
    const { bytes } = await storedFile(fileRefId);
    expect(Buffer.from(bytes)).toEqual(PDF_FILE);
    for (const { fileName, content } of offers) {
      expect(fileName).toBe("offer.pdf");
      expect(Buffer.from(content)).toEqual(PDF_FILE);
    }
  });

  const user = as(userOfNewTenant(["User"]));
  const badReply = { meta: { subject: "Entwurf", replyTo: "not-an-address" } };
  test.each<[string, Caller, object, string]>([
    ["the role User", user, STORED_MAIL, "403 access_denied"],
    [
      "a script",
      as(),
      draft("<p>x</p><script>alert(1)</script>"),
      "400 validation_error content:script_element",
    ],
    [
      "a wrong amount",
      as(),
      { ...STORED_MAIL, variables: { total: "viel" } },
      "400 validation_error variables.total:invalid_union",
    ],
    [
      "a reply address that is none",
      as(),
      draft("<p>x</p>", badReply),
      "400 validation_error meta.replyTo:invalid_meta",
    ],
  ])("is not sent for %s", async (_, caller, input, refusal) => {
    expect(await caller.refusal("sendTest", input)).toBe(refusal);
    expect(transport.sent).toEqual([]);
  });

  test("is not sent when the attached file is gone", async () => {
    const admin = as();
    await forgetFile(await ownMailWithFiles(admin, "active"));
    expect(await admin.error("sendTest", STORED_MAIL)).toMatchObject({
      details: { reason: "template_test_mail_failed", code: "not_sent" },
    });
    expect(transport.sent).toEqual([]);
  });

  test("is limited to ten per hour", async () => {
    const admin = as();
    for (let count = 0; count < 10; count += 1) await sendTest(admin, STORED_MAIL);
    expect(await admin.error("sendTest", STORED_MAIL)).toMatchObject({ httpStatus: 429 });
    expect(transport.sent).toHaveLength(10);
  });
});

// A test mail takes the way of the real one: a tenant's own mail provider gets it.
describe("the way of a test mail", () => {
  const adminWithProvider = async () => {
    const admin = as();
    const key = "mail-foundation:config:provider";
    await admin.call(ConfigHandlers.set, { key, value: "inmemory" });
    return admin;
  };
  const receivedBy = ({ user }: Caller) => ({
    tenant: getInbox(user.tenantId).map(({ to }) => to),
    app: transport.sent.map(({ to }) => to),
  });
  const attemptsOf = ({ user }: Caller) =>
    selectMany<{ recipientAddress: string | null }>(stack.db, deliveryAttemptsTable, {
      notificationType: TEST_MAIL_NOTIFICATION_TYPE,
      recipientId: user.id,
    });
  const NOTICE_MAIL = { slug: NOTICE, locale: "de" };

  test.each([
    ["a tenant's notification", () => ({ slug: INCIDENT, locale: "de" }), "tenant"],
    ["an app notification", () => NOTICE_MAIL, "app"],
    [
      "a mail that is no notification",
      () => ({ slug: freshSlug(), locale: "de", ...says("Draft") }),
      "app",
    ],
  ])("%s leaves through its own transport", async (_, input, transportName) => {
    const admin = await adminWithProvider();
    await sendTest(admin, input());
    const sent = { tenant: [], app: [], [transportName]: [addressOf(admin.user.id)] };
    expect(receivedBy(admin)).toEqual(sent);
  });

  test("the editor learns which mail leaves through the tenant's provider", async () => {
    const admin = as();
    for (const [slug, tenantTransport] of [
      [INCIDENT, true],
      [NOTICE, false],
    ] as const) {
      expect(await admin.call<object>("usage", { slug, kind: "mail" })).toMatchObject({
        usedBy: [{ qualifiedName: slug, tenantTransport }],
      });
    }
  });

  const asAgent = ({ user }: Caller) =>
    runAsAgentToolCallEntry(() =>
      stack.dispatcher.write(TemplateResolverHandlers.sendTest, NOTICE_MAIL, user),
    );

  test.each([
    ["the editor", (admin: Caller) => sendTest(admin, NOTICE_MAIL)],
    ["an agent", asAgent],
  ])("one sent by %s is logged with a masked address", async (_, send) => {
    const admin = await adminWithProvider();
    const address = addressOf(admin.user.id);
    await send(admin);
    expect(receivedBy(admin)).toEqual({ tenant: [], app: [address] });
    const recipientAddress = maskRecipientAddress(address);
    expect(recipientAddress).not.toBe(address);
    expect(await attemptsOf(admin)).toEqual([
      expect.objectContaining({ channel: "email", status: "sent", error: null, recipientAddress }),
    ]);
  });

  const FAILED = [
    expect.objectContaining({ channel: "email", status: "failed", error: "channel_error" }),
  ];

  // The log entry outlives the handler's transaction, which rolls back.
  test("a failed one is logged and does not leak the cause", async () => {
    const admin = await adminWithProvider();
    transport.failNext = { message: "smtp refused user@secret.test" };
    const error = await admin.error("sendTest", NOTICE_MAIL);
    expect(error).toMatchObject({
      details: { reason: "template_test_mail_failed", code: "channel_error" },
    });
    expect(JSON.stringify(error)).not.toContain("secret.test");
    expect(receivedBy(admin)).toEqual({ tenant: [], app: [] });
    expect(await attemptsOf(admin)).toEqual(FAILED);
  });

  test("a failed one of an agent is logged", async () => {
    const admin = await adminWithProvider();
    transport.failNext = { message: "smtp refused" };
    expect((await asAgent(admin)).isSuccess).toBe(false);
    expect(await attemptsOf(admin)).toEqual(FAILED);
  });

  test("an emergency stop of email sends nothing and logs it as skipped", async () => {
    const admin = await adminWithProvider();
    tenantsWithStoppedMail.add(admin.user.tenantId);
    expect(await admin.refusal("sendTest", NOTICE_MAIL)).toBe(
      "422 unprocessable template_test_mail_failed",
    );
    expect(receivedBy(admin)).toEqual({ tenant: [], app: [] });
    expect(await attemptsOf(admin)).toEqual([
      expect.objectContaining({ channel: "email", status: "skipped", error: "channel_disabled" }),
    ]);
  });
});

describe("send-test-status", () => {
  test("says a test mail can be sent, without the address", async () => {
    const user = userOfNewTenant(["SystemAdmin"]);
    const response = await stack.http.query(TemplateResolverQueries.sendTestStatus, {}, user);
    const answer = await response.text();
    expect(JSON.parse(answer).data).toEqual({ canSend: true, reason: null });
    expect(answer).not.toContain(addressOf(user.id));
  });

  test("names a missing address", async () => {
    const answer = await as(withoutAddress).call<object>("sendTestStatus");
    expect(answer).toEqual({ canSend: false, reason: "no_address" });
  });

  describe("without the email channel", () => {
    const plain = templateSuite({ openSlugs: "none" });
    test("names the missing channel", async () => {
      const answer = await plain.system.call<object>("sendTestStatus");
      expect(answer).toEqual({ canSend: false, reason: "no_channel" });
    });
  });
});
