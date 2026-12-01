// End to end through the real delivery jobs: a stored mail template with an inline logo
// (linked resource, system link or branding logo) plus a file attachment given at notify time.
// Uploads go through the real multipart POST /api/files, mails are sent by the real job runner
// into the in-memory transport, and the payload handed to delivery.send is inspected for bytes.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  BRANDING_QN,
  BRANDING_SETTINGS_SCREEN_QN,
  createBrandingFeature,
} from "@cosmicdrift/kumiko-bundled-features/branding";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  createUnsubscribePageChromeReader,
  deliveryAttemptsTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  createTemplateResolverFeature,
  SYSTEM_TENANT_ID,
  TemplateResolverHandlers,
  TemplateResolverQueries,
  type TenantEditableTemplate,
  templateResourceEntity,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { makeDispatchSystemQuery } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  QnTypes,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  createTestEnvelopeCipher,
  expectErrorIncludes,
  patchFileInstanceofForBunTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createRendererMailHtmlFeature } from "../feature";

const FEATURE = "invoice-mail";
const INVOICE = qn(FEATURE, QnTypes.notify, "invoice");
const INHERIT = qn(FEATURE, QnTypes.notify, "inherit");
const IMMEDIATE = qn(FEATURE, QnTypes.notify, "immediate");
const BRANDED = qn(FEATURE, QnTypes.notify, "branded");
const PLAIN = qn(FEATURE, QnTypes.notify, "plain");
const SYSTEM_FILE = qn(FEATURE, QnTypes.notify, "system-file");
const SEND = qn(FEATURE, QnTypes.write, "send");
const TENANT_EDITABLE: TenantEditableTemplate[] = [
  ...[INVOICE, INHERIT, IMMEDIATE, PLAIN, SYSTEM_FILE].map((slug) => ({
    kind: "mail" as const,
    slug,
    access: { roles: ["TenantAdmin"] },
  })),
  { kind: "mail-layout", slug: "letterhead", access: { roles: ["TenantAdmin"] } },
];

const LOGO_BODY = '<p>Your invoice</p><p><img data-resource="logo" alt="Logo"></p>';
// 1x1 PNG
const PNG_BYTES = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 invoice");

function mailNotification(subject: string) {
  return {
    variables: {},
    localizedTemplate: () => ({
      en: { body: LOGO_BODY, meta: { subject, category: "transactional" as const } },
    }),
  };
}

