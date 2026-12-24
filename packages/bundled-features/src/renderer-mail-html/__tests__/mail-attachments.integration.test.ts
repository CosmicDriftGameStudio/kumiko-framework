// From the stored template to the mail in the transport, through the real upload route, the real
// delivery jobs and their strict payload schema: a job that carried bytes instead of references
// would fail and no mail would arrive.
import { beforeAll, describe, expect, test } from "bun:test";
import { makeDispatchSystemQuery } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  createTestEnvelopeCipher,
  expectErrorIncludes,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { BRANDING_QN, BRANDING_SETTINGS_SCREEN_QN } from "../../branding/constants.ts";
import { createBrandingFeature } from "../../branding/feature.ts";
import { createChannelEmailFeature } from "../../channel-email/index.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "../../config/index.ts";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  createUnsubscribePageChromeReader,
  deliveryAttemptsTable,
} from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/index.ts";
import {
  layout,
  mail,
  PDF_FILE,
  PNG_BASE64,
  pdf,
} from "../../template-resolver/__tests__/template-stage.ts";
import { tenantEditableTemplates } from "../../template-resolver/__tests__/tenant-editable-fixture.ts";
import {
  createTemplateResolverFeature,
  TemplateResolverHandlers,
  TemplateResolverQueries,
} from "../../template-resolver/index.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createRendererMailHtmlFeature } from "../feature.ts";

const SEND = "invoice-mail:write:send";
const INVOICE = "invoice-mail:notify:invoice";
const INHERIT = "invoice-mail:notify:inherit";
const SYSTEM_FILE = "invoice-mail:notify:system-file";
const PLAIN = "invoice-mail:notify:plain";
const STATEMENT = "invoice-mail:doc:statement";
const LETTERHEAD = "letterhead";

const LOGO_IMAGE = '<img data-resource="logo" alt="Logo">';
const LOGO_BODY = `<p>Your invoice</p><p>${LOGO_IMAGE}</p>`;
const PRINTED = Buffer.from("%PDF-1.4 rendered statement");

const customerOf = ({ tenantId }: SessionUser) => `customer@${tenantId}.test`;

const invoiceFeature = defineFeature("invoice-mail", (r) => {
  r.requires({ features: ["delivery"] });
  for (const name of ["invoice", "inherit", "system-file", "plain"]) {
    const body = name === "plain" ? "<p>Plain</p>" : LOGO_BODY;
    const meta = { subject: name, category: "transactional" as const };
    r.notification({ name, variables: {}, localizedTemplate: () => ({ en: { body, meta } }) });
  }
  r.writeHandler({
    name: "send",
    schema: z.object({
      type: z.string(),
      fileRefId: z.string().optional(),
      immediate: z.boolean().optional(),
    }),
    access: { roles: ["TenantAdmin"] },
    handler: async ({ user, payload: { type, fileRefId, immediate } }, ctx) => {
      const attachments = [{ kind: "file", fileRefId, fileName: "rechnung.pdf" }];
      await ctx.notify?.(type, {
        route: { email: customerOf(user) },
        ...(immediate && { immediate }),
        data: fileRefId === undefined ? {} : { attachments },
      });
      return { isSuccess: true as const, data: {} };
    },
  });
});

// Stands in for renderer-puppeteer-client and records what the mail asked to print.
const printed: { slug: string; locale: string; variables: unknown }[] = [];
const recordingPrinter = defineFeature("recording-printer", (r) => {
  r.requires({ features: ["renderer-foundation"] });
  r.applyExtension({
    name: "renderer",
    entity: "recording-printer",
    kinds: ["document-pdf"] as const,
    render: async (request) => {
      if (request.kind !== "document-pdf") throw new Error(`unexpected kind ${request.kind}`);
      const { slug, locale, variables } = request.payload;
      printed.push({ slug, locale, variables });
      return {
        kind: "document-pdf",
        pdfBytes: PRINTED,
        pageCount: 1,
        sizeBytes: PRINTED.length,
        fileName: `${slug}.pdf`,
      };
    },
  });
});

