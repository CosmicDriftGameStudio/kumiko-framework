// Uploads, bundle imports and locale copies store their files before the transaction, which only
// creates the rows; a write that does not commit removes the files again.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  executeRawQuery,
  table as pgTable,
  selectMany,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromBytes,
  createInMemoryFileProvider,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { templateResourcesTable } from "../table.ts";
import { TemplateResolverHandlers } from "../web/qualified-names.ts";
import {
  bundle,
  LOCKED,
  mail,
  PDF_FILE,
  PNG_BASE64,
  pdf,
  templateSuite,
} from "./template-stage.ts";

const FIXTURE = "upload-fixture";
const SWITCH_FIXTURE = "upload-switch-fixture";
const switchedTo = userOfNewTenant();

const storage = createInMemoryFileProvider();
/** Open transactions at each storage call since the last reset. */
let openTransactions: number[] = [];
/** Runs once after the next file was written: between that phase and the transaction. */
let afterNextWrite: (() => Promise<unknown>) | null = null;
/** Writes that still succeed before one fails. */
let writesBeforeFailure = Number.POSITIVE_INFINITY;
let failTemplateSave = false;
beforeEach(() => {
  openTransactions = [];
  afterNextWrite = null;
  writesBeforeFailure = Number.POSITIVE_INFINITY;
  failTemplateSave = false;
});

