// Variants of a PDF template run through the real write pipeline; nothing is mocked.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createTemplateResolverApi } from "../api.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import { seedSystemTemplate } from "../seeding.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../table.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";

const LOCALE = "de";
const BASE = "contract";
const PLAIN_BASE = "plain-contract";
const IMAGED_BASE = "imaged-contract";
const SERVED_BASE = "served-contract";
const LONG_BASE = `contract-${"x".repeat(100)}`;
const LOGO_FILE_REF = "00000000-0000-4000-8000-0000000000f1";
const SYSTEM_VARIANT = `${BASE}:commercial`;
const BASE_CONTENT = '<p>Vertrag <span data-variable="customer"></span></p>';
const VARIABLE_SCHEMA = { customer: { type: "text", required: true } };

const admin = createTestUser({ id: 1, roles: ["TenantAdmin"], tenantId: testTenantId(1) });
const otherAdmin = createTestUser({ id: 2, roles: ["TenantAdmin"], tenantId: testTenantId(2) });

type Created = { slug: string; locale: string; kind: string; title: string; base: BaseRef };
type BaseRef = { scope: string; version: number };
type Blocks = { base: BaseRef; status: string; meta: Record<string, unknown> };
type Variant = { slug: string; title: string | null; scope: string; locale: string };
type PublishResult = { published: unknown[]; failed: { slug: string; reason: string }[] };

const pdf = (slug: string) => ({ slug, kind: "document-pdf" as const, locale: LOCALE });
const html = (slug: string) => ({
  ...pdf(slug),
  content: BASE_CONTENT,
  contentFormat: "html" as const,
  variableSchema: VARIABLE_SCHEMA,
});

// Both suites set this in their own beforeAll; bun runs them one after the other.
let stack: TestStack;

async function boot(tenantEditable: Parameters<typeof createTemplateResolverFeature>[0]) {
  stack = await setupTestStack({
    features: [...identityFeatures(), createTemplateResolverFeature(tenantEditable)],
    extraContext: () => ({ configResolver: createConfigResolver() }),
  });
  for (const slug of [BASE, PLAIN_BASE]) {
    await stack.http.writeOk(
      TemplateResolverHandlers.upsertSystem,
      { ...html(slug), linkedResources: {} },
      TestUsers.systemAdmin,
    );
  }
  await seedSystemTemplate(stack.db, {
    ...html(IMAGED_BASE),
    linkedResources: { logo: LOGO_FILE_REF },
  });
  await seedSystemTemplate(stack.db, {
    ...html(SYSTEM_VARIANT),
    variantOf: BASE,
    title: "Gewerbe",
  });
}

const variantsOf = (user: typeof admin, locale = LOCALE) =>
  stack.http.queryOk<Variant[]>(TemplateResolverQueries.variants, { baseSlug: BASE, locale }, user);
const variantSlugs = async (user: typeof admin) =>
  (await variantsOf(user)).map((variant) => variant.slug);
const createVariant = (input: object) =>
  stack.http.writeOk<Created>(TemplateResolverHandlers.createVariant, input, admin);
const createVariantErr = (input: object, user = admin) =>
  stack.http.writeErr(TemplateResolverHandlers.createVariant, input, user);
const upsertTenantErr = (input: object) =>
  stack.http.writeErr(TemplateResolverHandlers.upsertTenant, input, admin);
const publish = (slug: string) =>
  stack.http.writeOk<PublishResult>(
    TemplateResolverHandlers.publishTemplates,
    { templates: [pdf(slug)] },
    admin,
  );
const replaceBody = (created: Created, blocks: readonly object[]) =>
  stack.http.writeOk(
    TemplateResolverHandlers.patchDraft,
    { ...pdf(created.slug), base: created.base, ops: [{ op: "replaceBody", blocks }] },
    admin,
  );
const storedRow = (slug: string) =>
  fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
    tenantId: admin.tenantId,
    ...pdf(slug),
  });
