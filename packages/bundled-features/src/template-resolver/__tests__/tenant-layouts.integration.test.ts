import { beforeAll, describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY, TENANT_LAYOUT_SLUG_PREFIX } from "../web/constants.ts";
import { TemplateResolverErrors } from "../web/qualified-names.ts";
import { type DocumentBlocks, LOCKED, layout, pdf, templateSuite } from "./template-stage.ts";

const FORBIDDEN = "403 access_denied";
const NOT_PUBLISHED = "400 validation_error layoutSlug:layout_not_published";
const asLayout = { kind: "pdf-layout", locale: "de" };
const asPdf = { kind: "document-pdf", locale: "de" };

describe("create-layout", () => {
  const LETTER = "musterbrief-text";
  const SYSTEM_LAYOUT = "sys-layout";
  const { as, system } = templateSuite({
    identity: true,
    tenantEditable: [
      { kind: "document-pdf", slug: LETTER, access: { roles: ["TenantAdmin"] } },
      { kind: "document-pdf", slug: "zweiter-brief", access: { roles: ["SecondLetterEditor"] } },
      { kind: "mail", slug: "welcome", access: { roles: ["MailAdmin"] } },
    ],
  });
  // Edits every PDF template, so it may build tenant layouts.
  const layoutAdmin = () => as(userOfNewTenant(["TenantAdmin", "SecondLetterEditor"]));
  const input = { name: "musterbrief", title: "Musterbrief", locale: "de" };
  const slug = `${TENANT_LAYOUT_SLUG_PREFIX}${input.name}`;

  beforeAll(() => system.saveSystem(layout("pdf-layout", SYSTEM_LAYOUT)));

  test("creates a draft in the standard look that can be filled, published and used", async () => {
    const admin = layoutAdmin();
    await admin.save(pdf(LETTER));
    const created = await admin.call<DocumentBlocks>("createLayout", input);
    expect(created).toMatchObject({ slug, kind: "pdf-layout", base: { scope: "tenant" } });

    const header = { ...asLayout, slug, region: "header" };
    const empty = await admin.blocks(header);
    expect(empty).toMatchObject({
      status: "draft",
      base: created.base,
      meta: { fontFamily: "arial", tableStyle: "plain" },
    });
    expect(empty.blocks.map((block) => block.text ?? "")).toEqual([""]);

    const text = "Musterfirma GmbH, Musterstraße 1";
    const blocks = [{ type: "paragraph", align: "center", text }];
    await admin.patch(header, [{ op: "replaceBody", blocks }]);
    expect((await admin.blocks(header)).blocks[0]?.text).toBe(text);

    await admin.call("publishTemplates", { templates: [{ ...asLayout, slug }] });
    const letter = { ...asPdf, slug: LETTER };
    await admin.patch(letter, [{ op: "setMeta", meta: { layoutSlug: slug } }]);
    expect((await admin.blocks(letter)).meta["layoutSlug"]).toBe(slug);
  });

  test("a slug the tenant already has is refused", async () => {
    const admin = layoutAdmin();
    await admin.call("createLayout", input);
    expect(await admin.refusal("createLayout", { ...input, title: "Nochmal" })).toBe(
      "400 validation_error name:layout_exists",
    );
  });

  test("a system layout cannot take a slug from the tenant namespace", async () => {
    const reserved = layout("pdf-layout", `${TENANT_LAYOUT_SLUG_PREFIX}sys`);
    expect(await system.refusal("upsertSystem", reserved)).toBe(
      "400 validation_error slug:reserved_layout_slug",
    );
  });

  test("a layout outside the tenant namespace stays locked", async () => {
    const ops = [{ op: "replaceBody", blocks: [{ type: "paragraph", text: "x" }] }];
    const base = { scope: "system", version: 1 };
    const patch = { ...asLayout, slug: SYSTEM_LAYOUT, region: "header", base, ops };
    expect(await layoutAdmin().refusal("patchDraft", patch)).toBe(LOCKED);
  });

  // The right on one PDF template is not enough for a TenantAdmin.
  test.each([
    ["TenantAdmin", "createLayout", input, LOCKED],
    ["TenantAdmin", "applyLayout", { layoutSlug: slug, target: { mode: "all" } }, LOCKED],
    ["MailAdmin", "createLayout", input, LOCKED],
    ["User", "createLayout", input, FORBIDDEN],
  ])("without the right on every PDF template %s is refused: %s", async (...row) => {
    const [role, handler, payload, refusal] = row;
    expect(await as(userOfNewTenant([role])).refusal(handler, payload)).toBe(refusal);
  });
});