const invoiceFeature = defineFeature(FEATURE, (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "invoice", ...mailNotification("Invoice") });
  r.notification({ name: "inherit", ...mailNotification("Inherited") });
  r.notification({ name: "immediate", ...mailNotification("Immediate") });
  r.notification({ name: "branded", ...mailNotification("Branded") });
  r.notification({ name: "system-file", ...mailNotification("System file") });
  r.notification({
    name: "plain",
    variables: {},
    localizedTemplate: () => ({
      en: { body: "<p>Plain</p>", meta: { subject: "Plain", category: "transactional" as const } },
    }),
  });
  r.writeHandler(
    defineWriteHandler({
      name: "send",
      schema: z.object({
        type: z.string(),
        fileRefId: z.string().optional(),
        immediate: z.boolean().optional(),
      }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        if (!ctx.notify) throw new Error("notify is not wired");
        const { type, fileRefId, immediate } = event.payload;
        await ctx.notify(type, {
          route: { email: "customer@example.com" },
          ...(immediate && { immediate }),
          data:
            fileRefId === undefined
              ? {}
              : { attachments: [{ kind: "file", fileRefId, fileName: "rechnung.pdf" }] },
        });
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
});

const FAKE_PDF_BYTES = new TextEncoder().encode("%PDF-1.4 rendered statement");
const renderedPdfRequests: { slug: string; locale: string; variables: unknown }[] = [];

// Stands in for renderer-puppeteer-client: records what the mail asked to print.
const fakePdfRenderer = defineFeature("fake-pdf-renderer", (r) => {
  r.requires({ features: ["renderer-foundation"] });
  r.applyExtension({
    name: "renderer",
    entity: "fake-pdf",
    kinds: ["document-pdf"] as const,
    render: async (req) => {
      if (req.kind !== "document-pdf") throw new Error(`unexpected kind ${req.kind}`);
      const { slug, locale, variables } = req.payload;
      renderedPdfRequests.push({ slug, locale, variables });
      return {
        kind: "document-pdf",
        pdfBytes: FAKE_PDF_BYTES,
        pageCount: 1,
        sizeBytes: FAKE_PDF_BYTES.length,
        fileName: `${slug}.pdf`,
      };
    },
  });
});

const tenantAdmin = (id: number) =>
  createTestUser({ id, roles: ["TenantAdmin"], tenantId: testTenantId(id) });
const adminTenantA = tenantAdmin(31);
const adminTenantB = tenantAdmin(32);
const adminTenantC = tenantAdmin(33);
const adminTenantD = tenantAdmin(34);
const adminTenantE = tenantAdmin(35);
const adminTenantF = tenantAdmin(36);
const adminTenantG = tenantAdmin(37);
const adminTenantH = tenantAdmin(38);
const adminTenantI = tenantAdmin(39);
const adminTenantJ = tenantAdmin(40);
const adminTenantK = tenantAdmin(41);
const adminTenantL = tenantAdmin(42);
const adminTenantM = tenantAdmin(43);

// Job failures only surface as a bare error code; the job's error log names the failing step.
const loggedErrors: string[] = [];

const transport = createInMemoryTransport();
const provider = createInMemoryFileProvider();
let stack: TestStack;

beforeAll(async () => {
  patchFileInstanceofForBunTest();
  const resolver = createConfigResolver();
  stack = await setupTestStack({
    features: [
      createFilesFeature(),
      createConfigFeature(),
      createTenantFeature(),
      createBrandingFeature(),
      createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE }),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      fakePdfRenderer,
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport,
        resolveEmail: async () => "unused@test.local",
      }),
      invoiceFeature,
    ],
    files: { storageProvider: provider },
    jobs: {
      consumerLane: "worker",
      runLogger: () => ({
        onJobFailed: (_jobName, _jobId, _error, logs) => {
          for (const entry of logs) if (entry.level === "error") loggedErrors.push(entry.message);
        },
      }),
    },
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps, { addressCipher: createTestEnvelopeCipher() }),
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
    }),
  });
  await unsafeCreateEntityTable(stack.db, templateResourceEntity, "template-resource");
  await unsafeCreateEntityTable(stack.db, tenantEntity, "tenant");
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  transport.sent.length = 0;
});

async function upload(
  as: typeof adminTenantA,
  bytes: Uint8Array,
  file: { name: string; type: string },
  target: Record<string, string> = {},
): Promise<string> {
  const token = await stack.jwt.sign(as);
  const fd = new FormData();
  fd.append("file", new File([Buffer.from(bytes)], file.name, { type: file.type }));
  for (const [name, value] of Object.entries(target)) fd.append(name, value);
  const { body, contentType } = await buildMultipartBody(fd);
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

// The way the branding settings screen uploads: only such a file may be set as the logo.
const BRANDING_LOGO_UPLOAD = {
  actionForm: BRANDING_SETTINGS_SCREEN_QN,
  fieldName: "logoFile",
} as const;

async function uploadResource(
  as: typeof adminTenantA,
  link: { templateId: string; tenantIdOverride?: string },
): Promise<string> {
  const sourceFileRefId = await upload(as, PNG_BYTES, { name: "logo.png", type: "image/png" });
  const result = await stack.http.writeOk<{ fileRefId: string }>(
    TemplateResolverHandlers.resourceUpload,
    { sourceFileRefId, ...link, key: "logo" },
    as,
  );
  return result.fileRefId;
}

async function attachTemplateFile(
  as: typeof adminTenantA,
  templateId: string,
  key: string,
  fileName: string,
  tenantIdOverride?: string,
): Promise<void> {
  const sourceFileRefId = await upload(as, PDF_BYTES, { name: fileName, type: "application/pdf" });
  await stack.http.writeOk(
    TemplateResolverHandlers.resourceUpload,
    {
      sourceFileRefId,
      templateId,
      key,
      purpose: "attachment",
      fileName,
      ...(tenantIdOverride !== undefined && { tenantIdOverride }),
    },
    as,
  );
}

async function storedBytes(fileRefId: string): Promise<Uint8Array> {
  const [row] = await selectMany<{ storageKey: string }>(stack.db, fileRefsTable, {
    id: fileRefId,
  });
  if (row === undefined) throw new Error(`no file ref ${fileRefId}`);
  return provider.read(row.storageKey);
}

async function systemTemplateId(slug: string): Promise<string> {
  const rows = await stack.http.queryOk<readonly { id: string; slug: string }[]>(
    TemplateResolverQueries.list,
    { kind: "mail", locale: "en", includeSystem: true },
    TestUsers.systemAdmin,
  );
  const found = rows.find((row) => row.slug === slug);
  if (found === undefined) throw new Error(`no system template ${slug}`);
  return found.id;
}

async function publishTenantOverride(
  as: typeof adminTenantA,
  slug: string,
  options: { content?: string; layoutSlug?: string } = {},
): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.upsertTenant,
    {
      slug,
      kind: "mail",
      locale: "en",
      content: options.content ?? LOGO_BODY,
      contentFormat: "html",
      meta: {
        subject: "Tenant subject",
        ...(options.layoutSlug !== undefined && { layoutSlug: options.layoutSlug }),
      },
      variableSchema: {},
    },
    as,
  );
  await stack.http.writeOk(TemplateResolverHandlers.publish, { id: created.id }, as);
  return created.id;
}

