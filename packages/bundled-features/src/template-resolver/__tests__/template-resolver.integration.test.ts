import { describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TemplateNotFoundError } from "../api.ts";
import { FALLBACK_LOCALE, SYSTEM_TENANT_ID } from "../web/constants.ts";
import { layout, mail, pdf, templateSuite } from "./template-stage.ts";

const { as, freshSlug, resolverApi, seedRow } = templateSuite();

/** Rows such as "tenant de draft", whose content is that text, stored past the write handlers. */
async function seedRows(tenantId: TenantId, rows: readonly string[], base: object) {
  for (const row of rows) {
    const [scope, locale, status = "active"] = row.split(" ");
    await seedRow({
      ...base,
      tenantId: scope === "system" ? SYSTEM_TENANT_ID : tenantId,
      locale,
      status,
      content: row,
    });
  }
}

type Served = { content: string | null; scope: string; locale: string };

/** The text of the served row, checked against its scope and locale, or "not found". */
async function outcome(served: Promise<Served>): Promise<string> {
  try {
    const { content, scope, locale } = await served;
    expect(content).toStartWith(`${scope} ${locale}`);
    return content ?? "";
  } catch (error) {
    if (error instanceof TemplateNotFoundError) return "not found";
    throw error;
  }
}

test("the fallback locale of these tables is German", () => {
  expect(FALLBACK_LOCALE).toBe("de");
});

describe("resolveTemplate", () => {
  test.each([
    ["1: tenant, requested locale", "de", "tenant de", ["tenant de"]],
    ["2: system, requested locale", "tr", "system tr", ["system tr"]],
    ["3: tenant, fallback locale", "tr", "tenant de", ["tenant de"]],
    ["4: system, fallback locale", "ar", "system de", ["system de"]],
    ["1 before 2", "de", "tenant de", ["system de", "tenant de"]],
    ["2 before 3", "tr", "system tr", ["tenant de", "system tr"]],
    ["2 before 4", "tr", "system tr", ["system tr", "system de"]],
    ["language of en-US first", "en-US", "system en", ["system en", "system de", "tenant de"]],
    ["language of de-AT first", "de-AT", "tenant de", ["system en", "system de", "tenant de"]],
    ["tr-TR without Turkish", "tr-TR", "tenant de", ["system en", "system de", "tenant de"]],
    ["a draft is skipped", "de", "system de", ["tenant de draft", "system de"]],
    ["an archived row is skipped", "de", "system de", ["tenant de archived", "system de"]],
    ["1 and 2 skipped", "tr", "tenant de", ["tenant tr draft", "system tr archived", "tenant de"]],
    ["all skipped", "de", "not found", ["tenant de archived", "system de draft"]],
    ["only an archived row", "de", "not found", ["tenant de archived"]],
    ["only a draft", "de", "not found", ["tenant de draft"]],
    ["no row", "tr", "not found", []],
  ])("%s", async (_name, locale, expected, rows) => {
    const { user, served } = as();
    const slug = freshSlug();
    await seedRows(user.tenantId, rows, mail(slug));
    expect(await outcome(served(slug, { locale }))).toBe(expected);
  });

  test("another tenant's template is never served nor found", async () => {
    const [owner, other] = [as(), as()];
    const slug = freshSlug();
    await seedRows(owner.user.tenantId, ["tenant de"], mail(slug));
    const request = { slug, kind: "mail", locale: "de" } as const;
    const exact = (tenantId: TenantId) => resolverApi().findExact({ ...request, tenantId });
    expect(await exact(owner.user.tenantId)).toMatchObject({
      slug,
      locale: "de",
      status: "active",
      tenantId: owner.user.tenantId,
    });
    expect(await exact(other.user.tenantId)).toBeNull();
    expect(await outcome(other.served(slug))).toBe("not found");
  });

  test("findExact with scope system reads the system tenant, a missing slug is null", async () => {
    const { user } = as();
    const slug = freshSlug();
    await seedRows(user.tenantId, ["system de", "tenant de"], pdf(slug));
    const request = { tenantId: user.tenantId, kind: "document-pdf", locale: "de" } as const;
    const found = await resolverApi().findExact({ ...request, slug, scope: "system" });
    expect(found).toMatchObject({ tenantId: SYSTEM_TENANT_ID, content: "system de" });
    expect(await resolverApi().findExact({ ...request, slug: freshSlug() })).toBeNull();
  });

  test("schema, resources and the parent id come back parsed, empty ones as {}", async () => {
    const { user, served } = as();
    const [plain, linked] = [freshSlug(), freshSlug()];
    await seedRows(user.tenantId, ["system de", "tenant en"], mail(plain));
    const system = await served(plain);
    expect(system).toMatchObject({ scope: "system", variableSchema: {}, linkedResources: {} });

    const variableSchema = { rentalTenantName: { type: "string", example: "Frau Schmidt" } };
    const linkedResources = { logo: "file_abc" };
    await seedRow({
      ...mail(linked, { variableSchema, linkedResources }),
      tenantId: user.tenantId,
      parentTemplateId: system.id,
    });
    const override = await served(linked);
    expect(override).toMatchObject({ parentTemplateId: system.id });
    expect(override.variableSchema).toEqual(variableSchema);
    expect(override.linkedResources).toEqual(linkedResources);
  });
});