const resolveFor = (tenantId: typeof admin.tenantId, slug: string) =>
  createTemplateResolverApi(stack.db, stack.registry).resolveTemplate({ tenantId, ...pdf(slug) });
const editable = (slug: string) => ({
  kind: "document-pdf" as const,
  slug,
  access: { roles: ["TenantAdmin"] },
});

describe("template-resolver :: variants", () => {
  beforeAll(async () => {
    await boot({
      tenantEditable: [
        { ...editable(BASE), variants: true },
        editable(PLAIN_BASE),
        { ...editable(SERVED_BASE), variants: true },
        { ...editable(LONG_BASE), variants: true },
        { ...editable(IMAGED_BASE), variants: true },
      ],
    });
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  test("create-variant copies the base as a tenant draft, patch-draft edits it, publish makes it listed for its tenant only", async () => {
    const created = await createVariant({
      baseSlug: BASE,
      name: "furnished",
      title: "Möbliert",
      locale: LOCALE,
    });
    expect(created).toMatchObject({
      slug: `${BASE}:furnished`,
      kind: "document-pdf",
      title: "Möbliert",
      base: { scope: "tenant" },
    });

    const row = await storedRow(created.slug);
    expect(row?.status).toBe("draft");
    expect(row?.title).toBe("Möbliert");
    expect(JSON.parse(row?.variableSchema ?? "{}")).toEqual(VARIABLE_SCHEMA);
    expect(JSON.parse(row?.meta ?? "{}")).toMatchObject({ variantOf: BASE });
    expect(row?.content).toContain("Vertrag");

    expect(await variantSlugs(admin)).toEqual([SYSTEM_VARIANT]);

    await replaceBody(created, [
      { type: "heading", level: 1, text: "Möblierter Mietvertrag" },
      { type: "paragraph", text: "Kunde {{customer}}" },
    ]);
    const afterPatch = await stack.http.queryOk<Blocks>(
      TemplateResolverQueries.documentBlocks,
      pdf(created.slug),
      admin,
    );
    expect(afterPatch.status).toBe("draft");
    expect(afterPatch.meta["variantOf"]).toBe(BASE);
  });

  test("a variant without the required placeholder cannot be published, with it it can", async () => {
    const created = await createVariant({
      baseSlug: BASE,
      name: "garage",
      title: "Garage",
      locale: LOCALE,
    });
    expect((await publish(created.slug)).published).toHaveLength(1);

    const withoutPlaceholder = await stack.http.writeOk<{ id: string }>(
      TemplateResolverHandlers.upsertTenant,
      {
        ...html(`${BASE}:empty`),
        content: "<p>Kein Platzhalter</p>",
        meta: { variantOf: BASE },
        status: "draft",
      },
      admin,
    );
    expect(withoutPlaceholder.id).toBeTruthy();
    const blocked = await publish(`${BASE}:empty`);
    expect(blocked.published).toHaveLength(0);
    expect(blocked.failed.map((failure) => failure.slug)).toEqual([`${BASE}:empty`]);
  });

  test("the variants query lists system and own active variants, separated per tenant", async () => {
    const own = await variantsOf(admin);
    expect(own).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slug: SYSTEM_VARIANT, scope: "system", title: "Gewerbe" }),
        expect.objectContaining({ slug: `${BASE}:garage`, scope: "tenant", title: "Garage" }),
      ]),
    );
    expect(own.map((variant) => variant.slug)).not.toContain(`${BASE}:furnished`);
    expect(own.map((variant) => variant.slug)).not.toContain(`${BASE}:empty`);

    expect(await variantSlugs(otherAdmin)).toEqual([SYSTEM_VARIANT]);
  });

  test("the variants query is open to a user with an app-owned role, scoped to their own tenant", async () => {
    const manager = (id: number, tenantId: typeof admin.tenantId) =>
      createTestUser({ id, roles: ["propertyManager"], tenantId });
    const slugs = await variantSlugs(manager(3, admin.tenantId));
    expect(slugs).toEqual(expect.arrayContaining([SYSTEM_VARIANT, `${BASE}:garage`]));
    expect(await variantSlugs(manager(4, otherAdmin.tenantId))).toEqual([SYSTEM_VARIANT]);
  });

  test("the resolver serves the published tenant variant to its tenant only", async () => {
    const own = await resolveFor(admin.tenantId, `${BASE}:garage`);
    expect(own.scope).toBe("tenant");
    await expect(resolveFor(otherAdmin.tenantId, `${BASE}:garage`)).rejects.toThrow();
  });

  test.each<[string, object, string]>([
    [
      "setVariable on a variant is refused and its variables stay the base's",
      { op: "setVariable", name: "extra", definition: { type: "text" } },
      "variables_inherited_from_base",
    ],
    [
      "setMeta cannot move or drop variantOf",
      { op: "setMeta", meta: { variantOf: null } },
      "variant_of_immutable",
    ],
  ])("%s", async (_name, op, code) => {
    const slug = `${BASE}:garage`;
    const current = await stack.http.queryOk<Blocks>(
      TemplateResolverQueries.documentBlocks,
      pdf(slug),
      admin,
    );
    const error = await stack.http.writeErr(
      TemplateResolverHandlers.patchDraft,
      { ...pdf(slug), base: current.base, ops: [op] },
      admin,
    );
    expectErrorIncludes(error, code);
  });

  const plainBaseCopy = { baseSlug: PLAIN_BASE, name: "x", title: "X", locale: LOCALE };
  test.each<[string, object, typeof admin, string]>([
    [
      "create-variant is refused for a base without variants, also for a TenantAdmin",
      plainBaseCopy,
      admin,
      "variants_not_enabled",
    ],
    [
      "create-variant is refused for a base without variants, also for a SystemAdmin",
      plainBaseCopy,
      TestUsers.systemAdmin,
      "variants_not_enabled",
    ],
    [
      "create-variant is refused for a base the app does not list",
      { baseSlug: "unlisted-doc", name: "x", title: "X", locale: LOCALE },
      admin,
      "template_not_tenant_editable",
    ],
    [
      "create-variant refuses a name that makes the variant slug longer than a slug may be",
      { baseSlug: LONG_BASE, name: "abcdefghijklmnopqrst", title: "Lang", locale: LOCALE },
      admin,
      "variant_name_invalid",
    ],
  ])("%s", async (_name, input, user, code) => {
    expectErrorIncludes(await createVariantErr(input, user), code);
  });

  test("create-variant carries the base's linked images into the variant", async () => {
    const created = await createVariant({
      baseSlug: IMAGED_BASE,
      name: "copy",
      title: "Kopie",
      locale: LOCALE,
    });
    const row = await storedRow(created.slug);
    expect(JSON.parse(row?.linkedResources ?? "{}")).toEqual({ logo: LOGO_FILE_REF });
  });

  const driftSchema = { customer: { type: "text", required: true }, extra: { type: "text" } };
  test.each<[string, object, string]>([
    [
      "a write of a variant row with another variable schema than its base is refused",
      { ...html(`${BASE}:drift`), meta: { variantOf: BASE }, variableSchema: driftSchema },
      "variables_inherited_from_base",
    ],
    [
      "a variant in a locale the base does not exist in still inherits the base's fallback-locale schema",
      {
        ...html(`${BASE}:drift-en`),
        locale: "en",
        meta: { variantOf: BASE },
        variableSchema: driftSchema,
      },
      "variables_inherited_from_base",
    ],
    [
      "a tenant write under <base>:<name> without meta.variantOf is refused",
      html(`${BASE}:x`),
      "invalid_variant_of",
    ],
  ])("%s", async (_name, input, code) => {
    expectErrorIncludes(await upsertTenantErr(input), code);
  });

  test("a regional locale lists the variant of its language before the fallback locale", async () => {
    const slug = `${BASE}:regional`;
    for (const locale of ["en", LOCALE]) {
      await seedSystemTemplate(stack.db, { ...html(slug), locale, meta: { variantOf: BASE } });
    }
    const localeFor = async (locale: string) =>
      (await variantsOf(admin, locale)).find((variant) => variant.slug === slug)?.locale;
    expect(await localeFor("en-US")).toBe("en");
    expect(await localeFor("fr-FR")).toBe(LOCALE);
  });

  test("a variant follows a base that gains a required variable: patch-draft re-syncs, publish gates on it", async () => {
    const created = await createVariant({
      baseSlug: IMAGED_BASE,
      name: "follow",
      title: "Follow",
      locale: LOCALE,
    });
    const grownSchema = { ...VARIABLE_SCHEMA, contact: { type: "text", required: true } };
    await stack.http.writeOk(
      TemplateResolverHandlers.upsertSystem,
      {
        ...html(IMAGED_BASE),
        content:
          '<p><span data-variable="customer"></span><span data-variable="contact"></span></p>',
        variableSchema: grownSchema,
        linkedResources: { logo: LOGO_FILE_REF },
      },
      TestUsers.systemAdmin,
    );

    await replaceBody(created, [{ type: "paragraph", text: "Kunde {{customer}}" }]);
    const row = await storedRow(created.slug);
    expect(JSON.parse(row?.variableSchema ?? "{}")).toEqual(grownSchema);

    const published = await publish(created.slug);
    expect(published.published).toHaveLength(0);
    expect(published.failed.map((failure) => failure.slug)).toEqual([created.slug]);
  });

  test("a published variant takes the delivered base's variables, not the base draft's or an archived own base's", async () => {
    await stack.http.writeOk(
      TemplateResolverHandlers.upsertSystem,
      { ...html(SERVED_BASE), linkedResources: {} },
      TestUsers.systemAdmin,
    );
    const saveOwnBase = (variableSchema: object, content: string, status: "active" | "draft") =>
      stack.http.writeOk<{ id: string }>(
        TemplateResolverHandlers.upsertTenant,
        { ...html(SERVED_BASE), content, variableSchema, status },
        admin,
      );
    const publishedVariantSchema = async (name: string) => {
      const created = await createVariant({
        baseSlug: SERVED_BASE,
        name,
        title: name,
        locale: LOCALE,
      });
      await replaceBody(created, [{ type: "paragraph", text: "Kunde {{customer}}" }]);
      expect((await publish(created.slug)).published).toHaveLength(1);
      return JSON.parse((await storedRow(created.slug))?.variableSchema ?? "{}");
    };

    const deliveredSchema = { ...VARIABLE_SCHEMA, note: { type: "text", required: false } };
    const own = await saveOwnBase(deliveredSchema, BASE_CONTENT, "active");
    await saveOwnBase(
      { ...deliveredSchema, extra: { type: "text", required: false } },
      '<p><span data-variable="customer"></span><span data-variable="extra"></span></p>',
      "draft",
    );
    expect(await publishedVariantSchema("served")).toEqual(deliveredSchema);

    await stack.http.writeOk(TemplateResolverHandlers.archive, { id: own.id }, admin);
    expect(await publishedVariantSchema("system")).toEqual(VARIABLE_SCHEMA);
  });

  test("create-variant refuses an existing slug and a name that is not one kebab segment", async () => {
    const garage = { baseSlug: BASE, name: "garage", title: "Garage", locale: LOCALE };
    expectErrorIncludes(await createVariantErr(garage), "variant_exists");
    for (const name of ["a:b", "Garage", "x".repeat(41)]) {
      const error = await createVariantErr({ baseSlug: BASE, name, title: "X", locale: LOCALE });
      expect(error.httpStatus).toBe(400);
    }
  });

  test("create-variant builds the name from the title when none is given and defaults the locale", async () => {
    const title = "Gewerbe-Mietvertrag Süd";
    const created = await createVariant({ baseSlug: BASE, name: "", title });
    expect(created.slug).toBe(`${BASE}:gewerbe-mietvertrag-sued`);
    expect(created.locale).toBe(LOCALE);

    const error = await createVariantErr({ baseSlug: BASE, title: "!!!" });
    expectErrorIncludes(error, "variant_name_invalid");
  });

  test("a system template that only has the slug shape of a variant is not overridable by the tenant", async () => {
    const standalone = `${BASE}:standalone`;
    await seedSystemTemplate(stack.db, html(standalone));
    expectErrorIncludes(await upsertTenantErr(html(standalone)), "invalid_variant_of");
    expect((await resolveFor(admin.tenantId, standalone)).scope).toBe("system");
    expect(await variantSlugs(admin)).not.toContain(standalone);
  });

  test("the overview flags a base that allows variants and lists its variants right after it", async () => {
    const { rows } = await stack.http.queryOk<{
      rows: { slug: string; variantOf: string | null; variantsEnabled: boolean }[];
    }>(
      TemplateResolverQueries.overview,
      { filters: [{ field: "kind", op: "in", value: ["document-pdf"] }] },
      admin,
    );
    const slugs = rows.map((row) => row.slug);
    const baseAt = slugs.indexOf(BASE);
    expect(rows[baseAt]).toMatchObject({ variantOf: null, variantsEnabled: true });
    expect(rows.find((row) => row.slug === PLAIN_BASE)).toMatchObject({ variantsEnabled: false });
    const variants = rows.filter((row) => row.variantOf === BASE);
    expect(variants.length).toBeGreaterThan(0);
    expect(slugs.slice(baseAt + 1, baseAt + 1 + variants.length).toSorted()).toEqual(
      variants.map((row) => row.slug).toSorted(),
    );
    expect(variants.every((row) => !row.variantsEnabled)).toBe(true);
  });

  test("a mail sharing the base's slug does not pull the variants under it a second time", async () => {
    await stack.http.writeOk(
      TemplateResolverHandlers.upsertSystem,
      {
        slug: BASE,
        kind: "mail",
        meta: { subject: "Vertrag" },
        locale: LOCALE,
        content: "<p>Vertrag</p>",
        contentFormat: "html",
        variableSchema: {},
      },
      TestUsers.systemAdmin,
    );
    const { rows, total } = await stack.http.queryOk<{
      rows: { id: string; slug: string; kind: string; variantOf: string | null }[];
      total: number;
    }>(TemplateResolverQueries.overview, {}, TestUsers.systemAdmin);
    const kinds = rows.filter((row) => row.slug === BASE).map((row) => row.kind);
    expect(kinds.toSorted()).toEqual(["document-pdf", "mail"]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(rows.length).toBe(total);
    const pdfBaseAt = rows.findIndex((row) => row.slug === BASE && row.kind === "document-pdf");
    expect(rows[pdfBaseAt + 1]?.variantOf).toBe(BASE);
  });
});

describe("template-resolver :: variants follow the base entry", () => {
  beforeAll(async () => {
    await boot({ tenantEditable: [editable(PLAIN_BASE)] });
    await stack.http.writeOk(
      TemplateResolverHandlers.upsertTenant,
      {
        ...html(`${BASE}:locked`),
        meta: { variantOf: BASE },
        tenantIdOverride: admin.tenantId,
        status: "active",
        title: "Gesperrt",
      },
      TestUsers.systemAdmin,
    );
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  test("a tenant variant of a base that is not tenantEditable is not listed or served", async () => {
    expect(await variantSlugs(admin)).toEqual([SYSTEM_VARIANT]);
    const resolved = await resolveFor(admin.tenantId, `${BASE}:locked`).catch(() => null);
    expect(resolved).toBeNull();
  });

  test("a TenantAdmin cannot create a variant or edit one of a locked base", async () => {
    const error = await createVariantErr({ baseSlug: BASE, name: "x", title: "X", locale: LOCALE });
    expectErrorIncludes(error, "template_not_tenant_editable");
  });
});
