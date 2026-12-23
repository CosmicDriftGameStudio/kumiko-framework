import { beforeAll, describe, expect, test } from "bun:test";
import { seedRowViaEventStore, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTemplateResolverApi,
  TemplateNotFoundError,
  type TemplateResolverApi,
} from "../api.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import { templateResourcesTable } from "../table.ts";
import {
  type ContentFormat,
  FALLBACK_LOCALE,
  SYSTEM_TENANT_ID,
  type TemplateKind,
  type TemplateScope,
  type TemplateStatus,
} from "../web/constants.ts";

let api: TemplateResolverApi;

// Fixed UUIDs for reproducible tests. The tenantId column uses the UUID type
// (via buildBaseColumns), so Postgres rejects string sentinels.
const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";

// Tenant overrides are only delivered for unlocked templates, so every slug whose tenant row this
// file expects to win is listed here.
const unlockedSlugs: readonly (readonly [TemplateKind, readonly string[]])[] = [
  [
    "mail",
    [
      "active-test",
      "archived-test",
      "draft-test",
      "exact-1",
      "fallback-1",
      "fallback-2",
      "fallback-3",
      "fallback-4",
      "fallback-region",
      "isolation-find",
      "isolation-test",
      "json-test",
      "locale-priority",
      "parent-test",
      "priority-test",
      "skip-1",
      "skip-2",
      "skip-3",
      "skip-4",
    ],
  ],
  ["document-pdf", ["exact-system", "json-empty"]],
  [
    "mail-layout",
    [
      "rl-1",
      "rl-2",
      "rl-3",
      "rl-4",
      "rl-5",
      "rl-6",
      "rl-none",
      "rlw-1",
      "rlw-2",
      "rlw-3",
      "rlw-4",
      "rlw-5",
    ],
  ],
];