async function sendMail(
  as: typeof adminTenantA,
  type: string,
  fileRefId?: string,
  immediate?: boolean,
) {
  await stack.http.writeOk(
    SEND,
    { type, ...(fileRefId && { fileRefId }), ...(immediate && { immediate }) },
    as,
  );
  loggedErrors.length = 0;
  try {
    await stack.drainJobs();
  } catch (error) {
    throw new Error(`${String(error)} | logged: ${[...new Set(loggedErrors)].join(" | ")}`, {
      cause: error,
    });
  }
  const mail = transport.sent.at(-1);
  if (mail === undefined) throw new Error("no mail was sent");
  return mail;
}

// The send job payload carries refs only: its attachment schema is strict, so a
// ref with bytes would fail delivery.send and no mail would reach the transport.

describe("mail attachments: inline logo and file attachment", () => {
  test("a tenant template's own logo and a notify-time file arrive as two attachments", async () => {
    const templateId = await publishTenantOverride(adminTenantA, INVOICE);
    const logoFileRefId = await uploadResource(adminTenantA, { templateId });
    const pdfFileRefId = await upload(adminTenantA, PDF_BYTES, {
      name: "scan.pdf",
      type: "application/pdf",
    });

    const mail = await sendMail(adminTenantA, INVOICE, pdfFileRefId);

    expect(mail.html).toContain('src="cid:logo"');
    expect(mail.attachments).toHaveLength(2);
    const inline = mail.attachments?.find((a) => a.kind === "inline");
    const file = mail.attachments?.find((a) => a.kind === "file");
    expect(inline).toMatchObject({ kind: "inline", cid: "logo", contentType: "image/png" });
    expect(Buffer.from(inline?.content ?? [])).toEqual(
      Buffer.from(await storedBytes(logoFileRefId)),
    );
    expect(file).toMatchObject({ kind: "file", fileName: "rechnung.pdf" });
    expect(Buffer.from(file?.content ?? [])).toEqual(Buffer.from(PDF_BYTES));
  });

  test("without an own link the tenant's branding logo is used for cid logo", async () => {
    const brandingFileRefId = await upload(
      adminTenantB,
      PNG_BYTES,
      { name: "logo.png", type: "image/png" },
      BRANDING_LOGO_UPLOAD,
    );
    await stack.http.writeOk(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: brandingFileRefId },
      adminTenantB,
    );

    const mail = await sendMail(adminTenantB, BRANDED);

    expect(mail.html).toContain('src="cid:logo"');
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments?.[0]).toMatchObject({ kind: "inline", cid: "logo" });
    expect(Buffer.from(mail.attachments?.[0]?.content ?? [])).toEqual(
      Buffer.from(await storedBytes(brandingFileRefId)),
    );
  });

  test("a tenant override inherits the image of the system template", async () => {
    const systemId = await systemTemplateId(INHERIT);
    const systemLogoFileRefId = await uploadResource(TestUsers.systemAdmin, {
      templateId: systemId,
      tenantIdOverride: SYSTEM_TENANT_ID,
    });
    await publishTenantOverride(adminTenantC, INHERIT);

    const mail = await sendMail(adminTenantC, INHERIT);

    expect(mail.html).toContain('src="cid:logo"');
    expect(mail.attachments).toHaveLength(1);
    expect(Buffer.from(mail.attachments?.[0]?.content ?? [])).toEqual(
      Buffer.from(await storedBytes(systemLogoFileRefId)),
    );
  });

  test("an immediate notify (no job runner involved) reads the attachments too", async () => {
    const templateId = await publishTenantOverride(adminTenantD, IMMEDIATE);
    const logoFileRefId = await uploadResource(adminTenantD, { templateId });

    const mail = await sendMail(adminTenantD, IMMEDIATE, undefined, true);

    expect(mail.html).toContain('src="cid:logo"');
    expect(mail.attachments).toHaveLength(1);
    expect(Buffer.from(mail.attachments?.[0]?.content ?? [])).toEqual(
      Buffer.from(await storedBytes(logoFileRefId)),
    );
  });

  test("a template's own file attachment follows the inline logo, before the notify-time file", async () => {
    const templateId = await publishTenantOverride(adminTenantH, INVOICE);
    await uploadResource(adminTenantH, { templateId });
    await attachTemplateFile(adminTenantH, templateId, "terms", "terms.pdf");
    const pdfFileRefId = await upload(adminTenantH, PDF_BYTES, {
      name: "scan.pdf",
      type: "application/pdf",
    });

    const mail = await sendMail(adminTenantH, INVOICE, pdfFileRefId);

    expect(mail.attachments?.map((a) => [a.kind, a.fileName])).toEqual([
      ["inline", expect.any(String)],
      ["file", "terms.pdf"],
      ["file", "rechnung.pdf"],
    ]);
    expect(Buffer.from(mail.attachments?.[1]?.content ?? [])).toEqual(Buffer.from(PDF_BYTES));
  });

  test("a system template's file attachment reaches a tenant that has no override", async () => {
    const systemId = await systemTemplateId(SYSTEM_FILE);
    await attachTemplateFile(
      TestUsers.systemAdmin,
      systemId,
      "terms",
      "terms.pdf",
      SYSTEM_TENANT_ID,
    );

    const mail = await sendMail(adminTenantI, SYSTEM_FILE);

    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments?.[0]).toMatchObject({ kind: "file", fileName: "terms.pdf" });
    expect(Buffer.from(mail.attachments?.[0]?.content ?? [])).toEqual(Buffer.from(PDF_BYTES));
  });

  test("tenant override of a system mail keeps the system attachment", async () => {
    const systemId = await systemTemplateId(SYSTEM_FILE);
    await attachTemplateFile(
      TestUsers.systemAdmin,
      systemId,
      "terms",
      "terms.pdf",
      SYSTEM_TENANT_ID,
    );
    const overrideId = await publishTenantOverride(adminTenantK, SYSTEM_FILE, {
      content: "<p>Own text</p>",
    });
    await attachTemplateFile(adminTenantK, overrideId, "extra", "extra.pdf");

    const mail = await sendMail(adminTenantK, SYSTEM_FILE);

    expect(mail.html).toContain("Own text");
    expect(mail.attachments?.map((a) => [a.kind, a.fileName])).toEqual([
      ["file", "terms.pdf"],
      ["file", "extra.pdf"],
    ]);
  });

  test("another tenant's file cannot be set as the branding logo, so no logo reaches the mail", async () => {
    const foreignFileRefId = await upload(
      adminTenantF,
      PNG_BYTES,
      { name: "logo.png", type: "image/png" },
      BRANDING_LOGO_UPLOAD,
    );
    const error = await stack.http.writeErr(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: foreignFileRefId },
      adminTenantE,
    );
    expectErrorIncludes(error, "invalid_logo_file");

    const mail = await sendMail(adminTenantE, BRANDED);

    expect(mail.html).not.toContain("cid:logo");
    expect(mail.attachments ?? []).toHaveLength(0);
  });

  test("without any layout row the built-in header shows the branding logo", async () => {
    const brandingFileRefId = await upload(
      adminTenantL,
      PNG_BYTES,
      { name: "logo.png", type: "image/png" },
      BRANDING_LOGO_UPLOAD,
    );
    await stack.http.writeOk(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: brandingFileRefId },
      adminTenantL,
    );

    const mail = await sendMail(adminTenantL, PLAIN);

    expect(mail.html).toContain("Plain");
    expect(mail.html).toContain('src="cid:logo"');
    expect(mail.html).toContain('height="28"');
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments?.[0]).toMatchObject({ kind: "inline", cid: "logo" });
    expect(Buffer.from(mail.attachments?.[0]?.content ?? [])).toEqual(
      Buffer.from(await storedBytes(brandingFileRefId)),
    );
  });

  test("the unsubscribe page chrome carries the uploaded branding logo as a data URI", async () => {
    const brandingFileRefId = await upload(
      adminTenantM,
      PNG_BYTES,
      { name: "logo.png", type: "image/png" },
      BRANDING_LOGO_UPLOAD,
    );
    await stack.http.writeOk(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: brandingFileRefId },
      adminTenantM,
    );
    const readChrome = createUnsubscribePageChromeReader({
      dispatchSystemQuery: makeDispatchSystemQuery(stack.dispatcher),
    });

    const chrome = await readChrome(adminTenantM.tenantId, "en");

    const expected = `data:image/png;base64,${Buffer.from(await storedBytes(brandingFileRefId)).toString("base64")}`;
    expect(chrome?.logoUrl).toBe(expected);
  });

  test("an image in the data-header of a tenant layout is sent as an inline attachment", async () => {
    const layout = await stack.http.writeOk<{ id: string }>(
      TemplateResolverHandlers.upsertTenant,
      {
        slug: "letterhead",
        kind: "mail-layout",
        locale: "en",
        content:
          '<div data-header><img data-resource="logo" alt="Logo"></div><div data-content></div><div data-footer></div>',
        contentFormat: "html",
        meta: {},
        variableSchema: {},
      },
      adminTenantG,
    );
    await stack.http.writeOk(TemplateResolverHandlers.publish, { id: layout.id }, adminTenantG);
    const logoFileRefId = await uploadResource(adminTenantG, { templateId: layout.id });
    await publishTenantOverride(adminTenantG, PLAIN, {
      content: "<p>Plain</p>",
      layoutSlug: "letterhead",
    });

    const mail = await sendMail(adminTenantG, PLAIN);

    expect(mail.html).toContain('src="cid:logo"');
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments?.[0]).toMatchObject({ kind: "inline", cid: "logo" });
    expect(Buffer.from(mail.attachments?.[0]?.content ?? [])).toEqual(
      Buffer.from(await storedBytes(logoFileRefId)),
    );
  });

  test("a linked PDF template is rendered at send time with the mail's variables and locale", async () => {
    await stack.http.writeOk(
      TemplateResolverHandlers.upsertSystem,
      {
        slug: `${FEATURE}:doc:statement`,
        kind: "document-pdf",
        locale: "en",
        content: "<p>Statement</p>",
        contentFormat: "html",
        meta: {},
        variableSchema: {},
      },
      TestUsers.systemAdmin,
    );
    const templateId = await publishTenantOverride(adminTenantJ, INVOICE);
    await stack.http.writeOk(
      TemplateResolverHandlers.resourceLinkPdf,
      {
        templateId,
        key: "statement",
        templateSlug: `${FEATURE}:doc:statement`,
        fileName: "statement.pdf",
      },
      adminTenantJ,
    );

    const mail = await sendMail(adminTenantJ, INVOICE);

    const pdf = mail.attachments?.find((a) => a.kind === "rendered-pdf");
    expect(pdf).toMatchObject({
      kind: "rendered-pdf",
      templateSlug: `${FEATURE}:doc:statement`,
      fileName: "statement.pdf",
      contentType: "application/pdf",
    });
    expect(Buffer.from(pdf?.content ?? [])).toEqual(Buffer.from(FAKE_PDF_BYTES));
    expect(renderedPdfRequests).toEqual([
      { slug: `${FEATURE}:doc:statement`, locale: "en", variables: {} },
    ]);
  });

  test("a file attachment of another tenant ends the send as failed without a retry", async () => {
    const foreignPdf = await upload(adminTenantF, PDF_BYTES, {
      name: "foreign.pdf",
      type: "application/pdf",
    });
    await publishTenantOverride(adminTenantE, INVOICE);

    await stack.http.writeOk(SEND, { type: INVOICE, fileRefId: foreignPdf }, adminTenantE);
    loggedErrors.length = 0;
    await stack.drainJobs();

    expect(loggedErrors).toEqual([]);
    expect(transport.sent).toHaveLength(0);
    const attempts = await selectMany<{ status: string; error: string | null }>(
      stack.db,
      deliveryAttemptsTable,
      { tenantId: adminTenantE.tenantId, notificationType: INVOICE },
    );
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ status: "failed", error: "send_failed" });
  });
});