const jobErrors: string[] = [];
const transport = createInMemoryTransport();
const storageProvider = createInMemoryFileProvider();

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();
  const configResolver = createConfigResolver();
  return {
    features: [
      createFilesFeature(),
      createConfigFeature(),
      createTenantFeature(),
      createBrandingFeature(),
      createTemplateResolverFeature({
        tenantEditable: [
          ...tenantEditableTemplates(["mail"], [INVOICE, INHERIT, PLAIN, SYSTEM_FILE]),
          ...tenantEditableTemplates(["mail-layout"], [LETTERHEAD]),
        ],
      }),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      recordingPrinter,
      createDeliveryFeature(),
      createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
      invoiceFeature,
    ],
    files: { storageProvider },
    jobs: {
      consumerLane: "worker",
      runLogger: () => ({
        onJobFailed: (_name, _id, _error, logs) => {
          jobErrors.push(...logs.filter((l) => l.level === "error").map((l) => l.message));
        },
      }),
    },
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps, { addressCipher: createTestEnvelopeCipher() }),
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
    }),
  };
});
beforeAll(() => seedNotificationTemplates(stack.db, stack.registry));

const PNG = Buffer.from(PNG_BASE64, "base64");

async function upload(
  as: SessionUser,
  bytes: Uint8Array<ArrayBuffer>,
  extension: "png" | "pdf",
  fields: Record<string, string> = {},
): Promise<string> {
  const type = extension === "png" ? "image/png" : "application/pdf";
  const form = new FormData();
  form.append("file", new File([bytes], `upload.${extension}`, { type }));
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  const { body, contentType } = await buildMultipartBody(form);
  const response = await stack.app.request("/api/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await stack.jwt.sign(as)}`,
      "Content-Type": contentType,
    },
    body,
  });
  expect(response.status).toBe(201);
  const { id }: { id: string } = await response.json();
  return id;
}
const uploadPdf = (as: SessionUser) => upload(as, PDF_FILE, "pdf");
// Only a file uploaded the way the branding settings screen does may become the logo.
const uploadBrandingLogo = (as: SessionUser) =>
  upload(as, PNG, "png", { actionForm: BRANDING_SETTINGS_SCREEN_QN, fieldName: "logoFile" });

async function brandingLogo(as: SessionUser): Promise<string> {
  const fileRefId = await uploadBrandingLogo(as);
  await stack.http.writeOk("config:write:set", { key: BRANDING_QN.logoFile, value: fileRefId }, as);
  return fileRefId;
}

const IN_SYSTEM_TENANT = { tenantIdOverride: SYSTEM_TENANT_ID };
/** Links an uploaded file to the template; answers with the id of the stored copy. */
async function link(as: SessionUser, templateId: string, file: object): Promise<string> {
  const { fileRefId } = await stack.http.writeOk<{ fileRefId: string }>(
    TemplateResolverHandlers.resourceUpload,
    { templateId, ...(as === TestUsers.systemAdmin && IN_SYSTEM_TENANT), ...file },
    as,
  );
  return fileRefId;
}
const linkLogo = async (as: SessionUser, templateId: string) =>
  link(as, templateId, { key: "logo", sourceFileRefId: await upload(as, PNG, "png") });
const linkPdf = async (as: SessionUser, templateId: string, key: string) =>
  link(as, templateId, {
    key,
    purpose: "attachment",
    fileName: `${key}.pdf`,
    sourceFileRefId: await uploadPdf(as),
  });

/** Publishes the tenant's own version of a template. */
async function publish(as: SessionUser, template: object): Promise<string> {
  const { upsertTenant, publish: publishTemplate } = TemplateResolverHandlers;
  const own = { ...template, locale: "en" };
  const { id } = await stack.http.writeOk<{ id: string }>(upsertTenant, own, as);
  await stack.http.writeOk(publishTemplate, { id }, as);
  return id;
}
const publishMail = (as: SessionUser, slug: string, changes: object = {}) =>
  publish(as, mail(slug, { content: LOGO_BODY, ...changes }));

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

const mailsOf = (as: SessionUser) => transport.sent.filter((sent) => sent.to === customerOf(as));

