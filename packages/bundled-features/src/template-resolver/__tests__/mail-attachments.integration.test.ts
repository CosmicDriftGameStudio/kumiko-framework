// Mail attachments and system copy-locale through the real stack: the file goes up via the
// multipart POST /api/files, resource-upload turns it into a stored attachment entry of a mail
// template, and the other handlers carry or refuse it. No hand-fed rows.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  expectErrorIncludes,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import sharp from "sharp";
import { createTemplateResolverFeature } from "../feature.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

const TENANT_EDITABLE = tenantEditableTemplates(
  ["mail", "document-pdf"],
  [
    "att-copy",
    "att-bundle",
    "att-bundle-many",
    "link-round",
    "link-bundle-bad",
    "att-system-copy",
    "att-system-denied",
    "copy-archived-source",
    "copy-system-files",
    "export-mixed-format",
    "att-basic",
    "att-foreign",
    "att-invalid",
    "att-key-in-use",
    "att-limit",
    "att-pdf-kind",
    "att-remove",
    "att-type",
    "link-archived",
    "link-archived-doc",
    "link-basic",
    "link-image-key",
    "link-foreign",
    "link-foreign-doc",
    "link-invalid",
    "link-kind",
    "link-kind-doc",
    "link-limit",
    "link-limit-doc",
    "link-missing",
    "link-nonexistent",
    "link-only-mail",
    "link-round-doc",
    "link-scope",
    "link-scope-doc",
    "link-valid-doc",
    "rendered-pdf",
  ],
);

const tenantA = createTestUser({ id: 2, roles: ["TenantAdmin"], tenantId: testTenantId(10) });
const tenantB = createTestUser({ id: 3, roles: ["TenantAdmin"], tenantId: testTenantId(20) });
const systemAdmin = TestUsers.systemAdmin;
type Caller = typeof tenantA | typeof systemAdmin;

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

const provider = createInMemoryFileProvider();

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();

  return {
    features: [
      createFilesFeature(),
      createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE }),
    ],
    files: { storageProvider: provider },
  };
});

async function upload(
  as: Caller,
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

const uploadPdf = (as: Caller, bytes: Uint8Array = PDF_BYTES) =>
  upload(as, bytes, { name: "offer.pdf", type: "application/pdf" });

type AttachmentResult = {
  fileRefId: string;
  key: string;
  fileName: string;
  contentType: string;
  size: number;
};

async function createTemplate(
  as: Caller,
  slug: string,
  kind: "mail" | "document-pdf" = "mail",
  locale = "de",
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const handler =
    as === systemAdmin
      ? TemplateResolverHandlers.upsertSystem
      : TemplateResolverHandlers.upsertTenant;
  const created = await stack.http.writeOk<{ id: string }>(
    handler,
    {
      slug,
      kind,
      meta: kind === "mail" ? { subject: "Hello" } : {},
      locale,
      content: "<p>Hello</p>",
      contentFormat: "html",
      variableSchema: {},
      ...overrides,
    },
    as,
  );
  return created.id;
}

async function linkedOf(templateId: string, as: Caller) {
  const found = await stack.http.queryOk<{ linkedResources: string } | null>(
    TemplateResolverQueries.findById,
    { id: templateId },
    as,
  );
  return JSON.parse(found?.linkedResources ?? "{}") as Record<string, unknown>;
}

async function attach(
  as: Caller,
  templateId: string,
  key: string,
  fileName = "offer.pdf",
  bytes: Uint8Array = PDF_BYTES,
  type = "application/pdf",
): Promise<AttachmentResult> {
  const sourceFileRefId = await upload(as, bytes, { name: fileName, type });
  return stack.http.writeOk<AttachmentResult>(
    TemplateResolverHandlers.resourceUpload,
    { sourceFileRefId, templateId, key, purpose: "attachment", fileName },
    as,
  );
}

const uploadResource = <T = unknown>(as: Caller, payload: Record<string, unknown>) =>
  stack.http.writeOk<T>(TemplateResolverHandlers.resourceUpload, payload, as);

const attachErr = (as: Caller, payload: Record<string, unknown>) =>
  stack.http.writeErr(
    TemplateResolverHandlers.resourceUpload,
    { purpose: "attachment", ...payload },
    as,
  );

// An 8x8 PNG uploaded for tenantA, addressed to the template as an inline image.
async function imagePayload(templateId: string, key: string) {
  const logo = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .png()
    .toBuffer();
  return {
    sourceFileRefId: await upload(tenantA, logo, { name: "logo.png", type: "image/png" }),
    templateId,
    key,
    purpose: "image",
  };
}

const linkPdf = <T = unknown>(as: Caller, payload: Record<string, unknown>) =>
  stack.http.writeOk<T>(TemplateResolverHandlers.resourceLinkPdf, payload, as);

const linkErr = (as: Caller, payload: Record<string, unknown>) =>
  stack.http.writeErr(TemplateResolverHandlers.resourceLinkPdf, payload, as);

const removeResource = (templateId: string, key: string) =>
  stack.http.writeOk(TemplateResolverHandlers.resourceRemove, { templateId, key }, tenantA);

function exportBundle<T>(slug: string, as: Caller): Promise<T> {
  return stack.http.queryOk<T>(TemplateResolverQueries.exportBundle, { slug, kind: "mail" }, as);
}

const importBundle = (bundle: unknown, as: Caller) =>
  stack.http.writeOk(TemplateResolverHandlers.importBundle, { bundle }, as);

const importBundleErr = (bundle: Record<string, unknown>) =>
  stack.http.writeErr(TemplateResolverHandlers.importBundle, { bundle }, tenantA);

const copyToEn = (slug: string, as: Caller, extra: Record<string, unknown> = {}) =>
  stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.copyLocale,
    { slug, kind: "mail", fromLocale: "de", toLocale: "en", ...extra },
    as,
  );

