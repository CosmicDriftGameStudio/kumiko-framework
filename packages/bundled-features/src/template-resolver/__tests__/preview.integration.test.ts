// Preview and test mail run the real write gates and the real mail renderer; nothing is stored.
// The stack mirrors a production mail setup: delivery + channel-email with an in-memory transport.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  expectErrorIncludes,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigAccessorFactory } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import { seedNotificationTemplates } from "../seeding.ts";
import { templateResourceEntity, templateResourcesTable } from "../table.ts";
import { DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY, SYSTEM_TENANT_ID } from "../web/constants.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

const TENANT_EDITABLE = tenantEditableTemplates(
  ["mail-layout", "pdf-layout", "mail", "document-pdf"],
  [
    "default",
    "contract-frame",
    "contract",
    "draft-frame",
    "default-frame",
    "framed",
    "viel",
    "morgen",
    "x",
    "inv-mailer:notify:invoice",
    "preview:system-logo-only",
  ],
);

const LOCALE = "de";
const SLUG = "inv-mailer:notify:invoice";
const emailTransport = createInMemoryTransport();
const fileProvider = createInMemoryFileProvider();
const addressOf = (userId: string): string => `${userId}@preview.test`;

const invMailer = defineFeature("inv-mailer", (r) => {
  r.writeHandler({
    name: "create",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.notification({
    name: "invoice",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
    variables: {
      invoiceNumber: templateVariable.text({ required: true, example: "RE-2026-001" }),
      headline: templateVariable.text({ example: "inv-mailer:mail.example.headline" }),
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
          '<p>Rechnung <span data-variable="invoiceNumber"></span>, fällig <span data-variable="dueDate"></span></p>',
          '<p>Summe <span data-variable="total"></span></p>',
          '<table><tbody><tr data-each="positions"><td><p><span data-variable="label"></span></p></td><td><p><span data-variable="price"></span></p></td></tr></tbody></table>',
        ].join(""),
      },
    },
    meta: { de: { subject: "Rechnung {{invoiceNumber}}" } },
  });
  r.notification({
    name: "locked",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
    template: { de: { body: "<p>Gesperrt</p>" } },
    meta: { de: { subject: "Gesperrt" } },
  });
  r.translations({
    keys: {
      "inv-mailer:mail.example.headline": { de: "Neue Rechnung", en: "New invoice" },
    },
  });
});

const adminOf = (id: number) =>
  createTestUser({ id, roles: ["TenantAdmin"], tenantId: testTenantId(id) });

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();

  return {
    files: { storageProvider: fileProvider },
    features: [
      createFilesFeature(),
      ...identityFeatures(),
      createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE }),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async (userId) => addressOf(userId),
      }),
      invMailer,
    ],
    extraContext: (deps) => {
      const resolver = createConfigResolver();
      return {
        ...createDeliveryTestContext(deps),
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      };
    },
  };
});

const upsertSystem = (input: Record<string, unknown>) =>
  stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.upsertSystem,
    { locale: LOCALE, contentFormat: "html", variableSchema: {}, ...input },
    TestUsers.systemAdmin,
  );

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  await upsertSystem({
    slug: "default",
    kind: "mail-layout",
    content:
      "<mjml><mj-body><mj-section><mj-column><mj-text>SYSTEM_LAYOUT_MARKER</mj-text><mj-raw>{{{content}}}</mj-raw></mj-column></mj-section></mj-body></mjml>",
    contentFormat: "mjml",
    meta: {},
    linkedResources: {},
  });
  await upsertSystem({
    slug: "contract-frame",
    kind: "pdf-layout",
    content:
      "<div data-header><p>PDF_HEADER</p></div><div data-content></div><div data-footer><p>PDF_FOOTER</p></div>",
    linkedResources: {},
  });
});

beforeEach(async () => {
  emailTransport.sent.length = 0;
  await stack.redis.flushNamespace();
});

