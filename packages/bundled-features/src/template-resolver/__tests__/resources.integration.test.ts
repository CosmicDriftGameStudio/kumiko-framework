import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createEntity,
  createFileField,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import sharp from "sharp";
import { LOCKED, mail, templateSuite } from "./template-stage.ts";

const noteEntity = createEntity({
  name: "note",
  table: "resource_test_notes",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    attachment: createFileField(),
  },
});
const notes = defineFeature("resource-test-notes", (r) => {
  r.entity(noteEntity);
  r.writeHandler(
    defineEntityCreateHandler("note", noteEntity, { access: { roles: ["TenantAdmin"] } }),
  );
});

const { as, system, storedFile, freshSlug } = templateSuite({
  files: { storageProvider: createInMemoryFileProvider() },
  features: [notes],
});

type Caller = ReturnType<typeof as>;
type StoredImage = { fileRefId: string; width: number };

const SOME_ID = "00000000-0000-4000-8000-000000000001";
const UNSUPPORTED = "422 unprocessable template_resource_unsupported_image";
const NO_FILE = "404 not_found file_ref_not_found";
const textFile = (text: string) => new TextEncoder().encode(text);

const png = (width: number, height = width) => {
  const background = { r: 200, g: 30, b: 30 };
  return sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
};
/** Incompressible noise: at 1000 px it stays above the default cap of 2 MiB. */
const noisyPng = (side: number) =>
  sharp(randomBytes(side * side * 3), { raw: { width: side, height: side, channels: 3 } })
    .png()
    .toBuffer();

/** The caller's upload, addressed to the template under `logo`. */
const linkTo = async (templateId: string, uploader: Caller, more: object = {}) => ({
  sourceFileRefId: await uploader.uploadImage(),
  templateId,
  key: "logo",
  ...more,
});

describe("resource-upload", () => {
  test("links a normalized copy of the caller's upload into the template", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const sourceFileRefId = await admin.upload(await png(40, 20));
    const link = { sourceFileRefId, templateId: id, key: "logo" };
    const result = await admin.call<StoredImage>("resourceUpload", link);
    expect(result).toMatchObject({ key: "logo", contentType: "image/png", width: 40, height: 20 });
    expect(result.fileRefId).not.toBe(sourceFileRefId);
    expect(await admin.linked(id)).toEqual({ logo: result.fileRefId });

    const { tenantId, bytes } = await storedFile(result.fileRefId);
    expect(tenantId).toBe(admin.user.tenantId);
    expect(await sharp(bytes).metadata()).toMatchObject({ format: "png", width: 40, height: 20 });
  });

  test("a 2000 px wide image is stored at 1200 px", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const sourceFileRefId = await admin.upload(await png(2000, 100));
    const link = { sourceFileRefId, templateId: id, key: "banner" };
    const result = await admin.call<StoredImage>("resourceUpload", link);
    expect(result.width).toBe(1200);
    const { bytes } = await storedFile(result.fileRefId);
    expect((await sharp(bytes).metadata()).width).toBe(1200);
  });

  test("a file a SystemAdmin links into a system template is in the system tenant", async () => {
    const { id } = await system.saveSystem(mail(freshSlug()));
    const link = await linkTo(id, system, { tenantIdOverride: SYSTEM_TENANT_ID });
    const { fileRefId } = await system.call<StoredImage>("resourceUpload", link);
    expect(await system.linked(id)).toEqual({ logo: fileRefId });
    expect((await storedFile(fileRefId)).tenantId).toBe(SYSTEM_TENANT_ID);
  });

  test("needs a template and a key", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const { sourceFileRefId } = await linkTo(id, admin);
    expect(await admin.refusal("resourceUpload", { sourceFileRefId })).toBe(
      "400 validation_error templateId:invalid_type key:invalid_type",
    );
    expect(await admin.refusal("resourceUpload", { sourceFileRefId, templateId: id })).toBe(
      "400 validation_error key:invalid_type",
    );
  });

  test("an upload above the cap is too large", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const big = await noisyPng(1000);
    expect(big.length).toBeGreaterThan(2 * 1024 * 1024);
    const link = { sourceFileRefId: await admin.upload(big), templateId: id, key: "logo" };
    expect(await admin.refusal("resourceUpload", link)).toBe(
      "422 unprocessable template_resource_too_large",
    );
    expect(await admin.linked(id)).toEqual({});
  });

  test.each([
    [
      "an SVG",
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
      { name: "logo.svg", type: "image/svg+xml" },
    ],
    ["a PDF", "%PDF-1.4 minimal", { name: "doc.pdf", type: "application/pdf" }],
  ])("%s is no supported image", async (_, text, file) => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const sourceFileRefId = await admin.upload(textFile(text), file);
    const link = { sourceFileRefId, templateId: id, key: "logo" };
    expect(await admin.refusal("resourceUpload", link)).toBe(UNSUPPORTED);
  });

  test("only an own upload that belongs to no entity is found", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    const colleague = as(colleagueOf(admin.user, ["TenantAdmin"]));
    const field = { entityType: "note", fieldName: "attachment" };
    const bound = await admin.upload(await png(16), undefined, field);
    for (const sourceFileRefId of [
      await colleague.uploadImage(),
      await as().uploadImage(),
      bound,
    ]) {
      const link = { sourceFileRefId, templateId: id, key: "logo" };
      expect(await admin.refusal("resourceUpload", link)).toBe(NO_FILE);
    }
  });

  test("a TenantAdmin changes no template of the system or of another tenant", async () => {
    const admin = as();
    const other = as();
    const delivered = await system.saveSystem(mail(freshSlug()));
    const foreign = await other.save(mail(freshSlug()));
    const override = { tenantIdOverride: other.user.tenantId };
    expect([
      await admin.refusal("resourceUpload", await linkTo(delivered.id, admin)),
      await admin.refusal("resourceUpload", await linkTo(foreign.id, admin)),
      await admin.refusal("resourceUpload", await linkTo(foreign.id, admin, override)),
      await admin.refusal("resourceRemove", { templateId: delivered.id, key: "logo" }),
    ]).toEqual([LOCKED, LOCKED, "403 access_denied tenant_override_requires_system_admin", LOCKED]);
    expect(await system.linked(delivered.id)).toEqual({});
    expect(await other.linked(foreign.id)).toEqual({});
  });
});