const isPdfBytes = (base64: string | undefined) =>
  Buffer.from(base64 ?? "", "base64").equals(Buffer.from(PDF_BYTES));

const PDF_ATTACHMENT = {
  fileName: "a.pdf",
  contentType: "application/pdf",
  base64: Buffer.from(PDF_BYTES).toString("base64"),
  purpose: "attachment",
};

const mailBundle = (slug: string, extra: Record<string, unknown>) => ({
  slug,
  kind: "mail",
  contentFormat: "html",
  locales: { de: { body: "<p>x</p>", meta: { subject: "Hi" } } },
  ...extra,
});

describe("template-resolver :: mail attachments", () => {
  test("a PDF is stored byte for byte and linked as a file entry", async () => {
    const templateId = await createTemplate(tenantA, "att-basic");
    const result = await attach(tenantA, templateId, "offer");

    expect(result).toMatchObject({
      key: "offer",
      fileName: "offer.pdf",
      contentType: "application/pdf",
    });
    expect(result.size).toBe(PDF_BYTES.length);
    expect(await linkedOf(templateId, tenantA)).toEqual({
      offer: { kind: "file", fileRefId: result.fileRefId, fileName: "offer.pdf" },
    });

    const [row] = await selectMany<{ storageKey: string; tenantId: string }>(
      stack.db,
      fileRefsTable,
      { id: result.fileRefId },
    );
    expect(row?.tenantId).toBe(tenantA.tenantId);
    expect(
      Buffer.from(await provider.read(row?.storageKey ?? "")).equals(Buffer.from(PDF_BYTES)),
    ).toBe(true);
  });

  test("a file that is not a PDF, PNG or JPEG is refused by its content", async () => {
    const templateId = await createTemplate(tenantA, "att-type");
    const sourceFileRefId = await upload(tenantA, new TextEncoder().encode("plain text"), {
      name: "offer.txt",
      type: "text/plain",
    });
    const err = await attachErr(tenantA, {
      sourceFileRefId,
      templateId,
      key: "offer",
      fileName: "offer.pdf",
    });
    expectErrorIncludes(err, '"reason":"template_attachment_unsupported_type"');
    expect(await linkedOf(templateId, tenantA)).toEqual({});
  });

  test("an attachment needs template, key and a plain file name", async () => {
    const templateId = await createTemplate(tenantA, "att-invalid");
    const sourceFileRefId = await uploadPdf(tenantA);
    const missingTemplate = await attachErr(tenantA, { sourceFileRefId, fileName: "a.pdf" });
    expectErrorIncludes(missingTemplate, '"path":"templateId"');
    const target = { sourceFileRefId, templateId, key: "offer" };
    for (const payload of [target, { ...target, fileName: "../a.pdf" }]) {
      const err = await attachErr(tenantA, payload);
      expectErrorIncludes(err, '"reason":"template_attachment_invalid"');
    }
  });

  test("only mail templates take attachments", async () => {
    const templateId = await createTemplate(tenantA, "att-pdf-kind", "document-pdf");
    const sourceFileRefId = await uploadPdf(tenantA);
    const target = { sourceFileRefId, templateId, key: "offer", fileName: "a.pdf" };
    const err = await attachErr(tenantA, target);
    expectErrorIncludes(err, '"reason":"template_attachment_invalid"');
  });

  test("the 11th attachment is refused, replacing an existing key is not", async () => {
    const templateId = await createTemplate(tenantA, "att-limit");
    for (let index = 0; index < 10; index++) await attach(tenantA, templateId, `file${index}`);

    const sourceFileRefId = await uploadPdf(tenantA);
    const eleventh = { sourceFileRefId, templateId, key: "file10", fileName: "a.pdf" };
    const err = await attachErr(tenantA, eleventh);
    expectErrorIncludes(err, '"reason":"template_attachment_limit"');

    await attach(tenantA, templateId, "file0");
    expect(Object.keys(await linkedOf(templateId, tenantA))).toHaveLength(10);
  });

  test("an attachment cannot replace the inline image under its key, nor an image the attachment", async () => {
    const templateId = await createTemplate(tenantA, "att-key-in-use");
    await uploadResource(tenantA, await imagePayload(templateId, "logo"));
    await attach(tenantA, templateId, "offer");
    const before = await linkedOf(templateId, tenantA);

    const attachOverImage = await attachErr(tenantA, {
      sourceFileRefId: await uploadPdf(tenantA),
      templateId,
      key: "logo",
      fileName: "a.pdf",
    });
    const imageOverAttachment = await stack.http.writeErr(
      TemplateResolverHandlers.resourceUpload,
      await imagePayload(templateId, "offer"),
      tenantA,
    );

    expectErrorIncludes(attachOverImage, '"code":"key_in_use"');
    expectErrorIncludes(imageOverAttachment, '"code":"key_in_use"');
    expect(await linkedOf(templateId, tenantA)).toEqual(before);
  });

  test("an upload of another tenant is not found", async () => {
    const templateId = await createTemplate(tenantB, "att-foreign");
    const foreign = await uploadPdf(tenantA);
    const target = { sourceFileRefId: foreign, templateId, key: "offer", fileName: "a.pdf" };
    const err = await attachErr(tenantB, target);
    expect(err.httpStatus).toBe(404);
    expect(await linkedOf(templateId, tenantB)).toEqual({});
  });

  test("resource-remove unlinks an attachment", async () => {
    const templateId = await createTemplate(tenantA, "att-remove");
    await attach(tenantA, templateId, "offer");
    await removeResource(templateId, "offer");
    expect(await linkedOf(templateId, tenantA)).toEqual({});
  });

  test("copy-locale carries the attachment entry", async () => {
    const templateId = await createTemplate(tenantA, "att-copy");
    await attach(tenantA, templateId, "offer");
    const copied = await copyToEn("att-copy", tenantA);
    const linked = await linkedOf(copied.id, tenantA);
    expect(Object.keys(linked)).toEqual(["offer"]);
    expect(linked["offer"]).toMatchObject({ kind: "file", fileName: "offer.pdf" });
  });

  test("an exported bundle imports with its attachment", async () => {
    type Bundle = {
      slug: string;
      resources: Record<string, { purpose?: string; fileName: string; base64: string }>;
    };
    const entry = { purpose: "attachment", fileName: "offer.pdf" };
    const templateId = await createTemplate(tenantA, "att-bundle");
    await attach(tenantA, templateId, "offer");
    const bundle = await exportBundle<Bundle>("att-bundle", tenantA);
    expect(bundle.resources["offer"]).toMatchObject(entry);
    expect(isPdfBytes(bundle.resources["offer"]?.base64)).toBe(true);

    await importBundle(bundle, tenantB);
    const again = await exportBundle<Bundle>("att-bundle", tenantB);
    expect(again.resources["offer"]).toMatchObject(entry);
  });

  test("a bundle attachment above ten entries is refused", async () => {
    const resources = Object.fromEntries(
      Array.from({ length: 11 }, (_, index) => [`file${index}`, PDF_ATTACHMENT]),
    );
    const err = await importBundleErr(mailBundle("att-bundle-many", { resources }));
    expectErrorIncludes(err, '"reason":"template_attachment_limit"');
  });
});