type Admin = ReturnType<typeof adminOf>;
type Check = { code: string; ok: boolean; params?: { missing?: string[] } };
type Preview = {
  kind: string;
  subject: string | null;
  html: string;
  text: string | null;
  checks: Check[];
  layout: { slug: string; scope: string; regions: { header: string; footer: string } } | null;
};
type SampledPreview = Preview & { sampleValues: Record<string, unknown> };
type AttachmentPreview = Preview & {
  displayHtml: string;
  attachments: Array<{ kind: string; name: string; sizeBytes: number }>;
};

const STORED_MAIL = { slug: SLUG, kind: "mail", locale: LOCALE };
const STORED_TEST_MAIL = { slug: SLUG, locale: LOCALE };
const NUMBER_ONLY_BODY = '<p><span data-variable="invoiceNumber"></span></p>';

const checkOf = (preview: Preview, code: string): Check | undefined =>
  preview.checks.find((check) => check.code === code);

const mailDraft = (content: string, extra: Record<string, unknown> = {}) => ({
  slug: SLUG,
  kind: "mail" as const,
  locale: LOCALE,
  content,
  meta: { subject: "Entwurf {{invoiceNumber}}" },
  ...extra,
});

function previewOf<T = Preview>(input: Record<string, unknown>, admin: Admin): Promise<T> {
  return stack.http.queryOk<T>(TemplateResolverQueries.preview, input, admin);
}

const previewErr = (input: Record<string, unknown>, admin: Admin) =>
  stack.http.queryErr(TemplateResolverQueries.preview, input, admin);

function sendTest<T = unknown>(input: Record<string, unknown>, admin: Admin): Promise<T> {
  return stack.http.writeOk<T>(TemplateResolverHandlers.sendTest, input, admin);
}

const sendTestErr = (input: Record<string, unknown>, admin: Admin) =>
  stack.http.writeErr(TemplateResolverHandlers.sendTest, input, admin);

const upsertTenant = (input: Record<string, unknown>, as: Admin) =>
  stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.upsertTenant,
    { locale: LOCALE, contentFormat: "html", variableSchema: {}, ...input },
    as,
  );

const systemDb = (tenantId: Admin["tenantId"]) =>
  createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test seeds system-tenant templates",
  });

const userOf = (id: number) => createTestUser({ id, roles: ["User"], tenantId: testTenantId(id) });