test.each([
  ["resourceUpload", { sourceFileRefId: SOME_ID }],
  ["resourceRemove", { templateId: SOME_ID, key: "logo" }],
])("%s refuses the role User", async (operation, payload) => {
  const member = as(userOfNewTenant(["User"]));
  expect(await member.refusal(operation, payload)).toBe("403 access_denied");
});

test("resource-remove drops the key and keeps the others", async () => {
  const admin = as();
  const { id } = await admin.save(mail(freshSlug()));
  const logo = await admin.call<StoredImage>("resourceUpload", await linkTo(id, admin));
  const sealLink = await linkTo(id, admin, { key: "seal" });
  const seal = await admin.call<StoredImage>("resourceUpload", sealLink);
  expect(logo.fileRefId).not.toBe(seal.fileRefId);
  const target = { templateId: id, key: "logo" };
  expect(await admin.call<object>("resourceRemove", target)).toMatchObject({ removed: true });
  expect(await admin.linked(id)).toEqual({ seal: seal.fileRefId });
});

test("upsertTenant takes no images from its payload and keeps the linked ones", async () => {
  const admin = as();
  const delivered = await system.saveSystem(mail(freshSlug()));
  const link = await linkTo(delivered.id, system, { tenantIdOverride: SYSTEM_TENANT_ID });
  const foreign = await system.call<StoredImage>("resourceUpload", link);
  const slug = freshSlug();
  const { id } = await admin.save(mail(slug, { linkedResources: { logo: foreign.fileRefId } }));
  expect(await admin.linked(id)).toEqual({});

  const own = await admin.call<StoredImage>("resourceUpload", await linkTo(id, admin));
  const changed = { content: "<p>Changed</p>", linkedResources: { logo: SOME_ID } };
  await admin.save(mail(slug, changed));
  expect(await admin.linked(id)).toEqual({ logo: own.fileRefId });
});