const feature = createTemplateResolverFeature({
  tenantEditable: unlockedSlugs.flatMap(([kind, slugs]) =>
    slugs.map((slug) => ({ kind, slug, access: { roles: ["TenantAdmin"] } })),
  ),
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

beforeAll(() => {
  api = createTemplateResolverApi(stack.db, stack.registry);
});

// Seeds the database directly to bypass write handlers.
// Each call requires a unique (tenantId, slug, kind, locale) combination;
// otherwise the unique constraint is violated.
async function seed(
  slug: string,
  scope: TemplateScope,
  locale: string,
  extra: {
    tenantId?: string;
    kind?: TemplateKind;
    status?: TemplateStatus;
    content?: string;
    contentFormat?: ContentFormat;
    variableSchema?: Record<string, unknown>;
    linkedResources?: Record<string, string>;
    parentTemplateId?: string;
  } = {},
) {
  await seedRowViaEventStore(stack.db, templateResourcesTable, {
    tenantId: extra.tenantId ?? (scope === "system" ? SYSTEM_TENANT_ID : TENANT_A),
    slug,
    kind: extra.kind ?? "mail",
    locale,
    scope,
    status: extra.status ?? "active",
    content: extra.content ?? `content for ${slug} (${locale})`,
    contentFormat: extra.contentFormat ?? "markdown",
    variableSchema: JSON.stringify(extra.variableSchema ?? {}),
    linkedResources: JSON.stringify(extra.linkedResources ?? {}),
    parentTemplateId: extra.parentTemplateId ?? null,
  });
}

const mail = (slug: string, locale: string, tenantId = TENANT_A) => ({
  tenantId,
  slug,
  kind: "mail" as const,
  locale,
});
const resolveMail = (slug: string, locale: string) => api.resolveTemplate(mail(slug, locale));

describe("template-resolver :: findExact", () => {
  test("findet existierendes Template", async () => {
    await seed("exact-1", "tenant", "de");
    const result = await api.findExact(mail("exact-1", "de"));
    expect(result).toMatchObject({ slug: "exact-1", locale: "de", tenantId: TENANT_A });
  });

  test("returns null when template does not exist", async () => {
    expect(await api.findExact(mail("does-not-exist", "de"))).toBeNull();
  });

  test("scope='system' reads from SYSTEM_TENANT_ID, not from caller tenant", async () => {
    await seed("exact-system", "system", "de", { kind: "document-pdf" });
    const result = await api.findExact({
      ...mail("exact-system", "de"),
      kind: "document-pdf",
      scope: "system",
    });
    expect(result).not.toBeNull();
    expect(result?.tenantId).toBe(SYSTEM_TENANT_ID);
  });
});

describe("template-resolver :: resolveTemplate :: 4-step fallback", () => {
  test("Stufe 1: tenant + requested locale", async () => {
    await seed("fallback-1", "tenant", "de", { content: "tenant-de-content" });
    const result = await resolveMail("fallback-1", "de");
    expect(result).toMatchObject({ content: "tenant-de-content", scope: "tenant" });
  });

  test("Stage 2: system + requested locale (when there is no tenant override)", async () => {
    await seed("fallback-2", "system", "tr", { content: "system-tr-content" });
    const result = await resolveMail("fallback-2", "tr");
    expect(result).toMatchObject({ content: "system-tr-content", scope: "system", locale: "tr" });
  });

  test("Stage 3: tenant + FALLBACK_LOCALE (when requested locale is missing everywhere)", async () => {
    // No tr or system-tr row exists; only tenant-de exists.
    await seed("fallback-3", "tenant", FALLBACK_LOCALE, { content: "tenant-fallback-content" });
    const result = await resolveMail("fallback-3", "tr");
    expect(result).toMatchObject({ content: "tenant-fallback-content", locale: FALLBACK_LOCALE });
  });

  test("Stufe 4: system + FALLBACK_LOCALE (letzte Rettung)", async () => {
    await seed("fallback-4", "system", FALLBACK_LOCALE, { content: "system-fallback-content" });
    const result = await resolveMail("fallback-4", "ar");
    expect(result).toMatchObject({
      content: "system-fallback-content",
      scope: "system",
      locale: FALLBACK_LOCALE,
    });
  });

  test("a regional locale takes the template of its language before FALLBACK_LOCALE", async () => {
    await seed("fallback-region", "system", "en", { content: "system-en" });
    await seed("fallback-region", "system", FALLBACK_LOCALE, { content: "system-de" });
    await seed("fallback-region", "tenant", FALLBACK_LOCALE, { content: "tenant-de" });
    expect((await resolveMail("fallback-region", "en-US")).content).toBe("system-en");
    expect((await resolveMail("fallback-region", "de-AT")).content).toBe("tenant-de");
    expect((await resolveMail("fallback-region", "tr-TR")).content).toBe("tenant-de");
  });

  test("Tenant override wins over system default (step 1 before step 2)", async () => {
    await seed("priority-test", "system", "de", { content: "system-default" });
    await seed("priority-test", "tenant", "de", { content: "tenant-override" });
    const result = await resolveMail("priority-test", "de");
    expect(result).toMatchObject({ content: "tenant-override", scope: "tenant" });
  });

  test("Requested locale wins over fallback locale (step 2 before step 4)", async () => {
    await seed("locale-priority", "system", "tr", { content: "system-tr" });
    await seed("locale-priority", "system", FALLBACK_LOCALE, { content: "system-de" });
    const result = await resolveMail("locale-priority", "tr");
    expect(result).toMatchObject({ content: "system-tr", locale: "tr" });
  });

  test("System row in the requested locale beats the tenant row in the fallback locale (step 2 before step 3)", async () => {
    await seed("step-order", "tenant", FALLBACK_LOCALE, { content: "tenant-fallback" });
    await seed("step-order", "system", "tr", { content: "system-tr" });
    const result = await resolveMail("step-order", "tr");
    expect(result).toMatchObject({ content: "system-tr", scope: "system" });
  });

  test("throws TemplateNotFoundError when nothing is found", async () => {
    await expect(resolveMail("completely-missing", "tr")).rejects.toThrow(TemplateNotFoundError);
  });
});

describe("template-resolver :: fallback skips non-active rows", () => {
  test("Stage 1 tenant=draft → Stage 2 system=active wins", async () => {
    await seed("skip-1", "tenant", "de", { status: "draft", content: "tenant-draft" });
    await seed("skip-1", "system", "de", { content: "system-active" });
    const result = await resolveMail("skip-1", "de");
    expect(result).toMatchObject({ content: "system-active", scope: "system" });
  });

  test("Stage 1 tenant=archived → Stage 2 system=active wins", async () => {
    await seed("skip-2", "tenant", "de", { status: "archived" });
    await seed("skip-2", "system", "de", { content: "system-active" });
    expect((await resolveMail("skip-2", "de")).content).toBe("system-active");
  });

  test("Stages 1+2 inactive → Stage 3 tenant-fallback=active wins", async () => {
    await seed("skip-3", "tenant", "tr", { status: "draft" });
    await seed("skip-3", "system", "tr", { status: "archived" });
    await seed("skip-3", "tenant", FALLBACK_LOCALE, { content: "tenant-fallback-active" });
    const result = await resolveMail("skip-3", "tr");
    expect(result).toMatchObject({ content: "tenant-fallback-active", locale: FALLBACK_LOCALE });
  });

  test("alle Stages inactive → throws TemplateNotFoundError", async () => {
    await seed("skip-4", "tenant", "de", { status: "archived" });
    await seed("skip-4", "system", "de", { status: "draft" });
    await expect(resolveMail("skip-4", "de")).rejects.toThrow(TemplateNotFoundError);
  });
});

describe("template-resolver :: status filtering", () => {
  test.each<[TemplateStatus, string, string]>([
    ["archived", "archived-test", "archived-content"],
    ["draft", "draft-test", "draft-content"],
  ])("ignoriert status='%s'", async (status, slug, content) => {
    await seed(slug, "tenant", "de", { status, content });
    await expect(resolveMail(slug, "de")).rejects.toThrow(TemplateNotFoundError);
  });

  test("findet status='active'", async () => {
    await seed("active-test", "tenant", "de", { status: "active", content: "active-content" });
    const result = await resolveMail("active-test", "de");
    expect(result).toMatchObject({ content: "active-content", status: "active" });
  });
});

describe("template-resolver :: tenant-isolation", () => {
  test("Tenant B cannot see Tenant A's Template via resolveTemplate", async () => {
    await seed("isolation-test", "tenant", "de", { content: "tenant-a-only" });
    // Tenant B falls through all 4 stages.
    await expect(api.resolveTemplate(mail("isolation-test", "de", TENANT_B))).rejects.toThrow(
      TemplateNotFoundError,
    );
  });

  test("Tenant B cannot see Tenant A's Template via findExact", async () => {
    await seed("isolation-find", "tenant", "de");
    expect(await api.findExact(mail("isolation-find", "de", TENANT_B))).toBeNull();
  });
});

describe("template-resolver :: JSON-Parsing", () => {
  test("variableSchema + linkedResources are parsed", async () => {
    const variableSchema = { rentalTenantName: { type: "string", example: "Frau Schmidt" } };
    const linkedResources = { logo: "file_abc" };
    await seed("json-test", "tenant", "de", { variableSchema, linkedResources });
    const result = await resolveMail("json-test", "de");
    expect(result.variableSchema).toEqual({
      rentalTenantName: { type: "string", example: "Frau Schmidt" },
    });
    expect(result.linkedResources).toEqual({ logo: "file_abc" });
  });

  test("empty variableSchema + linkedResources are empty objects (not undefined)", async () => {
    await seed("json-empty", "tenant", "de", { kind: "document-pdf" });
    const result = await api.resolveTemplate({ ...mail("json-empty", "de"), kind: "document-pdf" });
    expect(result.variableSchema).toEqual({});
    expect(result.linkedResources).toEqual({});
  });
});

describe("template-resolver :: parentTemplateId", () => {
  test("Tenant override can point parentTemplateId to system default", async () => {
    await seed("parent-test", "system", "de");
    const system = await api.findExact({ ...mail("parent-test", "de"), scope: "system" });
    expect(system).not.toBeNull();

    await seed("parent-test", "tenant", "de", { parentTemplateId: system?.id ?? "" });
    const override = await api.findExact(mail("parent-test", "de"));
    expect(override?.parentTemplateId).toBe(system?.id);
  });
});

describe("template-resolver :: resolveLayout", () => {
  const layoutArgs = (slug: string, locale: string) => ({
    ...mail(slug, locale),
    kind: "mail-layout" as const,
  });
  const layout = (
    slug: string,
    scope: TemplateScope,
    locale: string,
    extra: { tenantId?: string; status?: TemplateStatus; content?: string } = {},
  ) => seed(slug, scope, locale, { kind: "mail-layout", contentFormat: "html", ...extra });
  const resolved = async (slug: string, locale: string) =>
    (await api.resolveLayout(layoutArgs(slug, locale))).content;
  const notFound = (args: Parameters<TemplateResolverApi["resolveLayout"]>[0]) =>
    expect(api.resolveLayout(args)).rejects.toBeInstanceOf(TemplateNotFoundError);

  test("a tenant layout in another locale beats the system layout in the requested locale", async () => {
    await layout("rl-1", "tenant", "en", { content: "tenant-en" });
    await layout("rl-1", "system", "de", { content: "system-de" });
    const found = await api.resolveLayout(layoutArgs("rl-1", "de"));
    expect(found).toMatchObject({ scope: "tenant", content: "tenant-en" });
  });

  test("the requested locale wins, then the fallback locale, within the tenant", async () => {
    await layout("rl-2", "tenant", "en", { content: "tenant-en" });
    await layout("rl-2", "tenant", FALLBACK_LOCALE, { content: "tenant-fallback" });
    await layout("rl-2", "tenant", "es", { content: "tenant-es" });
    expect(await resolved("rl-2", "es")).toBe("tenant-es");
    expect(await resolved("rl-2", "fr")).toBe("tenant-fallback");
    expect(await resolved("rl-2", "es-MX")).toBe("tenant-es");
  });

  test("without a tenant row the system layout is used in any locale", async () => {
    await layout("rl-3", "system", "en", { content: "system-en" });
    const found = await api.resolveLayout(layoutArgs("rl-3", "de"));
    expect(found).toMatchObject({ scope: "system", content: "system-en" });
  });

  test("another tenant's layout is never used", async () => {
    await layout("rl-4", "tenant", "de", { tenantId: TENANT_B, content: "tenant-b" });
    await notFound(layoutArgs("rl-4", "de"));
  });

  test("draft and archived rows are ignored", async () => {
    await layout("rl-5", "tenant", "de", { status: "draft", content: "draft" });
    await layout("rl-5", "tenant", "en", { status: "archived", content: "archived" });
    await layout("rl-5", "system", "en", { content: "system-en" });
    expect(await resolved("rl-5", "de")).toBe("system-en");
  });

  describe("working", () => {
    const workingArgs = (slug: string) => ({ ...layoutArgs(slug, "de"), working: true });
    const working = async (slug: string) => (await api.resolveLayout(workingArgs(slug))).content;
    const openDraft = JSON.stringify({
      content: "open-draft",
      contentFormat: "html",
      variableSchema: "{}",
      meta: null,
      title: null,
      folder: null,
      parentTemplateId: null,
    });
    const layoutWithOpenDraft = (slug: string, tenantId: string, scope: TemplateScope) =>
      seedRowViaEventStore(stack.db, templateResourcesTable, {
        tenantId,
        slug,
        kind: "mail-layout",
        locale: "de",
        scope,
        status: "active",
        content: "active-content",
        contentFormat: "html",
        variableSchema: "{}",
        linkedResources: "{}",
        draft: openDraft,
      });

    test("a tenant layout that exists only as a draft is found, but not without working", async () => {
      await layout("rlw-1", "tenant", "de", { status: "draft", content: "draft-only" });
      expect(await working("rlw-1")).toBe("draft-only");
      await notFound(layoutArgs("rlw-1", "de"));
    });

    test("an open draft over an active row wins with working and not without", async () => {
      await layoutWithOpenDraft("rlw-2", TENANT_A, "tenant");
      expect(await working("rlw-2")).toBe("open-draft");
      expect(await resolved("rlw-2", "de")).toBe("active-content");
    });

    test("archived rows never count", async () => {
      await layout("rlw-3", "tenant", "de", { status: "archived", content: "archived" });
      await notFound(workingArgs("rlw-3"));
    });

    test("a system layout resolves to its active content, never to its open draft", async () => {
      await layoutWithOpenDraft("rlw-4", SYSTEM_TENANT_ID, "system");
      expect(await working("rlw-4")).toBe("active-content");
    });

    test("a system draft row is not found even with working", async () => {
      await layout("rlw-5", "system", "de", { status: "draft", content: "system-draft" });
      await notFound(workingArgs("rlw-5"));
    });
  });

  test("among several other locales the choice is stable: highest version, then locale order", async () => {
    await layout("rl-6", "tenant", "fr", { content: "tenant-fr" });
    await layout("rl-6", "tenant", "es", { content: "tenant-es" });
    expect(await resolved("rl-6", "de")).toBe("tenant-es");
  });

  test("throws TemplateNotFoundError when no scope has an active layout", async () => {
    await notFound(layoutArgs("rl-none", "de"));
  });
});
