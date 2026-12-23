import { describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { LOCKED, mail, PDF_FILE, pdf, templateSuite } from "./template-stage.ts";

const { as, system, storedFile, freshSlug } = templateSuite({
  files: { storageProvider: createInMemoryFileProvider() },
});

type Caller = ReturnType<typeof as>;
type FileEntry = { kind: string; fileRefId: string; fileName: string };
type ExportedMail = {
  resources: Record<string, { purpose?: string; fileName: string; base64: string }>;
  pdfAttachments: Record<string, unknown>;
};

const INVALID = "422 unprocessable template_attachment_invalid";
const LIMIT = "422 unprocessable template_attachment_limit";
const NO_DOCUMENT = "422 unprocessable template_attachment_pdf_template_missing";
const KEY_IN_USE = { details: { reason: "template_attachment_invalid", code: "key_in_use" } };
const BAD_FILE_NAME = "bundle.pdfAttachments.invoice.fileName:custom";
const IN_BUNDLE = {
  fileName: "a.pdf",
  contentType: "application/pdf",
  base64: PDF_FILE.toString("base64"),
  purpose: "attachment",
};

/** An uploaded PDF, addressed to the template as attachment `offer`. */
const offerFor = async (caller: Caller, templateId: string, more: object = {}) => ({
  sourceFileRefId: await caller.uploadPdf(),
  templateId,
  key: "offer",
  purpose: "attachment",
  fileName: "offer.pdf",
  ...more,
});
const attach = async (caller: Caller, templateId: string, more: object = {}) =>
  caller.call<FileEntry>("resourceUpload", await offerFor(caller, templateId, more));
const attachRefusal = async (caller: Caller, templateId: string, more: object = {}) =>
  caller.refusal("resourceUpload", await offerFor(caller, templateId, more));
const linkImage = async (caller: Caller, templateId: string) => {
  const image = { sourceFileRefId: await caller.uploadImage(), templateId, key: "logo" };
  await caller.call("resourceUpload", { ...image, purpose: "image" });
};
/** The PDF template linked under `invoice`. */
const invoice = (templateId: string, templateSlug: string, more: object = {}) => ({
  templateId,
  key: "invoice",
  templateSlug,
  fileName: "a.pdf",
  ...more,
});
const deliveredPdf = async (slug = freshSlug()) => {
  const { id } = await system.saveSystem(pdf(slug));
  return { id, slug };
};
const toEnglish = (slug: string) => ({ slug, kind: "mail", fromLocale: "de", toLocale: "en" });
const exported = (caller: Caller, slug: string) =>
  caller.call<ExportedMail>("exportBundle", { slug, kind: "mail" });
const bytesOf = (base64 = "") => Buffer.from(base64, "base64");
const times = (count: number) => Array.from({ length: count }, (_, index) => index);

describe("a file attached to a mail", () => {
  test("a PDF is stored byte for byte and linked as a file until removed", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const result = await attach(admin, id);
    expect(result).toMatchObject({
      key: "offer",
      fileName: "offer.pdf",
      contentType: "application/pdf",
      size: PDF_FILE.length,
    });
    const { fileRefId } = result;
    expect(await admin.linked(id)).toEqual({
      offer: { kind: "file", fileRefId, fileName: "offer.pdf" },
    });
    const { tenantId, bytes } = await storedFile(fileRefId);
    expect(tenantId).toBe(admin.user.tenantId);
    expect(Buffer.from(bytes)).toEqual(PDF_FILE);

    await admin.call("resourceRemove", { templateId: id, key: "offer" });
    expect(await admin.linked(id)).toEqual({});
  });

  test("a file that is no PDF, PNG or JPEG is refused by its content", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const text = { name: "offer.txt", type: "text/plain" };
    const sourceFileRefId = await admin.upload(Buffer.from("plain text"), text);
    expect(await attachRefusal(admin, id, { sourceFileRefId })).toBe(
      "422 unprocessable template_attachment_unsupported_type",
    );
    expect(await admin.linked(id)).toEqual({});
  });

  test("it needs a template and a plain file name", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    expect(await attachRefusal(admin, id, { templateId: undefined })).toBe(
      "400 validation_error templateId:invalid_type",
    );
    expect(await attachRefusal(admin, id, { fileName: undefined })).toBe(INVALID);
    expect(await attachRefusal(admin, id, { fileName: "../a.pdf" })).toBe(INVALID);
  });

  test("only mail templates take one", async () => {
    const admin = as();
    const { id } = await admin.save(pdf(freshSlug()));
    expect(await attachRefusal(admin, id)).toBe(INVALID);
  });

  test("the 11th is refused, replacing one of ten is not", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    for (const index of times(10)) await attach(admin, id, { key: `file${index}` });
    expect(await attachRefusal(admin, id, { key: "file10" })).toBe(LIMIT);
    await attach(admin, id, { key: "file0" });
    expect(Object.keys(await admin.linked(id))).toHaveLength(10);
  });

  test("neither replaces the image under its key nor is replaced by one", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    await linkImage(admin, id);
    await attach(admin, id);
    const before = await admin.linked(id);
    const image = { sourceFileRefId: await admin.uploadImage(), purpose: "image" };
    for (const upload of [
      await offerFor(admin, id, { key: "logo" }),
      await offerFor(admin, id, { ...image, fileName: undefined }),
    ]) {
      expect(await admin.error("resourceUpload", upload)).toMatchObject(KEY_IN_USE);
    }
    expect(await admin.linked(id)).toEqual(before);
  });

  test("an upload of another tenant is not found", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const sourceFileRefId = await as().uploadPdf();
    expect(await attachRefusal(admin, id, { sourceFileRefId })).toBe(
      "404 not_found file_ref_not_found",
    );
    expect(await admin.linked(id)).toEqual({});
  });

  test("copy-locale and an exported bundle carry it", async () => {
    const admin = as();
    const other = as();
    const slug = freshSlug();
    const { id } = await admin.save(mail(slug));
    await attach(admin, id);
    const entry = { purpose: "attachment", fileName: "offer.pdf" };
    const bundle = await exported(admin, slug);
    expect(bundle.resources["offer"]).toMatchObject(entry);
    expect(bytesOf(bundle.resources["offer"]?.base64)).toEqual(PDF_FILE);
    await other.call("importBundle", { bundle });
    expect((await exported(other, slug)).resources["offer"]).toMatchObject(entry);

    const copied = await admin.call("copyLocale", toEnglish(slug));
    expect(await admin.linked(copied.id)).toEqual({
      offer: { kind: "file", fileName: "offer.pdf", fileRefId: expect.any(String) },
    });
  });

  test("a copy of the system mail gets its own file, which exports", async () => {
    const admin = as();
    const slug = freshSlug();
    const { id } = await system.saveSystem(mail(slug));
    const delivered = await attach(system, id, { tenantIdOverride: SYSTEM_TENANT_ID });
    const copied = await admin.call("copyLocale", toEnglish(slug));
    const { offer } = await admin.linked<{ offer: FileEntry }>(copied.id);
    expect(offer).toMatchObject({ kind: "file", fileName: "offer.pdf" });
    expect(offer.fileRefId).not.toBe(delivered.fileRefId);
    expect((await storedFile(offer.fileRefId)).tenantId).toBe(admin.user.tenantId);
    const { resources } = await exported(admin, slug);
    expect(bytesOf(resources["offer"]?.base64)).toEqual(PDF_FILE);
  });
});