describe("apply-layout and publish-templates", () => {
  const LAYOUT = "lay-a";
  const OTHER_LAYOUT = "lay-b";
  const NAMESPACED_LAYOUT = "brand:lay-c";
  const LOCKED_DOC = "doc-locked";
  const { as, system, freshSlug } = templateSuite({
    identity: true,
    openSlugs: [LAYOUT, OTHER_LAYOUT, NAMESPACED_LAYOUT, "no-such-layout"],
  });
  type Slugs = { slug: string }[];
  type Reasons = { slug: string; locale: string; reason: string }[];
  const documents = (kind: string, ...slugs: string[]) =>
    slugs.map((slug) => ({ slug, kind, locale: "de" }));
  const slugsOf = (entries: Slugs) => entries.map((entry) => entry.slug);

  /** An admin whose own published document uses the other layout. */
  const adminWithDocument = async () => {
    const admin = as();
    const own = freshSlug();
    const meta = { layoutSlug: OTHER_LAYOUT };
    await admin.save(pdf(own, { status: "active", meta }));
    return {
      ...admin,
      own,
      apply: (layoutSlug: string, ...slugs: string[]) =>
        admin.call<{ applied: Slugs; skipped: Reasons }>("applyLayout", {
          layoutSlug,
          target: { mode: "selected", templates: slugs.map((slug) => ({ slug, locale: "de" })) },
        }),
      publish: (...templates: object[]) =>
        admin.call<{ published: Slugs; failed: Reasons }>("publishTemplates", { templates }),
      usageOf: async (layoutSlug: string, slug = own) => {
        const payload = { slug: layoutSlug, kind: "pdf-layout" };
        const usage = await admin.call<{ usedByTemplates: Slugs }>("usage", payload);
        return usage.usedByTemplates.find((entry) => entry.slug === slug);
      },
    };
  };

  beforeAll(async () => {
    for (const slug of [LAYOUT, OTHER_LAYOUT, NAMESPACED_LAYOUT]) {
      await system.saveSystem(layout("pdf-layout", slug));
    }
  });

  test("selected gives each template a draft with the layout, publishing serves it", async () => {
    const { own, apply, publish, usageOf, blocks } = await adminWithDocument();
    const systemDoc = freshSlug();
    await system.saveSystem(pdf(systemDoc));
    const { applied, skipped } = await apply(LAYOUT, own, systemDoc, LOCKED_DOC);
    expect(slugsOf(applied).sort()).toEqual([own, systemDoc].sort());
    const reason = TemplateResolverErrors.templateNotTenantEditable;
    expect(skipped).toEqual([{ slug: LOCKED_DOC, locale: "de", reason }]);
    for (const slug of [own, systemDoc]) {
      const patched = await blocks({ ...asPdf, slug });
      expect(patched.meta["layoutSlug"]).toBe(LAYOUT);
      expect(patched.blocks[0]?.text).toBe("Rechnung");
      expect(await usageOf(LAYOUT, slug)).toMatchObject({ status: "draft" });
    }
    const listed = { locale: "de", hasOwnLayout: true, isSystem: false };
    expect(await usageOf(LAYOUT)).toMatchObject({ ...listed, status: "draft" });
    expect(await usageOf(OTHER_LAYOUT)).toMatchObject({ ...listed, status: "active" });

    const result = await publish(...documents("document-pdf", own, LOCKED_DOC, systemDoc));
    expect(slugsOf(result.published).sort()).toEqual([own, systemDoc].sort());
    expect(result.failed).toMatchObject([{ slug: LOCKED_DOC, reason }]);
    const again = await publish(...documents("document-pdf", own));
    expect(again.failed).toMatchObject([{ reason: TemplateResolverErrors.alreadyActive }]);
  });

  test.each([
    ["an unknown layout", "TenantAdmin", "no-such-layout", NOT_PUBLISHED],
    ["a locked layout", "TenantAdmin", "lay-locked", LOCKED],
    ["a plain user", "User", LAYOUT, FORBIDDEN],
  ])("all is refused for %s", async (_name, role, layoutSlug, refusal) => {
    const payload = { layoutSlug, target: { mode: "all" } };
    expect(await as(userOfNewTenant([role])).refusal("applyLayout", payload)).toBe(refusal);
  });

  test("all sets the tenant default once the layout is published, copying nothing", async () => {
    const { own, call, save, refusal, publish, blocks } = await adminWithDocument();
    const defaultLayout = async () => {
      const keys = [DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY];
      type Values = Record<string, { value?: unknown }>;
      const values = await call<Values>("config:query:values", { keys });
      return values[DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY]?.value;
    };
    const applyToAll = (layoutSlug: string) => ({ layoutSlug, target: { mode: "all" } });
    for (const slug of [NAMESPACED_LAYOUT, OTHER_LAYOUT]) {
      await call("applyLayout", applyToAll(slug));
      expect(await defaultLayout()).toBe(slug);
    }

    const draftOnly = freshSlug();
    await save(layout("pdf-layout", draftOnly, { status: "draft" }));
    expect(await refusal("applyLayout", applyToAll(draftOnly))).toBe(NOT_PUBLISHED);
    expect(await defaultLayout()).toBe(OTHER_LAYOUT);
    await publish(...documents("pdf-layout", draftOnly));
    await call("applyLayout", applyToAll(draftOnly));
    expect(await defaultLayout()).toBe(draftOnly);
    const untouched = { status: "active", meta: { layoutSlug: OTHER_LAYOUT } };
    expect(await blocks({ ...asPdf, slug: own })).toMatchObject(untouched);
  });

  const document = { slug: "doc-company", kind: "document-pdf", locale: "de", meta: {} };
  const validate = <T>(content: string) =>
    as().call<T>("validate", { ...document, contentFormat: "html", content });

  test("validate names the company placeholders whose tenant value is empty", async () => {
    const content = '<p><span data-variable="companyIban"></span></p>';
    const { emptyCompanyData } = await validate<{ emptyCompanyData: string[] }>(content);
    expect(emptyCompanyData).toContain("companyIban");
  });

  test("validate answers a body past the parse limits with a field issue", async () => {
    const result = await validate<{ issues: object[] }>(`<p>${"<b>".repeat(25_000)}</p>`);
    expect(result).toMatchObject({ canSave: false });
    expect(result.issues).toMatchObject([
      { i18nKey: "templateResolver.errors.document.tooManyTags" },
    ]);
  });
});
