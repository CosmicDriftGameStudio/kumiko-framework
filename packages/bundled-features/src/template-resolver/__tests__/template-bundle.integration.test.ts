import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { seedSystemTemplateBundle } from "../seeding.ts";
import { templateResourcesTable } from "../table.ts";
import type { TemplateBundle } from "../template-bundle.ts";
import { mail, PNG_BASE64, templateSuite } from "./template-stage.ts";

const { stack, as, system, inSystemTenant, storedRow, freshSlug } = templateSuite({
  files: { storageProvider: createInMemoryFileProvider() },
});

const LOGO = { fileName: "logo.png", contentType: "image/png", base64: PNG_BASE64 };
const needsSystemTenant = (field: string) =>
  `400 validation_error ${field}:system_resources_need_system_tenant`;

const documentBundle = (overrides: object = {}) => ({
  slug: freshSlug(),
  kind: "document-pdf",
  contentFormat: "html",
  locales: {
    de: { body: '<p>Hallo</p><img data-resource="logo" alt="Logo">' },
    en: { body: '<p>Hello</p><img data-resource="logo" alt="Logo">' },
  },
  resources: { logo: LOGO },
  ...overrides,
});
type ExportedBundle = Pick<TemplateBundle, "locales" | "resources">;

describe("import and export", () => {
  test("round-trip locales and resources, also across tenants", async () => {
    const [admin, other] = [as(), as()];
    const bundle = documentBundle();
    const target = { slug: bundle.slug, kind: bundle.kind };
    await admin.call("importBundle", { bundle });
    const first = await admin.call<ExportedBundle>("exportBundle", target);
    // Imported images are re-encoded, so only name and type survive byte for byte.
    const { base64: _, ...logo } = LOGO;
    expect(first).toMatchObject({ locales: bundle.locales, resources: { logo } });
    const bytes = Buffer.from(first.resources["logo"]?.base64 ?? "", "base64");
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");

    await other.call("importBundle", { bundle: first });
    expect(await other.call<ExportedBundle>("exportBundle", target)).toEqual(first);
  });

  test("an existing locale blocks a second import unless overwrite is set", async () => {
    const admin = as();
    const bundle = documentBundle();
    await admin.call("importBundle", { bundle });
    expect(await admin.refusal("importBundle", { bundle })).toBe(
      "400 validation_error locale:target_exists locale:target_exists",
    );
    await admin.call("importBundle", { bundle, overwrite: true });
  });

  test("more than 50 locales are refused", async () => {
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    const codes = letters.flatMap((letter) => [`${letter}a`, `${letter}b`]);
    expect(codes).toHaveLength(52);
    const locales = Object.fromEntries(codes.map((code) => [code, { body: "<p>x</p>" }]));
    const bundle = documentBundle({ locales, resources: {} });
    expect(await as().refusal("importBundle", { bundle })).toBe(
      "400 validation_error bundle.locales:custom",
    );
    const { slug } = bundle;
    expect(await selectMany(stack.db, templateResourcesTable, { slug })).toEqual([]);
  });

  test("locales with different variables do not export", async () => {
    const admin = as();
    const slug = freshSlug();
    await admin.save(mail(slug));
    await admin.save(mail(slug, { locale: "en", variableSchema: { name: { type: "string" } } }));
    expect(await admin.refusal("exportBundle", { slug, kind: "mail" })).toBe(
      "400 validation_error slug:bundle_locales_differ",
    );
  });

  test("system images are imported and exported in the system tenant only", async () => {
    const bundle = documentBundle();
    expect(await system.refusal("importBundleSystem", { bundle })).toBe(
      needsSystemTenant("bundle.resources"),
    );
    await inSystemTenant.call("importBundleSystem", { bundle });
    const target = { slug: bundle.slug, kind: bundle.kind, scope: "system" };
    expect(await as().refusal("exportBundle", target)).toBe(needsSystemTenant("scope"));
    await inSystemTenant.call("exportBundle", target);
  });

  test("a publish issue in a later locale writes no row and stores no file", async () => {
    const bundle = documentBundle({
      variableSchema: { name: { type: "text", required: true } },
      locales: {
        de: { body: '<p>Hallo <span data-variable="name"></span></p>' },
        en: { body: "<p>Hello</p>" },
      },
    });
    const filesBefore = await selectMany(stack.db, fileRefsTable);
    expect(await inSystemTenant.refusal("importBundleSystem", { bundle })).toBe(
      "400 validation_error locales.en.content:missing_required_placeholder",
    );
    const { slug } = bundle;
    expect(await selectMany(stack.db, templateResourcesTable, { slug })).toEqual([]);
    expect(await selectMany(stack.db, fileRefsTable)).toHaveLength(filesBefore.length);
  });

  test("need TenantAdmin, for the system SystemAdmin", async () => {
    const bundle = documentBundle();
    const member = as(userOfNewTenant(["User"]));
    expect(await member.refusal("importBundle", { bundle })).toBe("403 access_denied");
    expect(await as().refusal("importBundleSystem", { bundle })).toBe("403 access_denied");
  });
});