/** The only mail of the tenant, its attachments with their bytes in base64. */
function mailOf(as: SessionUser) {
  const mails = mailsOf(as);
  const [sent] = mails;
  if (sent === undefined || mails.length > 1) throw new Error(`${mails.length} mails were sent`);
  const attachments = (sent.attachments ?? []).map(({ content, ...file }) => ({
    ...file,
    base64: Buffer.from(content).toString("base64"),
  }));
  return { html: sent.html, attachments };
}

async function sendMail(as: SessionUser, type: string, fileRefId?: string) {
  jobErrors.length = 0;
  await stack.http.writeOk(SEND, { type, fileRefId }, as);
  try {
    await stack.drainJobs();
  } catch (cause) {
    // The rejection carries a bare error code, the job's own log names the failing step.
    throw new Error(`${cause} | logged: ${jobErrors.join(" | ")}`, { cause });
  }
  return mailOf(as);
}

async function storedBase64(id: string): Promise<string> {
  const [row] = await selectMany<{ storageKey: string }>(stack.db, fileRefsTable, { id });
  if (row === undefined) throw new Error(`no file ref ${id}`);
  return Buffer.from(await storageProvider.read(row.storageKey)).toString("base64");
}
const inlineLogo = async (fileRefId: string) => ({
  kind: "inline",
  cid: "logo",
  contentType: "image/png",
  base64: await storedBase64(fileRefId),
});
const PDF_BASE64 = PDF_FILE.toString("base64");
const pdfNamed = (fileName: string) => ({ kind: "file", fileName, base64: PDF_BASE64 });

describe("the logo of a mail", () => {
  test.each<[string, string, (admin: SessionUser) => Promise<string>]>([
    ["the tenant's branding logo without an own link", INVOICE, brandingLogo],
    ["the branding logo in the built-in header", PLAIN, brandingLogo],
    [
      "the image of the system template a tenant override inherits",
      INHERIT,
      async (admin) => {
        await publishMail(admin, INHERIT);
        return linkLogo(TestUsers.systemAdmin, await systemTemplateId(INHERIT));
      },
    ],
    [
      "the image in the header of a tenant layout",
      PLAIN,
      async (admin) => {
        const content = `<div data-header>${LOGO_IMAGE}</div><div data-content></div><div data-footer></div>`;
        const layoutId = await publish(admin, layout("mail-layout", LETTERHEAD, { content }));
        const meta = { subject: "Letter", layoutSlug: LETTERHEAD };
        await publishMail(admin, PLAIN, { content: "<p>Plain</p>", meta });
        return linkLogo(admin, layoutId);
      },
    ],
  ])("is %s, attached inline", async (_which, type, prepare) => {
    const admin = userOfNewTenant();
    const fileRefId = await prepare(admin);
    const { html, attachments } = await sendMail(admin, type);
    expect(html).toContain(type === PLAIN ? "Plain" : "Your invoice");
    expect(html).toContain('src="cid:logo"');
    expect(attachments).toMatchObject([await inlineLogo(fileRefId)]);
  });

  test("is 28px high in the built-in header", async () => {
    const admin = userOfNewTenant();
    await brandingLogo(admin);
    expect((await sendMail(admin, PLAIN)).html).toContain('height="28"');
  });

  test("is attached to an immediate mail too, which no job sends", async () => {
    const admin = userOfNewTenant();
    const fileRefId = await linkLogo(admin, await publishMail(admin, INVOICE));
    await stack.http.writeOk(SEND, { type: INVOICE, immediate: true }, admin);
    const { html, attachments } = mailOf(admin);
    expect(html).toContain('src="cid:logo"');
    expect(attachments).toMatchObject([await inlineLogo(fileRefId)]);
  });

  test("cannot be another tenant's file, so none reaches the mail", async () => {
    const admin = userOfNewTenant();
    const value = await uploadBrandingLogo(userOfNewTenant());
    const setting = { key: BRANDING_QN.logoFile, value };
    const refused = await stack.http.writeErr("config:write:set", setting, admin);
    expectErrorIncludes(refused, "invalid_logo_file");

    const { html, attachments } = await sendMail(admin, INVOICE);
    expect(html).toContain("Your invoice");
    expect(html).not.toContain("cid:logo");
    expect(attachments).toEqual([]);
  });

  test("is a data URI on the unsubscribe page", async () => {
    const admin = userOfNewTenant();
    const fileRefId = await brandingLogo(admin);
    const dispatchSystemQuery = makeDispatchSystemQuery(stack.dispatcher);
    const readChrome = createUnsubscribePageChromeReader({ dispatchSystemQuery });
    const chrome = await readChrome(admin.tenantId, "en");
    expect(chrome?.logoUrl).toBe(`data:image/png;base64,${await storedBase64(fileRefId)}`);
  });
});