describe("a PDF template linked to a mail", () => {
  test("only the entry is stored; copy-locale, bundle and remove follow it", async () => {
    const admin = as();
    const other = as();
    const slug = freshSlug();
    const { id } = await admin.save(mail(slug));
    const link = {
      templateSlug: (await deliveredPdf("billing:link-invoice")).slug,
      fileName: "rechnung-{{number}}.pdf",
    };
    const result = await admin.call<object>("resourceLinkPdf", {
      templateId: id,
      key: "invoice",
      ...link,
    });
    expect(result).toEqual({ key: "invoice", ...link });
    const entry = { invoice: { kind: "rendered-pdf", ...link } };
    expect(await admin.linked(id)).toEqual(entry);

    const bundle = await exported(admin, slug);
    expect(bundle).toMatchObject({ resources: {}, pdfAttachments: { invoice: link } });
    expect(bundle.resources).toEqual({});
    await other.call("importBundle", { bundle });
    expect((await exported(other, slug)).pdfAttachments).toEqual({ invoice: link });

    const copied = await admin.call("copyLocale", toEnglish(slug));
    expect(await admin.linked(copied.id)).toEqual(entry);
    await admin.call("resourceRemove", { templateId: id, key: "invoice" });
    expect(await admin.linked(id)).toEqual({});
  });

  test("only an active PDF template of the system or the own tenant counts", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const onlyMail = freshSlug();
    await system.saveSystem(mail(onlyMail));
    const foreign = freshSlug();
    await as().save(pdf(foreign));
    const archived = await deliveredPdf();
    await system.call("archiveSystem", { id: archived.id });
    for (const slug of ["exists-nowhere", onlyMail, foreign, archived.slug]) {
      expect(await admin.refusal("resourceLinkPdf", invoice(id, slug))).toBe(NO_DOCUMENT);
    }
    expect(await admin.linked(id)).toEqual({});
  });

  test("a bad file name, a bad slug and a PDF as target are refused", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const { slug } = await deliveredPdf();
    const tooLong = `${"a".repeat(200)}.pdf`;
    for (const fileName of ["a.txt", "../a.pdf", "a/b.pdf", "a\nb.pdf", tooLong]) {
      expect(await admin.refusal("resourceLinkPdf", invoice(id, slug, { fileName }))).toBe(INVALID);
    }
    expect(await admin.refusal("resourceLinkPdf", invoice(id, "Not A Slug"))).toBe(INVALID);
    const document = await admin.save(pdf(freshSlug()));
    expect(await admin.refusal("resourceLinkPdf", invoice(document.id, slug))).toBe(INVALID);
  });

  test("files and linked PDFs share the limit of ten", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const { slug } = await deliveredPdf();
    for (const index of times(5)) {
      await attach(admin, id, { key: `file${index}` });
      await admin.call("resourceLinkPdf", invoice(id, slug, { key: `pdf${index}` }));
    }
    const sixth = invoice(id, slug, { key: "pdf5" });
    expect(await admin.refusal("resourceLinkPdf", sixth)).toBe(LIMIT);
    expect(await attachRefusal(admin, id, { key: "file5" })).toBe(LIMIT);
    const renamed = { key: "pdf0", fileName: "renamed.pdf" };
    await admin.call("resourceLinkPdf", invoice(id, slug, renamed));
    expect(Object.keys(await admin.linked(id))).toHaveLength(10);
  });

  test("it does not replace the image under its key", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const { slug } = await deliveredPdf();
    await linkImage(admin, id);
    const before = await admin.linked(id);
    const overImage = invoice(id, slug, { key: "logo" });
    expect(await admin.error("resourceLinkPdf", overImage)).toMatchObject(KEY_IN_USE);
    expect(await admin.linked(id)).toEqual(before);
  });

  test("another tenant's mail takes none", async () => {
    const owner = as();
    const { id } = await owner.save(mail(freshSlug()));
    const { slug } = await deliveredPdf();
    expect(await as().refusal("resourceLinkPdf", invoice(id, slug))).toBe(LOCKED);
    expect(await owner.linked(id)).toEqual({});
  });
});

test.each([
  [
    "more than ten attachments",
    { resources: Object.fromEntries(times(11).map((index) => [`file${index}`, IN_BUNDLE])) },
    LIMIT,
  ],
  [
    "a bad file name of a PDF link",
    { pdfAttachments: { invoice: { templateSlug: "invoice", fileName: "../a.txt" } } },
    `400 validation_error ${BAD_FILE_NAME} ${BAD_FILE_NAME}`,
  ],
  [
    "one key for a file and a PDF link",
    {
      resources: { invoice: IN_BUNDLE },
      pdfAttachments: { invoice: { templateSlug: "invoice", fileName: "a.pdf" } },
    },
    "400 validation_error bundle.pdfAttachments:custom",
  ],
])("a bundle with %s is refused", async (_, extra, refusal) => {
  const locales = { de: { body: "<p>x</p>", meta: { subject: "Hi" } } };
  const bundle = { slug: freshSlug(), kind: "mail", contentFormat: "html", locales, ...extra };
  expect(await as().refusal("importBundle", { bundle })).toBe(refusal);
});
