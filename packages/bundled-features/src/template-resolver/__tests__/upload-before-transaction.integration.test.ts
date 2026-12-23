// resource-upload, import-bundle, import-bundle-system and copy-locale move all storage I/O in front of the
// transaction: the source is read and the binaries are written in the beforeTransaction phase, the
// transaction only creates fileRef rows and links them, and the phase's release removes the
// binaries when the transaction does not commit. Real stack, real HTTP calls.

import { beforeEach, describe, expect, test } from "bun:test";

import {
  createEventStoreExecutor,
  executeRawQuery,
  table as pgTable,
  selectMany,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromBytes,
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createTemplateResolverFeature } from "../feature.ts";
import { templateResourcesTable } from "../table.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

const TENANT_EDITABLE = tenantEditableTemplates(
  ["mail", "document-pdf"],
  [
    "upload-no-tx",
    "bundle-no-tx",
    "copy-no-tx",
    "copy-tenant-scope",
    "copy-target-exists",
    "svg-nothing",
    "override-nothing",
    "system-no-upload",
    "bundle-bad-locale",
    "bundle-bad-meta",
    "bundle-attachment-on-document",
    "bundle-second-resource-invalid",
    "release-upload",
    "release-attachment",
    "release-bundle",
    "copy-release",
    "copy-source-changes",
    "copy-pdf-link",
    "copy-source-gone",
    "copy-upload-fails",
    "orchestrated-upload",
    "orchestrated-bundle",
    "switched-upload",
    "switched-bundle",
    "nested-upload",
    "nested-bundle",
  ],
);

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PDF_BASE64 = Buffer.from(PDF_BYTES).toString("base64");

const FIXTURE = "upload-fixture";
const SWITCH_FIXTURE = "upload-switch-fixture";
const SWITCH_UPLOAD = `${SWITCH_FIXTURE}:write:switch-upload`;
const SWITCH_BUNDLE = `${SWITCH_FIXTURE}:write:switch-bundle`;
const ORCHESTRATE_UPLOAD = `${FIXTURE}:write:orchestrate-upload`;
const ORCHESTRATE_BUNDLE = `${FIXTURE}:write:orchestrate-bundle`;
const NESTED_UPLOAD = `${FIXTURE}:write:nested-upload`;
const NESTED_BUNDLE = `${FIXTURE}:write:nested-bundle`;
const UPLOAD_IN_TRANSACTION = `${FIXTURE}:write:upload-in-transaction`;

const tenantAAdmin = createTestUser({ id: 2, roles: ["TenantAdmin"], tenantId: testTenantId(10) });
const tenantBAdmin = createTestUser({ id: 3, roles: ["TenantAdmin"], tenantId: testTenantId(11) });
const systemAdmin = TestUsers.systemAdmin;

const baseProvider = createInMemoryFileProvider();
// Storage calls observed while a connection sat in an open transaction.
const idleInTransactionAtStorageCall: number[] = [];