describe("the files of a mail", () => {
  test("are the inline logo, then the template's file, then the one given to notify", async () => {
    const admin = userOfNewTenant();
    const templateId = await publishMail(admin, INVOICE);
    const logo = await linkLogo(admin, templateId);
    const scan = await uploadPdf(admin);
    const terms = await linkPdf(admin, templateId, "terms");
    expect(terms).not.toBe(scan);

    const { html, attachments } = await sendMail(admin, INVOICE, scan);
    expect(html).toContain('src="cid:logo"');
    expect(attachments).toMatchObject([
      { ...(await inlineLogo(logo)), fileName: expect.any(String) },
      pdfNamed("terms.pdf"),
      pdfNamed("rechnung.pdf"),
    ]);
  });

  test("include the system template's file, with and without an override", async () => {
    await linkPdf(TestUsers.systemAdmin, await systemTemplateId(SYSTEM_FILE), "terms");
    const without = await sendMail(userOfNewTenant(), SYSTEM_FILE);
    expect(without.attachments).toMatchObject([pdfNamed("terms.pdf")]);

    const admin = userOfNewTenant();
    const own = await publishMail(admin, SYSTEM_FILE, { content: "<p>Own text</p>" });
    await linkPdf(admin, own, "extra");
    const { html, attachments } = await sendMail(admin, SYSTEM_FILE);
    expect(html).toContain("Own text");
    expect(attachments).toMatchObject([pdfNamed("terms.pdf"), pdfNamed("extra.pdf")]);
  });

  test("include a linked PDF template, printed with the mail's variables and locale", async () => {
    const statement = pdf(STATEMENT, { locale: "en" });
    const { upsertSystem, resourceLinkPdf } = TemplateResolverHandlers;
    await stack.http.writeOk(upsertSystem, statement, TestUsers.systemAdmin);
    const admin = userOfNewTenant();
    const linked = {
      templateId: await publishMail(admin, INVOICE),
      key: "statement",
      templateSlug: STATEMENT,
      fileName: "statement.pdf",
    };
    await stack.http.writeOk(resourceLinkPdf, linked, admin);

    const { attachments } = await sendMail(admin, INVOICE);
    expect(attachments).toMatchObject([
      {
        kind: "rendered-pdf",
        templateSlug: STATEMENT,
        fileName: "statement.pdf",
        contentType: "application/pdf",
        base64: PRINTED.toString("base64"),
      },
    ]);
    expect(printed).toEqual([{ slug: STATEMENT, locale: "en", variables: {} }]);
  });

  test("never include another tenant's: the send ends as failed without a retry", async () => {
    const admin = userOfNewTenant();
    const fileRefId = await uploadPdf(userOfNewTenant());
    await publishMail(admin, INVOICE);

    jobErrors.length = 0;
    await stack.http.writeOk(SEND, { type: INVOICE, fileRefId }, admin);
    await stack.drainJobs();

    expect(jobErrors).toEqual([]);
    expect(mailsOf(admin)).toEqual([]);
    const ofInvoice = { tenantId: admin.tenantId, notificationType: INVOICE };
    const attempts = await selectMany(stack.db, deliveryAttemptsTable, ofInvoice);
    expect(attempts).toMatchObject([{ status: "failed", error: "send_failed" }]);
  });
});