describe("resolveLayout", () => {
  test.each([
    ["the tenant's other locale beats the system", "de", "tenant en", ["tenant en", "system de"]],
    ["requested locale", "es", "tenant es", ["tenant en", "tenant de", "tenant es"]],
    ["fallback locale next", "fr", "tenant de", ["tenant en", "tenant de", "tenant es"]],
    ["language of es-MX", "es-MX", "tenant es", ["tenant en", "tenant de", "tenant es"]],
    ["the system in any locale", "de", "system en", ["system en"]],
    ["ties go by locale order", "de", "tenant es", ["tenant fr", "tenant es"]],
    [
      "draft and archived rows are skipped",
      "de",
      "system en",
      ["tenant de draft", "tenant en archived", "system en"],
    ],
    ["only a draft", "de", "not found", ["tenant de draft"]],
    ["no row", "de", "not found", []],
  ])("%s", async (_name, locale, expected, rows) => {
    const { user, servedLayout } = as();
    const slug = freshSlug();
    await seedRows(user.tenantId, rows, layout("mail-layout", slug));
    expect(await outcome(servedLayout(slug, { locale }))).toBe(expected);
  });

  test("another tenant's layout is never used", async () => {
    const slug = freshSlug();
    await seedRows(as().user.tenantId, ["tenant de"], layout("mail-layout", slug));
    expect(await outcome(as().servedLayout(slug))).toBe("not found");
  });

  test.each([
    ["a tenant layout that is only a draft counts", "tenant de draft", ["tenant de draft"]],
    ["an archived one never does", "not found", ["tenant de archived"]],
    ["a system draft never does", "not found", ["system de draft"]],
  ])("working: %s", async (_name, expected, rows) => {
    const { user, servedLayout } = as();
    const slug = freshSlug();
    await seedRows(user.tenantId, rows, layout("mail-layout", slug));
    expect(await outcome(servedLayout(slug, { working: true }))).toBe(expected);
  });

  test.each([
    ["tenant", "open draft"],
    ["system", "active"],
  ])("working: an open draft over an active %s layout gives the %s text", async (scope, text) => {
    const { user, servedLayout } = as();
    const slug = freshSlug();
    const draft = {
      content: "open draft",
      contentFormat: "html",
      variableSchema: "{}",
      meta: null,
      title: null,
      folder: null,
      parentTemplateId: null,
    };
    await seedRow({
      ...layout("mail-layout", slug, { content: "active" }),
      tenantId: scope === "system" ? SYSTEM_TENANT_ID : user.tenantId,
      draft: JSON.stringify(draft),
    });
    expect((await servedLayout(slug, { working: true })).content).toBe(text);
    expect((await servedLayout(slug)).content).toBe("active");
  });
});