describe("template-resolver :: preview query", () => {
  test("a stored system-only template renders with sample values and three list rows", async () => {
    const preview = await previewOf(STORED_MAIL, adminOf(21));

    expect(preview.subject).toBe("Rechnung RE-2026-001");
    expect(preview.html).toContain("RE-2026-001");
    expect(preview.html).toContain("15. März 2026");
    expect(preview.html).toContain("Beratung");
    expect(preview.html).toContain("Lizenz");
    expect(preview.html).toContain("Dritte Zeile");
    expect(preview.checks.every((check) => check.ok)).toBe(true);
  });

  test("a text example given as i18n key fills the preview in the language of the edited tab", async () => {
    const draft = (locale: string) =>
      mailDraft('<p><span data-variable="headline"></span></p>', {
        locale,
        meta: { subject: "{{headline}} {{invoiceNumber}}" },
      });

    const de = await previewOf<SampledPreview>(draft("de"), adminOf(28));
    expect(de.subject).toBe("Neue Rechnung RE-2026-001");
    expect(de.html).toContain("Neue Rechnung");
    expect(de.sampleValues["headline"]).toBe("Neue Rechnung");

    const en = await previewOf(draft("en"), adminOf(28));
    expect(en.subject).toBe("New invoice RE-2026-001");
  });

  test("a draft body replaces the stored one and nothing is saved", async () => {
    const admin = adminOf(22);

    const preview = await previewOf(
      mailDraft('<p>ENTWURF <span data-variable="invoiceNumber"></span></p>'),
      admin,
    );
    expect(preview.subject).toBe("Entwurf RE-2026-001");
    expect(preview.html).toContain("ENTWURF RE-2026-001");
    expect(preview.html).not.toContain("Beratung");

    const stored = await previewOf(STORED_MAIL, admin);
    expect(stored.html).toContain("Beratung");
  });

  test("a script element in the draft is a validation error", async () => {
    const draft = mailDraft(`${NUMBER_ONLY_BODY}<script>alert(1)</script>`);

    const err = await previewErr(draft, adminOf(23));

    expect(err.code).toBe("validation_error");
  });

  test.each<[string, string, Record<string, unknown>, number, string, string[]]>([
    [
      "an image without a linked resource",
      `${NUMBER_ONLY_BODY}<img data-resource="missing-logo">`,
      {},
      24,
      "resources_resolved",
      ["missing-logo"],
    ],
    [
      "a draft without the required placeholder",
      "<p>ohne Nummer</p>",
      { meta: { subject: "Ohne" } },
      25,
      "required_placeholders",
      ["invoiceNumber"],
    ],
  ])("%s fails its check", async (_name, content, extra, adminId, code, missing) => {
    const preview = await previewOf(mailDraft(content, extra), adminOf(adminId));

    const check = checkOf(preview, code);
    expect(check?.ok).toBe(false);
    expect(check?.params?.missing).toEqual(missing);
  });

  test("a stored tenant layout that fails the sanitizer renders with the system layout", async () => {
    const owner = testTenantId(26);
    const executor = createEventStoreExecutor(templateResourcesTable, templateResourceEntity, {
      entityName: "template-resource",
    });
    // Seeded past the write gate, like a row that predates the current layout rules.
    const created = await executor.create(
      {
        tenantId: owner,
        slug: "default",
        kind: "mail-layout",
        locale: LOCALE,
        content:
          '<div data-header><a href="javascript:alert(1)">x</a></div><div data-content></div><div data-footer><p>TENANT_FOOTER_MARKER</p></div>',
        contentFormat: "html",
        variableSchema: "{}",
        linkedResources: "{}",
        scope: "tenant",
        parentTemplateId: null,
        status: "active",
      },
      adminOf(26),
      systemDb(owner),
    );
    expect(created.isSuccess).toBe(true);

    const preview = await previewOf(STORED_MAIL, adminOf(26));

    expect(preview.html).toContain("SYSTEM_LAYOUT_MARKER");
    expect(preview.html).not.toContain("TENANT_FOOTER_MARKER");
    expect(preview.html).not.toContain("javascript:");
  });

  test("a document-pdf draft returns its body and the layout regions", async () => {
    const preview = await previewOf(
      {
        slug: "contract",
        kind: "document-pdf",
        locale: LOCALE,
        content: "<p>Vertragstext</p>",
        meta: { layoutSlug: "contract-frame" },
      },
      adminOf(27),
    );

    expect(preview.kind).toBe("document-pdf");
    expect(preview.html).toContain("Vertragstext");
    expect(preview.subject).toBeNull();
    expect(preview.layout?.slug).toBe("contract-frame");
    expect(preview.layout?.regions.header).toContain("PDF_HEADER");
    expect(preview.layout?.regions.footer).toContain("PDF_FOOTER");
  });

  test("a document-pdf draft shows a tenant layout that exists only as a draft; a preview without draft content does not", async () => {
    const admin = adminOf(71);
    await upsertTenant(
      {
        slug: "draft-frame",
        kind: "pdf-layout",
        content:
          "<div data-header><p>DRAFT_LAYOUT_HEADER</p></div><div data-content></div><div data-footer></div>",
        linkedResources: {},
        status: "draft",
      },
      admin,
    );
    await upsertTenant(
      {
        slug: "framed",
        kind: "document-pdf",
        content: "<p>Gespeichert</p>",
        meta: { layoutSlug: "draft-frame" },
        linkedResources: {},
        status: "active",
      },
      admin,
    );
    const framed = { slug: "framed", kind: "document-pdf", locale: LOCALE };

    const withDraft = await previewOf(
      { ...framed, content: "<p>Entwurf</p>", meta: { layoutSlug: "draft-frame" } },
      admin,
    );
    expect(withDraft.layout?.slug).toBe("draft-frame");
    expect(withDraft.layout?.regions.header).toContain("DRAFT_LAYOUT_HEADER");

    const stored = await previewOf(framed, admin);
    expect(stored.layout).toBeNull();
  });

  test("a draft without its own layout shows the open draft of the tenant's default layout", async () => {
    const admin = adminOf(72);
    await upsertTenant(
      {
        slug: "default-frame",
        kind: "pdf-layout",
        content:
          "<div data-header><p>ACTIVE_DEFAULT_HEADER</p></div><div data-content></div><div data-footer></div>",
        linkedResources: {},
        status: "active",
      },
      admin,
    );
    await stack.http.writeOk(
      "config:write:set",
      { key: DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY, value: "default-frame", scope: "tenant" },
      admin,
    );
    const header = { slug: "default-frame", kind: "pdf-layout", region: "header", locale: LOCALE };
    const active = await stack.http.queryOk<{ base: unknown }>(
      TemplateResolverQueries.documentBlocks,
      header,
      admin,
    );
    await stack.http.writeOk(
      TemplateResolverHandlers.patchDraft,
      {
        ...header,
        base: active.base,
        ops: [{ op: "replaceBody", blocks: [{ type: "paragraph", text: "DRAFT_DEFAULT_HEADER" }] }],
      },
      admin,
    );

    const preview = await previewOf(
      { slug: "contract", kind: "document-pdf", locale: LOCALE, content: "<p>Entwurf</p>" },
      admin,
    );

    expect(preview.layout?.slug).toBe("default-frame");
    expect(preview.layout?.regions.header).toContain("DRAFT_DEFAULT_HEADER");
  });

  test("variables override the sample values and the rest keep their examples", async () => {
    const preview = await previewOf<SampledPreview>(
      { ...STORED_MAIL, variables: { invoiceNumber: "RE-OVERRIDE-7" } },
      adminOf(61),
    );

    expect(preview.subject).toBe("Rechnung RE-OVERRIDE-7");
    expect(preview.html).toContain("RE-OVERRIDE-7");
    expect(preview.html).toContain("15. März 2026");
    expect(preview.html).toContain("Beratung");
    expect(preview.sampleValues["invoiceNumber"]).toBe("RE-OVERRIDE-7");
    expect(preview.sampleValues["dueDate"]).toBe("2026-03-15");
  });

  test("a text override is escaped in the html", async () => {
    const preview = await previewOf(
      { ...STORED_MAIL, variables: { invoiceNumber: "<script>alert(1)</script>" } },
      adminOf(62),
    );

    expect(preview.html).not.toContain("<script>alert(1)");
    expect(preview.html).toContain("&lt;script&gt;");
  });

  test.each<[string, string]>([
    ["total", "viel"],
    ["dueDate", "morgen"],
  ])("an override that breaks the schema of %s is a validation error", async (name, value) => {
    const err = await previewErr({ ...STORED_MAIL, variables: { [name]: value } }, adminOf(63));

    expect(err.code).toBe("validation_error");
    expectErrorIncludes(err, `variables.${name}`);
  });

  test("an override for an undeclared variable is rejected", async () => {
    const err = await previewErr({ ...STORED_MAIL, variables: { nope: "x" } }, adminOf(64));

    expect(err.code).toBe("validation_error");
  });

  test("the role User is refused", async () => {
    const res = await stack.http.query(TemplateResolverQueries.preview, STORED_MAIL, userOf(28));

    expect(res.status).toBe(403);
  });
});