describe("seedSystemTemplateBundle", () => {
  const body =
    '<div data-header><img data-resource="logo"></div><div data-content></div>' +
    "<div data-signature><p>Gruss</p></div><div data-footer><p>Impressum</p></div>";
  const layoutBundle = (overrides: Partial<TemplateBundle> = {}): TemplateBundle => ({
    slug: freshSlug(),
    kind: "mail-layout",
    contentFormat: "html",
    locales: { de: { body }, en: { body } },
    resources: { logo: { fileName: "logo.png", contentType: "image/png", base64: PNG_BASE64 } },
    pdfAttachments: {},
    ...overrides,
  });
  const seed = (bundle: TemplateBundle) =>
    seedSystemTemplateBundle(stack.db, bundle, { dispatcher: stack.dispatcher });
  const systemFiles = () => selectMany(stack.db, fileRefsTable, { tenantId: SYSTEM_TENANT_ID });
  const systemRow = (slug: string, locale: string) =>
    storedRow({ tenantId: SYSTEM_TENANT_ID, slug, kind: "mail-layout", locale });

  test("images need the dispatcher, the error names it", async () => {
    await expect(seedSystemTemplateBundle(stack.db, layoutBundle())).rejects.toThrow(
      "pass opts.dispatcher",
    );
  });

  test("stores the layout with its logo, a second run writes nothing", async () => {
    const bundle = layoutBundle();
    const { slug } = bundle;
    const first = await seed(bundle);
    expect(Object.keys(first.ids).sort()).toEqual(["de", "en"]);
    const rows = [await systemRow(slug, "de"), await systemRow(slug, "en")];
    expect(rows[0]?.scope).toBe("system");
    const files = await systemFiles();
    const { logo } = JSON.parse(rows[0]?.linkedResources ?? "{}");
    expect(files.map((file) => file["id"])).toContain(logo);

    expect((await seed(bundle)).ids).toEqual(first.ids);
    expect([await systemRow(slug, "de"), await systemRow(slug, "en")]).toEqual(rows);
    expect(await systemFiles()).toHaveLength(files.length);
  });

  test("a locale added later is stored, the existing row stays untouched", async () => {
    const bundle = layoutBundle({ locales: { de: { body } } });
    const first = await seed(bundle);
    const before = await systemRow(bundle.slug, "de");
    const second = await seed({ ...bundle, locales: { de: { body }, en: { body } } });
    expect(second.ids).toEqual({ de: first.ids["de"] ?? "", en: expect.any(String) });
    expect(await systemRow(bundle.slug, "de")).toEqual(before);
  });

  test("a title lands on the row of its locale and follows the next seed", async () => {
    const titled = (title: string) => ({ de: { body, title }, en: { body } });
    const bundle = layoutBundle({ resources: {}, locales: titled("Standardlayout") });
    await seedSystemTemplateBundle(stack.db, bundle);
    expect((await systemRow(bundle.slug, "de")).title).toBe("Standardlayout");
    expect((await systemRow(bundle.slug, "en")).title).toBeNull();
    const renamed = { ...bundle, locales: titled("Neues Layout") };
    await seedSystemTemplateBundle(stack.db, renamed, { ifExists: "update" });
    expect((await systemRow(bundle.slug, "de")).title).toBe("Neues Layout");
  });
});