describe("template-resolver :: linked PDF template", () => {
  const invoiceLink = (templateId: string, templateSlug: string, fileName = "a.pdf") => ({
    templateId,
    key: "invoice",
    templateSlug,
    fileName,
  });

  test("links a system document template and stores only the entry", async () => {
    await createTemplate(systemAdmin, "billing:link-invoice", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-basic");
    const entry = { templateSlug: "billing:link-invoice", fileName: "rechnung-{{number}}.pdf" };
    const result = await linkPdf(
      tenantA,
      invoiceLink(templateId, entry.templateSlug, entry.fileName),
    );
    expect(result).toEqual({ key: "invoice", ...entry });
    expect(await linkedOf(templateId, tenantA)).toEqual({
      invoice: { kind: "rendered-pdf", ...entry },
    });
  });

  test("a document template that exists nowhere is refused, also a mail template slug", async () => {
    await createTemplate(systemAdmin, "link-only-mail");
    const templateId = await createTemplate(tenantA, "link-missing");
    for (const templateSlug of ["link-nonexistent", "link-only-mail"]) {
      const res = await linkErr(tenantA, invoiceLink(templateId, templateSlug));
      expectErrorIncludes(res, '"reason":"template_attachment_pdf_template_missing"');
    }
    expect(await linkedOf(templateId, tenantA)).toEqual({});
  });

  test("a document template of another tenant does not count", async () => {
    await createTemplate(tenantB, "link-foreign-doc", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-foreign");
    const res = await linkErr(tenantA, invoiceLink(templateId, "link-foreign-doc"));
    expectErrorIncludes(res, '"reason":"template_attachment_pdf_template_missing"');
  });

  test("an archived document template does not count as linkable", async () => {
    const docId = await createTemplate(systemAdmin, "link-archived-doc", "document-pdf");
    await stack.http.writeOk(TemplateResolverHandlers.archiveSystem, { id: docId }, systemAdmin);
    const templateId = await createTemplate(tenantA, "link-archived");
    const res = await linkErr(tenantA, invoiceLink(templateId, "link-archived-doc"));
    expectErrorIncludes(res, '"reason":"template_attachment_pdf_template_missing"');
    expect(await linkedOf(templateId, tenantA)).toEqual({});
  });

  test("a bad file name pattern or slug is refused as invalid", async () => {
    await createTemplate(systemAdmin, "link-valid-doc", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-invalid");
    for (const fileName of ["a.txt", "../a.pdf", "a/b.pdf", "a\nb.pdf", `${"a".repeat(200)}.pdf`]) {
      const res = await linkErr(tenantA, invoiceLink(templateId, "link-valid-doc", fileName));
      expectErrorIncludes(res, '"reason":"template_attachment_invalid"');
    }
    const badSlug = await linkErr(tenantA, invoiceLink(templateId, "Not A Slug"));
    expectErrorIncludes(badSlug, '"reason":"template_attachment_invalid"');
  });

  test("only mail templates take a linked PDF", async () => {
    await createTemplate(systemAdmin, "link-kind-doc", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-kind", "document-pdf");
    const res = await linkErr(tenantA, invoiceLink(templateId, "link-kind-doc"));
    expectErrorIncludes(res, '"reason":"template_attachment_invalid"');
  });

  test("files and linked PDFs share the limit of ten", async () => {
    await createTemplate(systemAdmin, "link-limit-doc", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-limit");
    const pdf = (key: string, fileName = "a.pdf") => ({
      templateId,
      key,
      templateSlug: "link-limit-doc",
      fileName,
    });
    for (let index = 0; index < 5; index++) await attach(tenantA, templateId, `file${index}`);
    for (let index = 0; index < 5; index++) await linkPdf(tenantA, pdf(`pdf${index}`));
    const refused = await linkErr(tenantA, pdf("pdf5"));
    expectErrorIncludes(refused, '"reason":"template_attachment_limit"');

    const sourceFileRefId = await uploadPdf(tenantA);
    const sixthFile = { sourceFileRefId, templateId, key: "file5", fileName: "a.pdf" };
    const uploadErr = await attachErr(tenantA, sixthFile);
    expectErrorIncludes(uploadErr, '"reason":"template_attachment_limit"');

    await linkPdf(tenantA, pdf("pdf0", "renamed.pdf"));
    expect(Object.keys(await linkedOf(templateId, tenantA))).toHaveLength(10);
  });

  test("linking a PDF over an inline image key is refused and keeps the image", async () => {
    await createTemplate(systemAdmin, "link-image-doc", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-image-key");
    await uploadResource(tenantA, await imagePayload(templateId, "logo"));
    const before = await linkedOf(templateId, tenantA);

    const refused = await linkErr(tenantA, {
      templateId,
      key: "logo",
      templateSlug: "link-image-doc",
      fileName: "a.pdf",
    });

    expectErrorIncludes(refused, '"code":"key_in_use"');
    expect(await linkedOf(templateId, tenantA)).toEqual(before);
  });

  test("a template of another tenant cannot be linked into", async () => {
    await createTemplate(systemAdmin, "link-scope-doc", "document-pdf");
    const foreignId = await createTemplate(tenantB, "link-scope");
    const res = await linkErr(tenantA, invoiceLink(foreignId, "link-scope-doc"));
    expect(res.httpStatus).toBe(403);
    expect(await linkedOf(foreignId, tenantB)).toEqual({});
  });

  test("resource-remove, copy-locale and the bundle round trip carry the entry", async () => {
    type Bundle = {
      pdfAttachments: Record<string, unknown>;
      resources: Record<string, unknown>;
    };
    await createTemplate(systemAdmin, "link-round-doc", "document-pdf");
    const templateId = await createTemplate(tenantA, "link-round");
    const link = { templateSlug: "link-round-doc", fileName: "r-{{n}}.pdf" };
    await linkPdf(tenantA, invoiceLink(templateId, link.templateSlug, link.fileName));

    const copied = await copyToEn("link-round", tenantA);
    expect(await linkedOf(copied.id, tenantA)).toEqual({
      invoice: { kind: "rendered-pdf", ...link },
    });

    const bundle = await exportBundle<Bundle>("link-round", tenantA);
    expect(bundle.resources).toEqual({});
    expect(bundle.pdfAttachments).toEqual({ invoice: link });

    // The document template does not exist for tenantB: import does not check, send would fail.
    await importBundle(bundle, tenantB);
    const imported = await exportBundle<Bundle>("link-round", tenantB);
    expect(imported.pdfAttachments).toEqual(bundle.pdfAttachments);

    await removeResource(templateId, "invoice");
    expect(await linkedOf(templateId, tenantA)).toEqual({});
  });

  test("a bundle with an invalid PDF link or a key used twice is refused", async () => {
    const badName = await importBundleErr(
      mailBundle("link-bundle-bad", {
        pdfAttachments: { invoice: { templateSlug: "invoice", fileName: "../a.txt" } },
      }),
    );
    expect(badName.httpStatus).toBe(400);

    const twice = await importBundleErr(
      mailBundle("link-bundle-bad", {
        resources: { invoice: PDF_ATTACHMENT },
        pdfAttachments: { invoice: { templateSlug: "invoice", fileName: "a.pdf" } },
      }),
    );
    expect(twice.httpStatus).toBe(400);
  });
});

describe("template-resolver :: copy-locale scope system", () => {
  test("a system admin copies a system template into another locale as a draft", async () => {
    await createTemplate(systemAdmin, "att-system-copy");
    const copied = await copyToEn("att-system-copy", systemAdmin, { scope: "system" });
    const found = await stack.http.queryOk<{
      scope: string;
      locale: string;
      status: string;
    } | null>(TemplateResolverQueries.findById, { id: copied.id }, systemAdmin);
    expect(found).toMatchObject({ scope: "system", locale: "en", status: "draft" });
  });

  test("a tenant admin is refused", async () => {
    await createTemplate(systemAdmin, "att-system-denied");
    const res = await stack.http.write(
      TemplateResolverHandlers.copyLocale,
      {
        slug: "att-system-denied",
        kind: "mail",
        fromLocale: "de",
        toLocale: "en",
        scope: "system",
      },
      tenantA,
    );
    expect(res.status).toBe(403);
  });
});

describe("template-resolver :: copy-locale source resolution", () => {
  async function contentOf(templateId: string, as: Caller): Promise<string | undefined> {
    const found = await stack.http.queryOk<{ content: string } | null>(
      TemplateResolverQueries.findById,
      { id: templateId },
      as,
    );
    return found?.content;
  }

  test("an archived tenant source is ignored and the active system row is copied", async () => {
    await createTemplate(systemAdmin, "copy-archived-source");
    const ownId = await createTemplate(tenantA, "copy-archived-source", "mail", "de", {
      content: "<p>tenant text</p>",
      status: "active",
    });
    await stack.http.writeOk(TemplateResolverHandlers.archive, { id: ownId }, tenantA);

    const copied = await copyToEn("copy-archived-source", tenantA);
    expect(await contentOf(copied.id, tenantA)).toBe("<p>Hello</p>");
  });

  test("copy from the system default gives the tenant its own attachment files that export", async () => {
    const systemTemplateId = await createTemplate(systemAdmin, "copy-system-files");
    const sourceFileRefId = await uploadPdf(systemAdmin);
    const systemAttachment = await uploadResource<AttachmentResult>(systemAdmin, {
      sourceFileRefId,
      templateId: systemTemplateId,
      key: "offer",
      purpose: "attachment",
      fileName: "offer.pdf",
      tenantIdOverride: SYSTEM_TENANT_ID,
    });

    const copied = await copyToEn("copy-system-files", tenantA);
    const linked = await linkedOf(copied.id, tenantA);
    const entry = linked["offer"] as { kind: string; fileRefId: string; fileName: string };
    expect(entry).toMatchObject({ kind: "file", fileName: "offer.pdf" });
    expect(entry.fileRefId).not.toBe(systemAttachment.fileRefId);

    const [row] = await selectMany<{ tenantId: string }>(stack.db, fileRefsTable, {
      id: entry.fileRefId,
    });
    expect(row?.tenantId).toBe(tenantA.tenantId);

    const bundle = await exportBundle<{ resources: Record<string, { base64: string }> }>(
      "copy-system-files",
      tenantA,
    );
    expect(isPdfBytes(bundle.resources["offer"]?.base64)).toBe(true);
  });

  test("export-bundle refuses locales that differ in their variable schema", async () => {
    await createTemplate(tenantA, "export-mixed-format", "mail", "de");
    const secondId = await createTemplate(tenantA, "export-mixed-format", "mail", "en", {
      variableSchema: { name: { type: "string" } },
    });
    expect(secondId).toBeString();
    const err = await stack.http.queryErr(
      TemplateResolverQueries.exportBundle,
      { slug: "export-mixed-format", kind: "mail" },
      tenantA,
    );
    expectErrorIncludes(err, "bundle_locales_differ");
  });
});