async function idleInTransactionCount(): Promise<number> {
  const rows = await executeRawQuery<{ count: number }>(
    stack.db,
    `SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
  );
  return rows[0]?.count ?? -1;
}

// Runs once after the next binary was written, to change data between the before-transaction
// phase and the transaction.
let afterNextStorageWrite: (() => Promise<void>) | null = null;
// 1-based number of the storage write that throws, counted from the next write.
let failStorageWriteNumber: number | null = null;
let storageWritesSeen = 0;

const provider: InMemoryFileProvider = {
  ...baseProvider,
  async write(key, data, mimeType) {
    idleInTransactionAtStorageCall.push(await idleInTransactionCount());
    storageWritesSeen += 1;
    if (storageWritesSeen === failStorageWriteNumber) throw new Error("storage write failed");
    const written = await baseProvider.write(key, data, mimeType);
    const hook = afterNextStorageWrite;
    afterNextStorageWrite = null;
    await hook?.();
    return written;
  },
  async read(key) {
    idleInTransactionAtStorageCall.push(await idleInTransactionCount());
    return baseProvider.read(key);
  },
};

let failTemplateSaveInTransaction = false;
const failingProjectionTable = pgTable("upload_fixture_failing_projection", {
  id: uuid("id").primaryKey(),
});

const sourcePayload = z.object({
  sourceFileRefId: z.uuid(),
  templateId: z.string(),
  key: z.string(),
});
const bundlePayload = z.object({ bundle: z.unknown() });
const access = { roles: ["TenantAdmin"] };

const forwardUpload = (name: string, transaction?: "perCommand") =>
  defineWriteHandler({
    name,
    schema: sourcePayload,
    access,
    ...(transaction && { transaction }),
    handler: (event, ctx) =>
      ctx.dispatch.write(TemplateResolverHandlers.resourceUpload, event.payload),
  });
const forwardBundle = (name: string, transaction?: "perCommand") =>
  defineWriteHandler({
    name,
    schema: bundlePayload,
    access,
    ...(transaction && { transaction }),
    handler: (event, ctx) =>
      ctx.dispatch.write(TemplateResolverHandlers.importBundle, { bundle: event.payload.bundle }),
  });

const fixtureFeature = defineFeature(FIXTURE, (r) => {
  r.requires({ features: ["template-resolver"] });

  // An inline projection runs in the write transaction: failing it rolls back after the upload.
  const failInTransaction = async () => {
    if (failTemplateSaveInTransaction) throw new Error("forced in-transaction failure");
  };
  r.projection({
    name: "fail-template-save",
    source: "template-resource",
    table: failingProjectionTable,
    apply: {
      "template-resource.created": failInTransaction,
      "template-resource.updated": failInTransaction,
    },
  });

  r.writeHandler(forwardUpload("orchestrate-upload", "perCommand"));
  r.writeHandler(forwardBundle("orchestrate-bundle", "perCommand"));
  r.writeHandler(forwardUpload("nested-upload"));
  r.writeHandler(forwardBundle("nested-bundle"));
  // Control for the probe: storage I/O inside the transaction is observed as an open transaction.
  r.writeHandler(
    defineWriteHandler({
      name: "upload-in-transaction",
      schema: z.object({}),
      access,
      handler: (_event, ctx) =>
        createFileRefFromBytes(ctx, {
          fileName: "probe.pdf",
          mimeType: "application/pdf",
          data: PDF_BYTES,
        }),
    }),
  );
});

// writeAs needs an identity-switch grant; r.systemScope() on a separate feature keeps the grant
// away from the handlers above.
const switchFeature = defineFeature(SWITCH_FIXTURE, (r) => {
  r.requires({ features: ["template-resolver"] });
  r.systemScope();

  r.writeHandler(
    defineWriteHandler({
      name: "switch-upload",
      schema: sourcePayload,
      access,
      transaction: "perCommand",
      handler: (event, ctx) =>
        ctx.dispatch.writeAs(tenantBAdmin, TemplateResolverHandlers.resourceUpload, event.payload),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "switch-bundle",
      schema: bundlePayload,
      access,
      transaction: "perCommand",
      handler: (event, ctx) =>
        ctx.dispatch.writeAs(tenantBAdmin, TemplateResolverHandlers.importBundle, {
          bundle: event.payload.bundle,
        }),
    }),
  );
});

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();

  return {
    features: [
      createFilesFeature(),
      createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE }),
      fixtureFeature,
      switchFeature,
    ],
    files: { storageProvider: provider },
  };
});

beforeEach(() => {
  afterNextStorageWrite = null;
  failStorageWriteNumber = null;
  storageWritesSeen = 0;
  failTemplateSaveInTransaction = false;
  idleInTransactionAtStorageCall.length = 0;
});

type Actor = typeof tenantAAdmin;

async function uploadSource(
  as: Actor,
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

const uploadPng = (as: Actor) =>
  uploadSource(as, PNG_BYTES, { name: "logo.png", type: "image/png" });
const uploadPdf = (as: Actor) =>
  uploadSource(as, PDF_BYTES, { name: "offer.pdf", type: "application/pdf" });

const mailTemplate = (slug: string) => ({
  slug,
  kind: "mail",
  meta: { subject: "Hello" },
  locale: "de",
  content: "<p>Hello</p>",
  contentFormat: "html",
  variableSchema: {},
});

async function createTemplate(handler: string, template: object, as: Actor): Promise<string> {
  return (await stack.http.writeOk<{ id: string }>(handler, template, as)).id;
}
const createMailTemplate = (as: Actor, slug: string) =>
  createTemplate(TemplateResolverHandlers.upsertTenant, mailTemplate(slug), as);
const createSystemTemplate = (template: object) =>
  createTemplate(TemplateResolverHandlers.upsertSystem, template, systemAdmin);

async function linkedResourcesOf(templateId: string, as: Actor): Promise<unknown> {
  const found = await stack.http.queryOk<{ linkedResources: string } | null>(
    TemplateResolverQueries.findById,
    { id: templateId },
    as,
  );
  return JSON.parse(found?.linkedResources ?? "{}");
}

const upload = (payload: object, as: Actor = tenantAAdmin, handler?: string) =>
  stack.http.writeOk<{ fileRefId: string }>(
    handler ?? TemplateResolverHandlers.resourceUpload,
    payload,
    as,
  );
const uploadErr = (payload: object) =>
  stack.http.writeErr(TemplateResolverHandlers.resourceUpload, payload, tenantAAdmin);
const importBundle = (bundle: object, handler: string = TemplateResolverHandlers.importBundle) =>
  stack.http.writeOk(handler, { bundle }, tenantAAdmin);
const importErr = (bundle: object, handler: string = TemplateResolverHandlers.importBundle) =>
  stack.http.writeErr(handler, { bundle }, tenantAAdmin);

type SystemTemplateFiles = {
  readonly slug: string;
  readonly imageFileRefId: string;
  readonly attachmentFileRefId: string;
};

// A system-default mail template with a linked image and a file attachment; copy-locale has to
// give the copying tenant its own files for both.
async function createSystemTemplateWithFiles(slug: string): Promise<SystemTemplateFiles> {
  const templateId = await createSystemTemplate(mailTemplate(slug));
  const target = { templateId, tenantIdOverride: SYSTEM_TENANT_ID };
  const image = await upload(
    { ...target, sourceFileRefId: await uploadPng(systemAdmin), key: "logo" },
    systemAdmin,
  );
  const attachment = await upload(
    {
      ...target,
      sourceFileRefId: await uploadPdf(systemAdmin),
      key: "offer",
      purpose: "attachment",
      fileName: "offer.pdf",
    },
    systemAdmin,
  );
  return { slug, imageFileRefId: image.fileRefId, attachmentFileRefId: attachment.fileRefId };
}

const copyLocalePayload = (slug: string) => ({
  slug,
  kind: "mail" as const,
  fromLocale: "de",
  toLocale: "en",
});
const copyLocale = (slug: string) =>
  stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.copyLocale,
    copyLocalePayload(slug),
    tenantAAdmin,
  );
const copyErr = (slug: string) =>
  stack.http.writeErr(TemplateResolverHandlers.copyLocale, copyLocalePayload(slug), tenantAAdmin);

type StoredFile = { readonly tenantId: string; readonly storageKey: string };

async function storedFileOf(fileRefId: string): Promise<StoredFile> {
  const [row] = await selectMany<StoredFile>(stack.db, fileRefsTable, { id: fileRefId });
  if (row === undefined) throw new Error(`fileRef ${fileRefId} not found`);
  return row;
}

async function storedBytesOf(fileRefId: string): Promise<Buffer> {
  return Buffer.from(await baseProvider.read((await storedFileOf(fileRefId)).storageKey));
}

const templateRows = (slug: string) =>
  selectMany(stack.db, templateResourcesTable, { tenantId: tenantAAdmin.tenantId, slug });
const inTenant = (as: Actor) => (key: string) => key.startsWith(`${as.tenantId}/`);

function mailBundle(slug: string) {
  return {
    slug,
    kind: "mail" as const,
    contentFormat: "html" as const,
    locales: { de: { body: "<p>Hallo</p>", meta: { subject: "Hallo" } } },
    resources: {
      logo: { fileName: "logo.png", contentType: "image/png", base64: PNG_BASE64 },
      offer: {
        fileName: "offer.pdf",
        contentType: "application/pdf",
        base64: PDF_BASE64,
        purpose: "attachment" as const,
      },
    },
  };
}

type Snapshot = { readonly keys: readonly string[]; readonly fileRefs: number };

async function snapshot(): Promise<Snapshot> {
  const fileRefs = (await selectMany(stack.db, fileRefsTable)).length;
  return { keys: [...provider.keys()].sort(), fileRefs };
}

async function expectUnchanged(before: Snapshot): Promise<void> {
  expect(await snapshot()).toEqual(before);
}

function expectNoTransactionOpenDuringStorageCalls(): void {
  expect(idleInTransactionAtStorageCall.length).toBeGreaterThan(0);
  expect(idleInTransactionAtStorageCall.every((count) => count === 0)).toBe(true);
}

async function whileTemplateSaveFails<T>(run: () => Promise<T>): Promise<T> {
  failTemplateSaveInTransaction = true;
  const result = await run();
  failTemplateSaveInTransaction = false;
  return result;
}

describe("storage I/O runs without an open transaction", () => {
  test("the probe sees an open transaction when a handler stores inside it", async () => {
    await stack.http.writeOk(UPLOAD_IN_TRANSACTION, {}, tenantAAdmin);

    expect(idleInTransactionAtStorageCall.some((count) => count > 0)).toBe(true);
  });

  test("resource-upload reads the source and writes the binary with no transaction open", async () => {
    const templateId = await createMailTemplate(tenantAAdmin, "upload-no-tx");
    const sourceFileRefId = await uploadPng(tenantAAdmin);
    idleInTransactionAtStorageCall.length = 0;

    await upload({ sourceFileRefId, templateId, key: "logo" });

    expectNoTransactionOpenDuringStorageCalls();
  });

  test("import-bundle writes every binary with no transaction open", async () => {
    await importBundle(mailBundle("bundle-no-tx"));

    expect(idleInTransactionAtStorageCall.length).toBe(2);
    expectNoTransactionOpenDuringStorageCalls();
  });
});

describe("copy-locale from the system default", () => {
  test("reads the source files and writes the copies with no transaction open", async () => {
    const files = await createSystemTemplateWithFiles("copy-no-tx");
    idleInTransactionAtStorageCall.length = 0;

    const copied = await copyLocale(files.slug);

    expect(idleInTransactionAtStorageCall.length).toBe(4);
    expectNoTransactionOpenDuringStorageCalls();

    const linked = (await linkedResourcesOf(copied.id, tenantAAdmin)) as {
      logo: string;
      offer: { kind: string; fileRefId: string; fileName: string };
    };
    expect(linked.logo).not.toBe(files.imageFileRefId);
    expect(linked.offer).toMatchObject({ kind: "file", fileName: "offer.pdf" });
    expect(linked.offer.fileRefId).not.toBe(files.attachmentFileRefId);
    const image = await storedBytesOf(files.imageFileRefId);
    expect((await storedBytesOf(linked.logo)).equals(image)).toBe(true);
    expect((await storedBytesOf(linked.offer.fileRefId)).equals(Buffer.from(PDF_BYTES))).toBe(true);
  });

  test("the copies land in the copying tenant's storage and fileRef rows", async () => {
    const files = await createSystemTemplateWithFiles("copy-tenant-scope");
    const keysBefore = new Set(provider.keys());
    const systemFileRefs = () =>
      selectMany(stack.db, fileRefsTable, { tenantId: SYSTEM_TENANT_ID });
    const systemFileRefsBefore = await systemFileRefs();

    const copied = await copyLocale(files.slug);

    const linked = (await linkedResourcesOf(copied.id, tenantAAdmin)) as {
      logo: string;
      offer: { fileRefId: string };
    };
    for (const fileRefId of [linked.logo, linked.offer.fileRefId]) {
      const stored = await storedFileOf(fileRefId);
      expect(stored.tenantId).toBe(tenantAAdmin.tenantId);
      expect(inTenant(tenantAAdmin)(stored.storageKey)).toBe(true);
    }
    const newKeys = provider.keys().filter((key) => !keysBefore.has(key));
    expect(newKeys).toHaveLength(2);
    expect(newKeys.every(inTenant(tenantAAdmin))).toBe(true);
    expect(await systemFileRefs()).toHaveLength(systemFileRefsBefore.length);
  });
});

describe("a failure before the transaction stores nothing", () => {
  test("copy-locale onto an existing locale without overwrite uploads nothing", async () => {
    const files = await createSystemTemplateWithFiles("copy-target-exists");
    await copyLocale(files.slug);
    const before = await snapshot();

    const err = await copyErr(files.slug);

    expect(JSON.stringify(err.details)).toContain("target_exists");
    await expectUnchanged(before);
  });

  test("an SVG source leaves no binary and no fileRef row", async () => {
    const templateId = await createMailTemplate(tenantAAdmin, "svg-nothing");
    const sourceFileRefId = await uploadSource(
      tenantAAdmin,
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'),
      { name: "logo.svg", type: "image/svg+xml" },
    );
    const before = await snapshot();

    const err = await uploadErr({ sourceFileRefId, templateId, key: "logo" });

    expect(JSON.stringify(err.details)).toContain("template_resource_unsupported_image");
    await expectUnchanged(before);
  });

  test("an unknown template is refused before the image is uploaded", async () => {
    const sourceFileRefId = await uploadPng(tenantAAdmin);
    const before = await snapshot();

    const templateId = crypto.randomUUID();
    const err = await uploadErr({ sourceFileRefId, templateId, key: "logo" });

    expect(err.httpStatus).toBe(403);
    await expectUnchanged(before);
  });

  test("a TenantAdmin with tenantIdOverride is refused and nothing lands in the target tenant", async () => {
    const templateId = await createMailTemplate(tenantBAdmin, "override-nothing");
    const sourceFileRefId = await uploadPng(tenantAAdmin);
    const before = await snapshot();

    const err = await uploadErr({
      sourceFileRefId,
      templateId,
      key: "logo",
      tenantIdOverride: tenantBAdmin.tenantId,
    });

    expect(err.httpStatus).toBeGreaterThanOrEqual(400);
    expect(provider.keys().some(inTenant(tenantBAdmin))).toBe(false);
    await expectUnchanged(before);
  });

  test("import-bundle-system with resources from a non-system tenant uploads nothing", async () => {
    const before = await snapshot();

    const err = await stack.http.writeErr(
      TemplateResolverHandlers.importBundleSystem,
      { bundle: mailBundle("system-no-upload") },
      systemAdmin,
    );

    expect(JSON.stringify(err.details)).toContain("system_resources_need_system_tenant");
    await expectUnchanged(before);
  });

  test.each([
    [
      "with an invalid locale",
      "bundle-bad-locale",
      { locales: { de_DE: { body: "<p>Hallo</p>", meta: { subject: "Hallo" } } } },
    ],
    [
      "whose template fails validation",
      "bundle-bad-meta",
      { locales: { de: { body: "<p>Hallo</p>", meta: {} } } },
    ],
    [
      "with attachments on a document template",
      "bundle-attachment-on-document",
      { kind: "document-pdf", locales: { de: { body: "<p>Hallo</p>" } } },
    ],
  ])("a bundle %s uploads nothing", async (_case, slug, broken) => {
    const before = await snapshot();

    const err = await importErr({ ...mailBundle(slug), ...broken });

    expect(err.httpStatus).toBeGreaterThanOrEqual(400);
    await expectUnchanged(before);
  });
});

describe("a failure in the before-transaction phase after an upload releases it", () => {
  test("a bundle whose second resource is invalid removes the already uploaded first one", async () => {
    const before = await snapshot();
    const bundle = mailBundle("bundle-second-resource-invalid");
    const offer = {
      fileName: "offer.html",
      contentType: "text/html",
      base64: Buffer.from("<html>").toString("base64"),
      purpose: "attachment" as const,
    };

    const err = await importErr({ ...bundle, resources: { logo: bundle.resources.logo, offer } });

    expect(err.httpStatus).toBeGreaterThanOrEqual(400);
    expect(err.httpStatus).toBeLessThan(500);
    // Exactly one storage write proves the logo was uploaded before the offer failed.
    expect(idleInTransactionAtStorageCall.length).toBe(1);
    await expectUnchanged(before);
  });
});

describe("a failure inside the transaction releases the uploaded binaries", () => {
  test.each([
    ["resource-upload", "release-upload", uploadPng, { key: "logo" }],
    [
      "resource-upload attachment",
      "release-attachment",
      uploadPdf,
      { key: "offer", purpose: "attachment", fileName: "offer.pdf" },
    ],
  ])(
    "%s: a failing link write leaves no binary and no fileRef row",
    async (_case, slug, uploadFile, link) => {
      const templateId = await createMailTemplate(tenantAAdmin, slug);
      const sourceFileRefId = await uploadFile(tenantAAdmin);
      const before = await snapshot();

      const err = await whileTemplateSaveFails(() =>
        uploadErr({ sourceFileRefId, templateId, ...link }),
      );

      expect(err.httpStatus).toBe(500);
      await expectUnchanged(before);
      expect(await linkedResourcesOf(templateId, tenantAAdmin)).toEqual({});
    },
  );

  test("import-bundle with two resources: a failing row write releases both binaries", async () => {
    const before = await snapshot();

    const err = await whileTemplateSaveFails(() => importErr(mailBundle("release-bundle")));

    expect(err.httpStatus).toBe(500);
    expect(idleInTransactionAtStorageCall.length).toBe(2);
    await expectUnchanged(before);
    expect(await templateRows("release-bundle")).toHaveLength(0);
  });
});

describe("a failure inside the transaction releases the copied binaries", () => {
  test("copy-locale: a failing row write leaves no binary, no fileRef row and no template", async () => {
    const files = await createSystemTemplateWithFiles("copy-release");
    const before = await snapshot();

    const err = await whileTemplateSaveFails(() => copyErr(files.slug));

    expect(err.httpStatus).toBe(500);
    await expectUnchanged(before);
    expect(await templateRows(files.slug)).toHaveLength(0);
  });
});

describe("copy-locale link and missing-file handling", () => {
  test("a rendered-pdf link is carried over without any upload", async () => {
    const link = { templateSlug: "copy-pdf-link:doc:invoice", fileName: "invoice.pdf" };
    await createSystemTemplate({
      ...mailTemplate(link.templateSlug),
      kind: "document-pdf",
      content: "<p>Rechnung</p>",
      meta: {},
    });
    const templateId = await createSystemTemplate(mailTemplate("copy-pdf-link"));
    await stack.http.writeOk(
      TemplateResolverHandlers.resourceLinkPdf,
      { templateId, key: "invoice", ...link, tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    );
    const before = await snapshot();
    idleInTransactionAtStorageCall.length = 0;

    const copied = await copyLocale("copy-pdf-link");

    expect(idleInTransactionAtStorageCall).toEqual([]);
    await expectUnchanged(before);
    expect(await linkedResourcesOf(copied.id, tenantAAdmin)).toEqual({
      invoice: { kind: "rendered-pdf", ...link },
    });
  });

  test("an entry whose source file is gone is left out of the copy", async () => {
    const files = await createSystemTemplateWithFiles("copy-source-gone");
    const executor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
      entityName: "fileRef",
    });
    const forgotten = await executor.forget(
      { id: files.attachmentFileRefId },
      createSystemUser(SYSTEM_TENANT_ID),
      createTenantDb({
        db: stack.db,
        tenantId: SYSTEM_TENANT_ID,
        mode: "system",
        reason: "test seeds system-tenant templates",
      }),
    );
    expect(forgotten.isSuccess).toBe(true);

    const copied = await copyLocale(files.slug);

    const linked = (await linkedResourcesOf(copied.id, tenantAAdmin)) as Record<string, unknown>;
    expect(Object.keys(linked)).toEqual(["logo"]);
  });

  test("an upload failing on the second file releases the first copy", async () => {
    const files = await createSystemTemplateWithFiles("copy-upload-fails");
    const before = await snapshot();

    storageWritesSeen = 0;
    failStorageWriteNumber = 2;
    const err = await copyErr(files.slug);

    expect(err.httpStatus).toBeGreaterThanOrEqual(400);
    expect(storageWritesSeen).toBe(2);
    await expectUnchanged(before);
    expect(await templateRows(files.slug)).toHaveLength(0);
  });
});

describe("copy-locale when the source changes between the phases", () => {
  test("a tenant row created after the upload fails the copy and releases the binaries", async () => {
    const files = await createSystemTemplateWithFiles("copy-source-changes");
    const before = await snapshot();

    afterNextStorageWrite = async () => {
      const own = {
        ...mailTemplate(files.slug),
        content: "<p>Eigene Fassung</p>",
        meta: { subject: "Hallo" },
        status: "draft",
      };
      await createTemplate(TemplateResolverHandlers.upsertTenant, own, tenantAAdmin);
    };
    const err = await copyErr(files.slug);

    expect(err.code).toBe("version_conflict");
    await expectUnchanged(before);
    const rows = await templateRows(files.slug);
    expect(rows.map((row) => row.locale)).toEqual(["de"]);
  });
});

describe("callers", () => {
  test("a perCommand handler orchestrates resource-upload through ctx.dispatch.write", async () => {
    const templateId = await createMailTemplate(tenantAAdmin, "orchestrated-upload");
    const sourceFileRefId = await uploadPng(tenantAAdmin);

    const payload = { sourceFileRefId, templateId, key: "logo" };
    const result = await upload(payload, tenantAAdmin, ORCHESTRATE_UPLOAD);

    expect(await linkedResourcesOf(templateId, tenantAAdmin)).toEqual({ logo: result.fileRefId });
    expect(provider.keys()).toContain((await storedFileOf(result.fileRefId)).storageKey);
  });

  test("a perCommand handler orchestrates import-bundle through ctx.dispatch.write", async () => {
    await importBundle(mailBundle("orchestrated-bundle"), ORCHESTRATE_BUNDLE);

    const exported = await stack.http.queryOk<{ resources: Record<string, { fileName: string }> }>(
      TemplateResolverQueries.exportBundle,
      { slug: "orchestrated-bundle", kind: "mail" },
      tenantAAdmin,
    );
    expect(Object.keys(exported.resources).sort()).toEqual(["logo", "offer"]);
    expect(exported.resources["offer"]?.fileName).toBe("offer.pdf");
  });

  test("writeAs resource-upload stores the file in the switched-to tenant", async () => {
    const templateId = await createMailTemplate(tenantBAdmin, "switched-upload");
    const sourceFileRefId = await uploadPng(tenantBAdmin);

    const payload = { sourceFileRefId, templateId, key: "logo" };
    const result = await upload(payload, tenantAAdmin, SWITCH_UPLOAD);

    expect(await linkedResourcesOf(templateId, tenantBAdmin)).toEqual({ logo: result.fileRefId });
    const stored = await storedFileOf(result.fileRefId);
    expect(stored.tenantId).toBe(tenantBAdmin.tenantId);
    expect(inTenant(tenantBAdmin)(stored.storageKey)).toBe(true);
    expect(provider.keys()).toContain(stored.storageKey);
  });

  test("writeAs import-bundle stores the resource files in the switched-to tenant", async () => {
    await importBundle(mailBundle("switched-bundle"), SWITCH_BUNDLE);

    const [template] = await selectMany<{ id: string }>(stack.db, templateResourcesTable, {
      tenantId: tenantBAdmin.tenantId,
      slug: "switched-bundle",
    });
    const linked = (await linkedResourcesOf(template?.id ?? "", tenantBAdmin)) as Record<
      string,
      { fileRefId?: string } | string
    >;
    expect(Object.keys(linked).sort()).toEqual(["logo", "offer"]);
    const fileRefs = await selectMany<StoredFile>(stack.db, fileRefsTable, {
      tenantId: tenantBAdmin.tenantId,
    });
    expect(fileRefs.length).toBeGreaterThanOrEqual(2);
    expect(fileRefs.map((ref) => ref.storageKey).every(inTenant(tenantBAdmin))).toBe(true);
    expect(await templateRows("switched-bundle")).toHaveLength(0);
  });

  test.each([
    [
      "resource-upload",
      async () => {
        const templateId = await createMailTemplate(tenantAAdmin, "nested-upload");
        const sourceFileRefId = await uploadPng(tenantAAdmin);
        const payload = { sourceFileRefId, templateId, key: "logo" };
        return () => stack.http.writeErr(NESTED_UPLOAD, payload, tenantAAdmin);
      },
    ],
    ["import-bundle", async () => () => importErr(mailBundle("nested-bundle"), NESTED_BUNDLE)],
  ])(
    "a normal handler cannot call %s through a nested ctx.dispatch.write",
    async (_handler, arrange) => {
      const call = await arrange();
      const before = await snapshot();

      const err = await call();

      expect(err.httpStatus).toBe(500);
      expect(err.message).toContain("has a pre-transaction phase");
      await expectUnchanged(before);
    },
  );
});
