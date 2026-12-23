import { beforeAll, describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { TemplateResolverOptions } from "../feature.ts";
import type { OverviewResponse } from "../index.ts";
import { seedSystemTemplate } from "../seeding.ts";
import { LOCKED, mail, pdf, type TemplateSuiteOptions, templateSuite } from "./template-stage.ts";

const BASE = "contract";
const PLAIN_BASE = "plain-contract";
const IMAGED_BASE = "imaged-contract";
const SERVED_BASE = "served-contract";
const REGIONAL_BASE = "regional-contract";
const LONG_BASE = `contract-${"x".repeat(100)}`;
const SYSTEM_VARIANT = `${BASE}:commercial`;
const linkedResources = { logo: "00000000-0000-4000-8000-0000000000f1" };
const asPdf = { kind: "document-pdf" } as const;
const customer = { type: "text", required: true };
const BASE_CONTENT = '<p>Vertrag <span data-variable="customer"></span></p>';
const base = { variableSchema: { customer }, content: BASE_CONTENT };
const twoVariables = (second: string) =>
  `<p><span data-variable="customer"></span><span data-variable="${second}"></span></p>`;

type Created = { slug: string; locale: string; base: { scope: string; version: number } };
type Published = { published: object[]; failed: { slug: string }[] };
type Listed = { slug: string; title: string | null; scope: string; locale: string };

const editable = (slug: string, variants?: true) => ({
  ...asPdf,
  slug,
  access: { roles: ["TenantAdmin"] },
  ...(variants && { variants }),
});

function variantSuite(tenantEditable: TemplateResolverOptions["tenantEditable"]) {
  const options: TemplateSuiteOptions = { identity: true, tenantEditable };
  const suite = templateSuite(options);
  const { stack, as, system } = suite;
  const seedSystem = (slug: string, more: object = {}) =>
    seedSystemTemplate(stack.db, {
      ...asPdf,
      slug,
      locale: "de",
      contentFormat: "html",
      ...base,
      ...more,
    });
  beforeAll(async () => {
    for (const slug of [BASE, PLAIN_BASE]) await system.saveSystem(pdf(slug, base));
    await seedSystem(IMAGED_BASE, { linkedResources });
    await seedSystem(SYSTEM_VARIANT, { variantOf: BASE, title: "Gewerbe" });
  });

  const tenantAdmin = (user = userOfNewTenant()) => {
    const admin = as(user);
    const variants = (baseSlug = BASE, locale = "de") =>
      admin.call<Listed[]>("variants", { baseSlug, locale });
    const create = (name: string, baseSlug = BASE) =>
      admin.call<Created>("createVariant", { baseSlug, name, title: name, locale: "de" });
    const publish = (slug: string) =>
      admin.call<Published>("publishTemplates", { templates: [{ ...asPdf, slug, locale: "de" }] });
    return {
      ...admin,
      variants,
      create,
      publish,
      createPublished: async (name: string, baseSlug = BASE) => {
        const { slug } = await create(name, baseSlug);
        expect((await publish(slug)).published).toHaveLength(1);
        return slug;
      },
      slugs: async () => (await variants()).map((variant) => variant.slug),
      row: async (slug: string) => {
        const row = await suite.storedRow({ tenantId: user.tenantId, slug });
        const parsed = (json: string | null) => JSON.parse(json ?? "{}");
        return {
          ...row,
          variableSchema: parsed(row.variableSchema),
          linkedResources: parsed(row.linkedResources),
          meta: parsed(row.meta),
        };
      },
      replaceBody: (created: Created, blocks: readonly object[]) =>
        admin.call("patchDraft", {
          ...asPdf,
          slug: created.slug,
          locale: "de",
          base: created.base,
          ops: [{ op: "replaceBody", blocks }],
        }),
    };
  };
  return { ...suite, seedSystem, tenantAdmin };
}

describe("bases that allow variants", () => {
  const { system, as, seedSystem, tenantAdmin } = variantSuite([
    editable(BASE, true),
    editable(PLAIN_BASE),
    editable(SERVED_BASE, true),
    editable(LONG_BASE, true),
    editable(IMAGED_BASE, true),
    editable(REGIONAL_BASE, true),
  ]);

  test("create-variant copies the base as a draft that patch-draft edits", async () => {
    const admin = tenantAdmin();
    const input = { baseSlug: BASE, name: "furnished", title: "Möbliert", locale: "de" };
    const created = await admin.call<Created>("createVariant", input);
    const { slug } = created;
    expect(created).toMatchObject({
      ...asPdf,
      slug: `${BASE}:furnished`,
      title: "Möbliert",
      base: { scope: "tenant" },
    });
    const row = await admin.row(slug);
    expect(row).toMatchObject({ status: "draft", title: "Möbliert", meta: { variantOf: BASE } });
    expect(row.variableSchema).toEqual({ customer });
    expect(row.content).toContain("Vertrag");
    expect(await admin.slugs()).toEqual([SYSTEM_VARIANT]);

    await admin.replaceBody(created, [
      { type: "heading", level: 1, text: "Möblierter Mietvertrag" },
      { type: "paragraph", text: "Kunde {{customer}}" },
    ]);
    const patched = { status: "draft", meta: { variantOf: BASE } };
    expect(await admin.blocks({ slug, ...asPdf })).toMatchObject(patched);
  });

  test("a variant without the required placeholder cannot be published", async () => {
    const admin = tenantAdmin();
    const slug = `${BASE}:empty`;
    const content = "<p>Kein Platzhalter</p>";
    await admin.save(pdf(slug, { ...base, content, meta: { variantOf: BASE } }));
    expect(await admin.publish(slug)).toMatchObject({ published: [], failed: [{ slug }] });
    expect(await admin.slugs()).toEqual([SYSTEM_VARIANT]);
  });

  test("a published variant is listed and served for its tenant only", async () => {
    const admin = tenantAdmin();
    const slug = await admin.createPublished("garage");
    const own = await admin.variants();
    expect(own).toHaveLength(2);
    expect(own).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slug: SYSTEM_VARIANT, scope: "system", title: "Gewerbe" }),
        expect.objectContaining({ slug, scope: "tenant", title: "garage" }),
      ]),
    );
    expect((await admin.served(slug, asPdf)).scope).toBe("tenant");
    // The query is open to roles the app owns.
    const manager = tenantAdmin(colleagueOf(admin.user, ["propertyManager"]));
    expect((await manager.slugs()).sort()).toEqual([SYSTEM_VARIANT, slug]);

    for (const role of ["TenantAdmin", "propertyManager"]) {
      const foreign = tenantAdmin(userOfNewTenant([role]));
      expect(await foreign.slugs()).toEqual([SYSTEM_VARIANT]);
      await expect(foreign.served(slug, asPdf)).rejects.toThrow();
    }
  });

  test.each([
    [
      "setVariable",
      { name: "extra", definition: { type: "text" } },
      "400 validation_error ops.0:variables_inherited_from_base",
    ],
    ["setMeta", { meta: { variantOf: null } }, "400 validation_error ops:variant_of_immutable"],
  ])("%s cannot detach a variant from its base", async (op, change, refusal) => {
    const admin = tenantAdmin();
    const slug = await admin.createPublished("garage");
    expect(await admin.patchRefusal({ slug, ...asPdf }, [{ op, ...change }])).toBe(refusal);
  });

  const input = { baseSlug: BASE, name: "x", title: "X", locale: "de" };
  test.each([
    ["a base without variants", { baseSlug: PLAIN_BASE }, "baseSlug:variants_not_enabled"],
    [
      "a slug too long",
      { baseSlug: LONG_BASE, name: "abcdefghijklmnopqrst" },
      "name:variant_name_invalid",
    ],
    ["a name with a colon", { name: "a:b" }, "name:invalid_format"],
    ["a name in capitals", { name: "Garage" }, "name:invalid_format"],
    ["a name over 40 characters", { name: "x".repeat(41) }, "name:too_big"],
    ["a title without letters", { name: undefined, title: "!!!" }, "name:variant_name_invalid"],
  ])("create-variant refuses %s", async (_name, change, field) => {
    expect(await as().refusal("createVariant", { ...input, ...change })).toBe(
      `400 validation_error ${field}`,
    );
  });

  test("create-variant refuses a base the app does not list", async () => {
    const unlisted = { ...input, baseSlug: "unlisted-doc" };
    expect(await as().refusal("createVariant", unlisted)).toBe(LOCKED);
  });

  test("create-variant refuses a SystemAdmin a base without variants", async () => {
    const plain = { ...input, baseSlug: PLAIN_BASE };
    expect(await system.refusal("createVariant", plain)).toBe(
      "400 validation_error baseSlug:variants_not_enabled",
    );
  });

  test("create-variant refuses an existing slug", async () => {
    const admin = tenantAdmin();
    await admin.create("garage");
    expect(await admin.refusal("createVariant", { ...input, name: "garage" })).toBe(
      "400 validation_error name:variant_exists",
    );
  });

  test("create-variant builds the name from the title and defaults the locale", async () => {
    const title = "Gewerbe-Mietvertrag Süd";
    const created = await as().call("createVariant", { baseSlug: BASE, name: "", title });
    expect(created).toMatchObject({ slug: `${BASE}:gewerbe-mietvertrag-sued`, locale: "de" });
  });

  const drifted = { variableSchema: { customer, extra: { type: "text" } } };
  test.each([
    [
      "other variables than its base",
      { ...drifted, meta: { variantOf: BASE } },
      "variableSchema:variables_inherited_from_base",
    ],
    [
      "them in a locale of its own",
      { ...drifted, locale: "en", meta: { variantOf: BASE } },
      "variableSchema:variables_inherited_from_base",
    ],
    ["no meta.variantOf", {}, "meta.variantOf:invalid_variant_of"],
  ])("a tenant write under <base>:<name> is refused with %s", async (_name, more, field) => {
    const payload = pdf(`${BASE}:x`, { ...base, ...more });
    expect(await as().refusal("upsertTenant", payload)).toBe(`400 validation_error ${field}`);
  });

  test("a regional locale lists the variant of its language before the fallback", async () => {
    await seedSystem(REGIONAL_BASE);
    for (const locale of ["en", "de"]) {
      await seedSystem(`${REGIONAL_BASE}:x`, { locale, meta: { variantOf: REGIONAL_BASE } });
    }
    const admin = tenantAdmin();
    expect(await admin.variants(REGIONAL_BASE, "en-US")).toMatchObject([{ locale: "en" }]);
    expect(await admin.variants(REGIONAL_BASE, "fr-FR")).toMatchObject([{ locale: "de" }]);
  });

  test("a variant takes the base's images and follows a new required variable", async () => {
    const admin = tenantAdmin();
    const created = await admin.create("follow", IMAGED_BASE);
    const { slug } = created;
    expect((await admin.row(slug)).linkedResources).toEqual(linkedResources);

    const variableSchema = { customer, contact: { type: "text", required: true } };
    const grown = { content: twoVariables("contact"), variableSchema, linkedResources };
    await system.saveSystem(pdf(IMAGED_BASE, grown));
    await admin.replaceBody(created, [{ type: "paragraph", text: "Kunde {{customer}}" }]);
    expect((await admin.row(slug)).variableSchema).toEqual(variableSchema);
    expect(await admin.publish(slug)).toMatchObject({ published: [], failed: [{ slug }] });
  });

  test("a variant takes the delivered base's variables, no draft or archived ones", async () => {
    const admin = tenantAdmin();
    await system.saveSystem(pdf(SERVED_BASE, base));
    const publishedSchema = async (name: string) => {
      const created = await admin.create(name, SERVED_BASE);
      await admin.replaceBody(created, [{ type: "paragraph", text: "Kunde {{customer}}" }]);
      expect((await admin.publish(created.slug)).published).toHaveLength(1);
      return (await admin.row(created.slug)).variableSchema;
    };
    const optional = { type: "text", required: false };
    const delivered = { ...base, variableSchema: { customer, note: optional } };
    const { id } = await admin.save(pdf(SERVED_BASE, { ...delivered, status: "active" }));
    const draft = { customer, note: optional, extra: optional };
    const content = twoVariables("extra");
    await admin.save(pdf(SERVED_BASE, { content, variableSchema: draft, status: "draft" }));
    expect(await publishedSchema("served")).toEqual(delivered.variableSchema);

    await admin.call("archive", { id });
    expect(await publishedSchema("system")).toEqual({ customer });
  });

  test("a system template with only the slug shape of a variant stays a system one", async () => {
    const slug = `${BASE}:standalone`;
    await seedSystem(slug);
    const admin = tenantAdmin();
    expect(await admin.refusal("upsertTenant", pdf(slug, base))).toBe(
      "400 validation_error meta.variantOf:invalid_variant_of",
    );
    expect((await admin.served(slug, asPdf)).scope).toBe("system");
    expect(await admin.slugs()).not.toContain(slug);
  });

  test("the overview lists the variants of a base right after it", async () => {
    const admin = tenantAdmin();
    await admin.createPublished("garage");
    const filters = [{ field: "kind", op: "in", value: [asPdf.kind] }];
    const { rows } = await admin.call<OverviewResponse>("overview", { filters });
    const baseAt = rows.findIndex((row) => row.slug === BASE);
    expect(rows[baseAt]).toMatchObject({ variantOf: null, variantsEnabled: true });
    expect(rows.find((row) => row.slug === PLAIN_BASE)?.variantsEnabled).toBe(false);
    const variants = rows.filter((row) => row.variantOf === BASE);
    expect(variants.map((row) => row.slug).sort()).toEqual([SYSTEM_VARIANT, `${BASE}:garage`]);
    expect(rows.slice(baseAt + 1, baseAt + 3)).toEqual(variants);
    expect(variants.map((row) => row.variantsEnabled)).toEqual([false, false]);
  });

  test("a mail with the base's slug does not pull the variants under it again", async () => {
    await system.saveSystem(mail(BASE));
    const { rows, total } = await system.call<OverviewResponse>("overview");
    const kinds = rows.filter((row) => row.slug === BASE).map((row) => row.kind);
    expect(kinds.sort()).toEqual(["document-pdf", "mail"]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(rows).toHaveLength(total);
    const baseAt = rows.findIndex((row) => row.id === `document-pdf|${BASE}`);
    expect(rows[baseAt + 1]?.variantOf).toBe(BASE);
  });
});

describe("variants of a base that is not tenantEditable", () => {
  const { system, tenantAdmin } = variantSuite([editable(PLAIN_BASE)]);

  test("a stored one is neither listed nor served, a new one is refused", async () => {
    const admin = tenantAdmin();
    const slug = `${BASE}:locked`;
    const stored = { meta: { variantOf: BASE }, title: "Gesperrt", status: "active" };
    const { tenantId: tenantIdOverride } = admin.user;
    await system.save(pdf(slug, { ...base, ...stored, tenantIdOverride }));
    expect(await admin.slugs()).toEqual([SYSTEM_VARIANT]);
    await expect(admin.served(slug, asPdf)).rejects.toThrow();
    const input = { baseSlug: BASE, name: "x", title: "X", locale: "de" };
    expect(await admin.refusal("createVariant", input)).toBe(LOCKED);
  });
});