describe("template-resolver :: send-test write", () => {
  test("mails the rendered draft to the caller's own address with the test prefix", async () => {
    const admin = adminOf(31);

    const result = await sendTest<{ subject: string; checks: Check[] }>(
      mailDraft('<p>ENTWURF <span data-variable="invoiceNumber"></span></p>'),
      admin,
    );

    expect(result.subject).toBe("[TEST] Entwurf RE-2026-001");
    expect(emailTransport.sent).toHaveLength(1);
    const [message] = emailTransport.sent;
    expect(message?.to).toBe(addressOf(admin.id));
    expect(message?.subject).toBe("[TEST] Entwurf RE-2026-001");
    expect(message?.html).toContain("ENTWURF RE-2026-001");
  });

  test("variables override the sample values in the sent test mail", async () => {
    const result = await sendTest<{ subject: string }>(
      { ...STORED_TEST_MAIL, variables: { invoiceNumber: "RE-OVERRIDE-9" } },
      adminOf(65),
    );

    expect(result.subject).toBe("[TEST] Rechnung RE-OVERRIDE-9");
    expect(emailTransport.sent[0]?.html).toContain("RE-OVERRIDE-9");
  });

  test("an invalid override sends no test mail", async () => {
    const err = await sendTestErr(
      { ...STORED_TEST_MAIL, variables: { total: "viel" } },
      adminOf(66),
    );

    expect(err.code).toBe("validation_error");
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("a test mail fills a translated text example in the language of the edited tab", async () => {
    const result = await sendTest<{ subject: string }>(
      mailDraft('<p><span data-variable="headline"></span></p>', {
        meta: { subject: "{{headline}} {{invoiceNumber}}" },
      }),
      adminOf(36),
    );

    expect(result.subject).toBe("[TEST] Neue Rechnung RE-2026-001");
    expect(emailTransport.sent[0]?.html).toContain("Neue Rechnung");
  });

  test("prefixSubject false sends the subject without the test prefix", async () => {
    await sendTest({ ...STORED_TEST_MAIL, prefixSubject: false }, adminOf(59));

    expect(emailTransport.sent[0]?.subject).toBe("Rechnung RE-2026-001");
  });

  test("an extra recipient field in the payload changes nothing", async () => {
    const admin = adminOf(32);

    await sendTest(mailDraft(NUMBER_ONLY_BODY, { to: "x@evil.test" }), admin);

    expect(emailTransport.sent.map((message) => message.to)).toEqual([addressOf(admin.id)]);
  });

  test("a stored system-only template can be test-mailed without content", async () => {
    await sendTest(STORED_TEST_MAIL, adminOf(33));

    expect(emailTransport.sent).toHaveLength(1);
    expect(emailTransport.sent[0]?.subject).toBe("[TEST] Rechnung RE-2026-001");
  });

  test("a draft failing the write rules sends nothing", async () => {
    const err = await sendTestErr(mailDraft("<p>x</p><script>alert(1)</script>"), adminOf(34));

    expect(err.code).toBe("validation_error");
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("the 11th test mail within the hour is rate limited", async () => {
    const admin = adminOf(35);
    const send = () => stack.http.write(TemplateResolverHandlers.sendTest, STORED_TEST_MAIL, admin);
    for (let i = 0; i < 10; i++) {
      expect((await send()).status).toBe(200);
    }

    const blocked = await send();

    expect(blocked.status).toBe(429);
    expect(emailTransport.sent).toHaveLength(10);
  });

  test("a failing transport returns template_test_mail_failed without leaking the cause", async () => {
    emailTransport.failNext = { message: "smtp refused user@secret.test" };

    const err = await sendTestErr(STORED_TEST_MAIL, adminOf(37));

    expectErrorIncludes(err, "template_test_mail_failed");
    expectErrorIncludes(err, "channel_error");
    expect(JSON.stringify(err)).not.toContain("secret.test");
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("the role User is refused", async () => {
    const res = await stack.http.write(
      TemplateResolverHandlers.sendTest,
      STORED_TEST_MAIL,
      userOf(36),
    );

    expect(res.status).toBe(403);
    expect(emailTransport.sent).toHaveLength(0);
  });
});

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n");

async function uploadFile(
  as: Admin,
  bytes: Uint8Array,
  file: { name: string; type: string },
): Promise<string> {
  const token = await stack.jwt.sign(as);
  const fd = new FormData();
  fd.append("file", new File([Buffer.from(bytes)], file.name, { type: file.type }));
  const { body, contentType } = await buildMultipartBody(fd);
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function addLogo(templateId: string, as: Admin, extra: Record<string, unknown> = {}) {
  const sourceFileRefId = await uploadFile(as, Buffer.from(PNG_BASE64, "base64"), {
    name: "logo.png",
    type: "image/png",
  });
  await stack.http.writeOk(
    TemplateResolverHandlers.resourceUpload,
    { sourceFileRefId, templateId, key: "logo", ...extra },
    as,
  );
}

async function addOfferPdf(templateId: string, as: Admin, extra: Record<string, unknown> = {}) {
  const sourceFileRefId = await uploadFile(as, PDF_BYTES, {
    name: "offer.pdf",
    type: "application/pdf",
  });
  return stack.http.writeOk<{ fileRefId: string }>(
    TemplateResolverHandlers.resourceUpload,
    {
      sourceFileRefId,
      templateId,
      key: "offer",
      purpose: "attachment",
      fileName: "offer.pdf",
      ...extra,
    },
    as,
  );
}

const sentAttachments = () => emailTransport.sent[0]?.attachments ?? [];

function expectOfferPdfSent() {
  const file = sentAttachments().find((a) => a.kind === "file");
  expect(file).toMatchObject({ kind: "file", fileName: "offer.pdf" });
  expect(Buffer.from(file?.content ?? [])).toEqual(Buffer.from(PDF_BYTES));
}

const offerFile = { kind: "file", name: "offer.pdf", sizeBytes: PDF_BYTES.length };

describe("template-resolver :: preview with a logo and a file attachment", () => {
  async function storeTemplateWithResources(admin: Admin, status: "active" | "draft" = "active") {
    const created = await upsertTenant(
      {
        slug: SLUG,
        kind: "mail",
        content:
          '<p><img data-resource="logo" alt="Logo"></p><p>Rechnung <span data-variable="invoiceNumber"></span></p>',
        meta: { subject: "Rechnung {{invoiceNumber}}" },
        status,
      },
      admin,
    );
    await addLogo(created.id, admin);
    const attachment = await addOfferPdf(created.id, admin);
    return { attachmentFileRefId: attachment.fileRefId };
  }

  const DRAFT_BODY =
    '<p><img data-resource="logo" alt="Logo"></p><p>ENTWURF <span data-variable="invoiceNumber"></span></p>';

  test("displayHtml shows the logo as a data URI while html keeps the cid", async () => {
    const admin = adminOf(41);
    await storeTemplateWithResources(admin);

    const preview = await previewOf<AttachmentPreview>(STORED_MAIL, admin);

    expect(preview.html).toContain("cid:logo");
    expect(preview.displayHtml).toContain("data:image/");
    expect(preview.displayHtml).not.toContain("cid:logo");
    expect(preview.attachments).toContainEqual(offerFile);
    expect(preview.attachments).toContainEqual(
      expect.objectContaining({ kind: "inline", name: "logo" }),
    );
  });

  test("a test mail whose attachment file ref is gone reports not_sent and sends nothing", async () => {
    const admin = adminOf(65);
    const { attachmentFileRefId } = await storeTemplateWithResources(admin);
    const forgotten = await createEventStoreExecutor(fileRefsTable, fileRefEntity, {
      entityName: "fileRef",
    }).forget(
      { id: attachmentFileRefId },
      createSystemUser(admin.tenantId),
      systemDb(admin.tenantId),
    );
    expect(forgotten.isSuccess).toBe(true);

    const err = await sendTestErr(STORED_TEST_MAIL, admin);

    expectErrorIncludes(err, "template_test_mail_failed");
    expectErrorIncludes(err, "not_sent");
    expect(emailTransport.sent).toHaveLength(0);
  });

  test("a test mail carries the file attachment bytes", async () => {
    const admin = adminOf(42);
    await storeTemplateWithResources(admin);

    await sendTest(STORED_TEST_MAIL, admin);

    expectOfferPdfSent();
  });

  test("a draft row's logo and attachment show in the preview of the edited content", async () => {
    const admin = adminOf(43);
    await storeTemplateWithResources(admin, "draft");

    const preview = await previewOf<AttachmentPreview>(mailDraft(DRAFT_BODY), admin);

    expect(preview.html).toContain("cid:logo");
    expect(preview.displayHtml).toContain("data:image/");
    expect(preview.attachments).toContainEqual(offerFile);
    expect(checkOf(preview, "resources_resolved")?.ok).toBe(true);
  });

  test("a test mail of the edited content carries the draft row's attachment", async () => {
    const admin = adminOf(44);
    await storeTemplateWithResources(admin, "draft");

    await sendTest(mailDraft(DRAFT_BODY), admin);

    expectOfferPdfSent();
    expect(sentAttachments().some((a) => a.kind === "inline")).toBe(true);
  });

  test("includeAttachments=false drops the files but keeps the inline images", async () => {
    const admin = adminOf(61);
    await storeTemplateWithResources(admin, "draft");

    await sendTest({ ...mailDraft(DRAFT_BODY), includeAttachments: false }, admin);

    expect(sentAttachments().some((a) => a.kind === "file")).toBe(false);
    expect(sentAttachments().some((a) => a.kind === "inline")).toBe(true);
  });

  test("includeAttachments=true sends the files like the default", async () => {
    const admin = adminOf(62);
    await storeTemplateWithResources(admin, "draft");

    await sendTest({ ...mailDraft(DRAFT_BODY), includeAttachments: true }, admin);

    expect(sentAttachments().some((a) => a.kind === "file")).toBe(true);
  });

  test("a test mail carries the template's sender name and reply-to", async () => {
    const meta = {
      subject: "Entwurf",
      senderName: "Nordlicht Immobilien GmbH",
      replyTo: "buchhaltung@nordlicht-immobilien.de",
    };

    await sendTest(mailDraft("<p>x</p>", { meta }), adminOf(63));

    expect(emailTransport.sent[0]).toMatchObject({
      fromName: "Nordlicht Immobilien GmbH",
      replyTo: "buchhaltung@nordlicht-immobilien.de",
    });
  });

  test("a reply-to that is not an email address is rejected", async () => {
    const meta = { subject: "Entwurf", replyTo: "not-an-address" };

    const err = await sendTestErr(mailDraft("<p>x</p>", { meta }), adminOf(64));

    expect(err.code).toBe("validation_error");
  });

  test("the resources of another tenant's row are not used", async () => {
    await storeTemplateWithResources(adminOf(45), "draft");

    const preview = await previewOf<AttachmentPreview>(mailDraft(DRAFT_BODY), adminOf(46));

    expect(preview.attachments).toEqual([]);
    expect(checkOf(preview, "resources_resolved")?.ok).toBe(false);
  });
});

describe("template-resolver :: preview with a linked PDF template", () => {
  test("lists the PDF under its rendered name without rendering it", async () => {
    const admin = adminOf(47);
    await upsertSystem({
      slug: "inv-mailer:doc:invoice",
      kind: "document-pdf",
      content: "<p>Rechnung</p>",
      meta: {},
    });
    const body = '<p>Rechnung <span data-variable="invoiceNumber"></span></p>';
    const created = await upsertTenant(
      {
        slug: SLUG,
        kind: "mail",
        content: body,
        meta: { subject: "Rechnung {{invoiceNumber}}" },
        status: "draft",
      },
      admin,
    );
    await stack.http.writeOk(
      TemplateResolverHandlers.resourceLinkPdf,
      {
        templateId: created.id,
        key: "invoice",
        templateSlug: "inv-mailer:doc:invoice",
        fileName: "rechnung-{{invoiceNumber}}.pdf",
      },
      admin,
    );

    const preview = await previewOf<Preview & { attachments: Array<Record<string, unknown>> }>(
      mailDraft(body),
      admin,
    );

    expect(preview.attachments).toEqual([
      {
        kind: "rendered-pdf",
        name: "rechnung-RE-2026-001.pdf",
        templateSlug: "inv-mailer:doc:invoice",
      },
    ]);
    expect(checkOf(preview, "size_under_cap")?.ok).toBe(true);
  });
});

describe("template-resolver :: preview resources of an edited row without resources", () => {
  const FALLBACK_SLUG = "preview:system-logo-only";
  const LOGO_BODY = '<p><img data-resource="logo" alt="Logo"></p><p>Hallo</p>';
  const draftOf = (content: string) => ({
    slug: FALLBACK_SLUG,
    kind: "mail" as const,
    locale: LOCALE,
    content,
    meta: { subject: "Hallo" },
  });

  beforeAll(async () => {
    const systemRow = await upsertSystem({
      slug: FALLBACK_SLUG,
      kind: "mail",
      content: LOGO_BODY,
      meta: { subject: "Hallo" },
    });
    await addLogo(systemRow.id, TestUsers.systemAdmin, { tenantIdOverride: SYSTEM_TENANT_ID });
  });

  test("without a tenant row the system template's logo resolves", async () => {
    const preview = await previewOf(draftOf(LOGO_BODY), adminOf(48));

    expect(preview.html).toContain("cid:logo");
    expect(checkOf(preview, "resources_resolved")?.ok).toBe(true);
  });

  test("a tenant draft without resources does not borrow the system logo", async () => {
    const admin = adminOf(49);
    await upsertTenant(
      {
        slug: FALLBACK_SLUG,
        kind: "mail",
        content: "<p>Hallo</p>",
        meta: { subject: "Hallo" },
        status: "draft",
      },
      admin,
    );

    const preview = await previewOf<AttachmentPreview>(draftOf(LOGO_BODY), admin);

    expect(preview.html).not.toContain("cid:logo");
    expect(preview.attachments).toEqual([]);
    expect(checkOf(preview, "resources_resolved")?.ok).toBe(false);
  });
});

describe("template-resolver :: preview ignores the resources of a locked row", () => {
  const LOCKED_SLUG = "inv-mailer:notify:locked";

  test("the file attachment stored on a locked tenant row is not offered", async () => {
    const admin = adminOf(60);
    const forTenant = { tenantIdOverride: admin.tenantId };
    const row = await upsertTenant(
      {
        slug: LOCKED_SLUG,
        kind: "mail",
        content: "<p>Eigen</p>",
        meta: { subject: "Eigen" },
        status: "active",
        ...forTenant,
      },
      TestUsers.systemAdmin,
    );
    await addOfferPdf(row.id, TestUsers.systemAdmin, forTenant);

    const preview = await previewOf<AttachmentPreview>(
      {
        slug: LOCKED_SLUG,
        kind: "mail",
        locale: LOCALE,
        content: "<p>Entwurf</p>",
        meta: { subject: "Entwurf" },
      },
      admin,
    );

    expect(preview.attachments.map((attachment) => attachment.name)).not.toContain("offer.pdf");
  });
});