const countOpenTransactions = async () => {
  const [row] = await executeRawQuery<{ count: number }>(
    stack.db,
    `SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
  );
  openTransactions.push(row?.count ?? -1);
};
const storageProvider: InMemoryFileProvider = {
  ...storage,
  async write(key, data, mimeType) {
    await countOpenTransactions();
    if (writesBeforeFailure === 0) throw new Error("storage write failed");
    writesBeforeFailure -= 1;
    const written = await storage.write(key, data, mimeType);
    const hook = afterNextWrite;
    afterNextWrite = null;
    await hook?.();
    return written;
  },
  async read(key) {
    await countOpenTransactions();
    return storage.read(key);
  },
};

const access = { roles: ["TenantAdmin"] };
const uploadSchema = z.object({
  sourceFileRefId: z.uuid(),
  templateId: z.string(),
  key: z.string(),
});
const bundleSchema = z.object({ bundle: z.unknown() });
const { resourceUpload, importBundle } = TemplateResolverHandlers;

const fixture = defineFeature(FIXTURE, (r) => {
  r.requires({ features: ["template-resolver"] });
  // An inline projection runs in the write transaction: failing it rolls back after the upload.
  const failInTransaction = async () => {
    if (failTemplateSave) throw new Error("forced in-transaction failure");
  };
  r.projection({
    name: "fail-template-save",
    source: "template-resource",
    table: pgTable("upload_fixture_failing_projection", { id: uuid("id").primaryKey() }),
    apply: {
      "template-resource.created": failInTransaction,
      "template-resource.updated": failInTransaction,
    },
  });
  for (const [prefix, options] of [
    ["orchestrate", { transaction: "perCommand" }],
    ["nested", {}],
  ] as const) {
    r.writeHandler(
      defineWriteHandler({
        name: `${prefix}-upload`,
        schema: uploadSchema,
        access,
        ...options,
        handler: (event, ctx) => ctx.dispatch.write(resourceUpload, event.payload),
      }),
    );
    r.writeHandler(
      defineWriteHandler({
        name: `${prefix}-bundle`,
        schema: bundleSchema,
        access,
        ...options,
        handler: (event, ctx) => ctx.dispatch.write(importBundle, event.payload),
      }),
    );
  }
  r.writeHandler(
    defineWriteHandler({
      name: "upload-in-transaction",
      schema: z.object({}),
      access,
      handler: (_event, ctx) =>
        createFileRefFromBytes(ctx, {
          fileName: "probe.pdf",
          mimeType: "application/pdf",
          data: PDF_FILE,
        }),
    }),
  );
});

// writeAs needs an identity-switch grant; a feature of its own keeps it away from the others.
const switchFixture = defineFeature(SWITCH_FIXTURE, (r) => {
  r.requires({ features: ["template-resolver"] });
  r.systemScope();
  const options = { access, transaction: "perCommand" } as const;
  r.writeHandler(
    defineWriteHandler({
      name: "switch-upload",
      schema: uploadSchema,
      ...options,
      handler: (event, ctx) => ctx.dispatch.writeAs(switchedTo, resourceUpload, event.payload),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "switch-bundle",
      schema: bundleSchema,
      ...options,
      handler: (event, ctx) => ctx.dispatch.writeAs(switchedTo, importBundle, event.payload),
    }),
  );
});

const { stack, as, system, inSystemTenant, storedRow, storedFile, forgetFile, freshSlug } =
  templateSuite({ files: { storageProvider }, features: [fixture, switchFixture] });

type Caller = ReturnType<typeof as>;
type LinkedFile = { fileRefId: string };
type SnapshotOf = { keys: string[]; fileRefs: number };

const ATTACHMENT = { key: "offer", purpose: "attachment", fileName: "offer.pdf" };
const logoFor = async (caller: Caller, templateId: string) => ({
  templateId,
  key: "logo",
  sourceFileRefId: await caller.uploadImage(),
});
const offerFor = async (caller: Caller, templateId: string) => ({
  templateId,
  ...ATTACHMENT,
  sourceFileRefId: await caller.uploadPdf(),
});

/** A delivered mail with a linked image and an attached PDF. */
const deliveredWithFiles = async () => {
  const slug = freshSlug();
  const { id } = await inSystemTenant.saveSystem(mail(slug));
  const uploaded = async (payload: object) =>
    (await inSystemTenant.call<LinkedFile>("resourceUpload", payload)).fileRefId;
  const image = await uploaded(await logoFor(inSystemTenant, id));
  const attachment = await uploaded(await offerFor(inSystemTenant, id));
  openTransactions = [];
  return { slug, image, attachment };
};
const toEnglish = (slug: string) => ({ slug, kind: "mail", fromLocale: "de", toLocale: "en" });

const LOGO = { fileName: "logo.png", contentType: "image/png", base64: PNG_BASE64 };
const OFFER = {
  fileName: "offer.pdf",
  contentType: "application/pdf",
  purpose: "attachment",
  base64: PDF_FILE.toString("base64"),
};
const withFiles = (slug: string, more: object = {}) => ({
  bundle: { ...bundle(slug, "Hallo"), resources: { logo: LOGO, offer: OFFER }, ...more },
});

const snapshot = async (): Promise<SnapshotOf> => ({
  keys: [...storage.keys()].sort(),
  fileRefs: (await selectMany(stack.db, fileRefsTable)).length,
});
const localesOf = async (tenantId: TenantId, slug: string) =>
  (await selectMany(stack.db, templateResourcesTable, { tenantId, slug })).map((row) => row.locale);

/** What the refused call answers; it must leave no file and no file record behind. */
const refusedWithoutTrace = async (caller: Caller, name: string, payload: object) => {
  const before = await snapshot();
  openTransactions = [];
  const refusal = await caller.refusal(name, payload);
  expect(await snapshot()).toEqual(before);
  return refusal;
};

describe("storage is used while no transaction is open", () => {
  test("the probe sees an open transaction when a handler stores inside it", async () => {
    await as().call(`${FIXTURE}:write:upload-in-transaction`);
    expect(openTransactions.some((count) => count > 0)).toBe(true);
  });

  test("by an upload, which reads the source and writes the copy", async () => {
    const admin = as();
    const payload = await logoFor(admin, (await admin.save(mail(freshSlug()))).id);
    openTransactions = [];
    await admin.call("resourceUpload", payload);
    expect(openTransactions).toEqual([0, 0]);
  });

  test("by a bundle import, which writes every file", async () => {
    await as().call("importBundle", withFiles(freshSlug()));
    expect(openTransactions).toEqual([0, 0]);
  });

  test("by a locale copy, whose files belong to the copying tenant", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const { slug, image, attachment } = await deliveredWithFiles();
    const keysBefore = new Set(storage.keys());
    const systemFiles = () => selectMany(stack.db, fileRefsTable, { tenantId: SYSTEM_TENANT_ID });
    const systemFilesBefore = await systemFiles();

    const copied = await admin.call("copyLocale", toEnglish(slug));

    expect(openTransactions).toEqual([0, 0, 0, 0]);
    const own = await selectMany<{ id: string; storageKey: string; fileName: string }>(
      stack.db,
      fileRefsTable,
      { tenantId },
    );
    const newKeys = storage.keys().filter((key) => !keysBefore.has(key));
    expect(newKeys).toHaveLength(2);
    expect(newKeys.every((key) => key.startsWith(`${tenantId}/`))).toBe(true);
    expect(own.map((file) => file.storageKey).sort()).toEqual(newKeys.sort());
    expect(await systemFiles()).toHaveLength(systemFilesBefore.length);

    const stored = await Promise.all(own.map(({ id }) => storedFile(id)));
    /** The id of the tenant's own file with the same bytes. */
    const copyOf = async (id: string) => {
      const source = Buffer.from((await storedFile(id)).bytes);
      const copy = own[stored.findIndex(({ bytes }) => source.equals(bytes))];
      if (copy === undefined) throw new Error(`no copy has the bytes of ${id}`);
      return copy.id;
    };
    expect(Buffer.from((await storedFile(attachment)).bytes)).toEqual(PDF_FILE);
    expect(await admin.linked(copied.id)).toEqual({
      logo: await copyOf(image),
      offer: { kind: "file", fileRefId: await copyOf(attachment), fileName: "offer.pdf" },
    });
  });
});

describe("a refusal before the transaction stores nothing", () => {
  test("a copy onto an existing locale without overwrite", async () => {
    const admin = as();
    const { slug } = await deliveredWithFiles();
    await admin.call("copyLocale", toEnglish(slug));
    expect(await refusedWithoutTrace(admin, "copyLocale", toEnglish(slug))).toBe(
      "400 validation_error locale:target_exists",
    );
  });

  test("an SVG image", async () => {
    const admin = as();
    const { id: templateId } = await admin.save(mail(freshSlug()));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
    const file = { name: "logo.svg", type: "image/svg+xml" };
    const sourceFileRefId = await admin.upload(Buffer.from(svg), file);
    const payload = { sourceFileRefId, templateId, key: "logo" };
    expect(await refusedWithoutTrace(admin, "resourceUpload", payload)).toBe(
      "422 unprocessable template_resource_unsupported_image",
    );
  });

  test("an image for an unknown template", async () => {
    const admin = as();
    const payload = await logoFor(admin, crypto.randomUUID());
    expect(await refusedWithoutTrace(admin, "resourceUpload", payload)).toBe(LOCKED);
  });

  test("a TenantAdmin's image for another tenant", async () => {
    const [admin, other] = [as(), as()];
    const { tenantId } = other.user;
    const payload = await logoFor(admin, (await other.save(mail(freshSlug()))).id);
    const forOther = { ...payload, tenantIdOverride: tenantId };
    expect(await refusedWithoutTrace(admin, "resourceUpload", forOther)).toBe(
      "403 access_denied tenant_override_requires_system_admin",
    );
    expect(storage.keys().some((key) => key.startsWith(`${tenantId}/`))).toBe(false);
  });

  test("a system bundle with files imported from another tenant", async () => {
    const payload = withFiles(freshSlug());
    expect(await refusedWithoutTrace(system, "importBundleSystem", payload)).toBe(
      "400 validation_error bundle.resources:system_resources_need_system_tenant",
    );
  });

  test.each([
    [
      "an invalid locale",
      { locales: { de_DE: { body: "<p>Hallo</p>", meta: { subject: "H" } } } },
      "400 validation_error bundle.locales.de_DE:invalid_key",
    ],
    [
      "a mail without a subject",
      { locales: { de: { body: "<p>Hallo</p>", meta: {} } } },
      "400 validation_error locales.de.meta.subject:invalid_meta",
    ],
    [
      "an attachment on a document",
      { kind: "document-pdf", locales: { de: { body: "<p>Hallo</p>" } } },
      "422 unprocessable template_attachment_invalid",
    ],
  ])("a bundle with %s", async (_, broken, refusal) => {
    const payload = withFiles(freshSlug(), broken);
    expect(await refusedWithoutTrace(as(), "importBundle", payload)).toBe(refusal);
    expect(openTransactions).toEqual([]);
  });
});

describe("a failure after an upload removes the files again", () => {
  test("a bundle whose second file is invalid, after storing the first", async () => {
    const base64 = Buffer.from("<html>").toString("base64");
    const offer = { ...OFFER, fileName: "offer.html", contentType: "text/html", base64 };
    const payload = withFiles(freshSlug(), { resources: { logo: LOGO, offer } });
    expect(await refusedWithoutTrace(as(), "importBundle", payload)).toBe(
      "422 unprocessable template_attachment_unsupported_type",
    );
    expect(openTransactions).toHaveLength(1);
  });

  test("a copy whose second file cannot be stored", async () => {
    const admin = as();
    const { slug } = await deliveredWithFiles();
    writesBeforeFailure = 1;
    expect(await refusedWithoutTrace(admin, "copyLocale", toEnglish(slug))).toBe(
      "500 internal_error",
    );
    // Two reads and two writes, the second of which failed.
    expect(openTransactions).toHaveLength(4);
    expect(await localesOf(admin.user.tenantId, slug)).toEqual([]);
  });

  test.each([
    ["an image", logoFor],
    ["an attachment", offerFor],
  ])("%s whose link cannot be saved", async (_, payloadFor) => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const payload = await payloadFor(admin, id);
    failTemplateSave = true;
    expect(await refusedWithoutTrace(admin, "resourceUpload", payload)).toBe("500 internal_error");
    expect(openTransactions).toHaveLength(2);
    expect(await admin.linked(id)).toEqual({});
  });

  test("a bundle whose template cannot be saved, with both files", async () => {
    const admin = as();
    const slug = freshSlug();
    failTemplateSave = true;
    const refusal = await refusedWithoutTrace(admin, "importBundle", withFiles(slug));
    expect(refusal).toBe("500 internal_error");
    expect(openTransactions).toHaveLength(2);
    expect(await localesOf(admin.user.tenantId, slug)).toEqual([]);
  });

  test("a copy whose template cannot be saved", async () => {
    const admin = as();
    const { slug } = await deliveredWithFiles();
    failTemplateSave = true;
    const refusal = await refusedWithoutTrace(admin, "copyLocale", toEnglish(slug));
    expect(refusal).toBe("500 internal_error");
    expect(openTransactions).toHaveLength(4);
    expect(await localesOf(admin.user.tenantId, slug)).toEqual([]);
  });

  test("a copy whose source the tenant replaced after the upload", async () => {
    const admin = as();
    const { slug } = await deliveredWithFiles();
    afterNextWrite = () => admin.save(mail(slug, { status: "draft" }));
    const refusal = await refusedWithoutTrace(admin, "copyLocale", toEnglish(slug));
    expect(refusal).toBe("409 version_conflict");
    expect(await localesOf(admin.user.tenantId, slug)).toEqual(["de"]);
  });
});

describe("a locale copy", () => {
  test("carries a PDF link over without using the storage", async () => {
    const admin = as();
    const [slug, templateSlug] = [freshSlug(), freshSlug()];
    await system.saveSystem(pdf(templateSlug));
    const { id: templateId } = await inSystemTenant.saveSystem(mail(slug));
    const link = { templateSlug, fileName: "invoice.pdf" };
    await inSystemTenant.call("resourceLinkPdf", { templateId, key: "invoice", ...link });
    const before = await snapshot();
    const copied = await admin.call("copyLocale", toEnglish(slug));
    expect(openTransactions).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect(await admin.linked(copied.id)).toEqual({ invoice: { kind: "rendered-pdf", ...link } });
  });

  test("leaves out an entry whose file is gone", async () => {
    const admin = as();
    const { slug, attachment } = await deliveredWithFiles();
    await forgetFile(attachment);
    const copied = await admin.call("copyLocale", toEnglish(slug));
    expect(Object.keys(await admin.linked(copied.id))).toEqual(["logo"]);
  });
});

describe("called by another handler", () => {
  test.each([
    ["ctx.dispatch.write in the own tenant", `${FIXTURE}:write:orchestrate`, undefined],
    ["writeAs in the switched-to tenant", `${SWITCH_FIXTURE}:write:switch`, switchedTo],
  ])("a perCommand handler stores the files through %s", async (_, handler, target) => {
    const caller = as();
    const owner = as(target ?? caller.user);
    const { tenantId } = owner.user;
    const { id } = await owner.save(mail(freshSlug()));
    const payload = await logoFor(owner, id);
    const { fileRefId } = await caller.call<LinkedFile>(`${handler}-upload`, payload);
    expect(await owner.linked(id)).toEqual({ logo: fileRefId });
    const uploaded = await storedFile(fileRefId);
    expect(uploaded.tenantId).toBe(tenantId);
    expect(uploaded.storageKey).toStartWith(`${tenantId}/`);

    const slug = freshSlug();
    await caller.call(`${handler}-bundle`, withFiles(slug));
    const imported = await storedRow({ slug });
    expect(imported.tenantId).toBe(tenantId);
    expect(await owner.linked(imported.id)).toEqual({
      logo: expect.any(String),
      offer: { kind: "file", fileRefId: expect.any(String), fileName: "offer.pdf" },
    });
    const files = await selectMany<{ storageKey: string }>(stack.db, fileRefsTable, { tenantId });
    // The uploaded source, its copy and the two files of the bundle.
    expect(files).toHaveLength(4);
    expect(files.every((file) => file.storageKey.startsWith(`${tenantId}/`))).toBe(true);
  });

  test.each([
    [
      "an upload",
      "nested-upload",
      async (admin: Caller) => logoFor(admin, (await admin.save(mail(freshSlug()))).id),
    ],
    ["a bundle import", "nested-bundle", async () => withFiles(freshSlug())],
  ])("a normal handler cannot nest %s", async (_, handler, payloadFor) => {
    const admin = as();
    const payload = await payloadFor(admin);
    const before = await snapshot();
    expect(await admin.error(`${FIXTURE}:write:${handler}`, payload)).toMatchObject({
      httpStatus: 500,
      message: expect.stringContaining("has a pre-transaction phase"),
    });
    expect(await snapshot()).toEqual(before);
  });
});
