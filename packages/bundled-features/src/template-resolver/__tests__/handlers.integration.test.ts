import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createTemplateResolverFeature } from "../feature.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

const TENANT_EDITABLE = tenantEditableTemplates(
  ["mail", "ai-prompt"],
  [
    "test-slug",
    "system-new",
    "system-idem",
    "tenant-blocked",
    "user-blocked",
    "tenant-own",
    "tenant-default-draft",
    "tenant-explicit-active",
    "system-override",
    "denied-system-override",
    "denied-override",
    "user-denied",
    "publish-test",
    "isolation-publish",
    "archive-test",
    "isolation-archive",
    "find-own",
    "find-isolation",
    "find-system",
    "list-system-1",
    "list-tenant-1",
    "list-system-2",
    "list-tenant-2",
    "sysown-system",
    "sysown-own",
    "sysown-tenant-a",
    "syscross-system",
    "syscross-own",
    "syscross-tenant-b",
    "list-iso",
    "filter-draft",
    "filter-active",
  ],
);

const systemAdmin = TestUsers.systemAdmin;
// Explicit, distinct tenantIds — createTestUser defaults to
// TestUsers.admin.tenantId (all users would otherwise share one tenant).
// Each test user therefore uses a separate tenant to test tenant isolation.
const tenantA_Admin = createTestUser({
  id: 2,
  roles: ["TenantAdmin"],
  tenantId: testTenantId(10),
});
const tenantB_Admin = createTestUser({
  id: 3,
  roles: ["TenantAdmin"],
  tenantId: testTenantId(20),
});
const normalUser = createTestUser({ id: 4, tenantId: testTenantId(10) });

const feature = createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE });

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

const basePayload = {
  slug: "test-slug",
  kind: "ai-prompt" as const,
  locale: "de",
  content: "Hello {{variables.name}}",
  contentFormat: "markdown" as const,
  variableSchema: { name: { type: "string" } },
  linkedResources: {},
};

type Saved = { id: string; slug: string; isNew: boolean };

const template = (slug: string, overrides: object = {}) => ({ ...basePayload, slug, ...overrides });
const upsertSystem = (slug: string, overrides: object = {}) =>
  stack.http.writeOk<Saved>(
    TemplateResolverHandlers.upsertSystem,
    template(slug, overrides),
    systemAdmin,
  );
const upsertTenant = (slug: string, overrides: object = {}, user = tenantA_Admin) =>
  stack.http.writeOk<Saved>(TemplateResolverHandlers.upsertTenant, template(slug, overrides), user);
const list = (filter: object, user = tenantA_Admin) =>
  stack.http.queryOk<{ slug: string; status: string }[]>(
    TemplateResolverQueries.list,
    { kind: "ai-prompt", ...filter },
    user,
  );
const listSlugs = async (filter: object, user = tenantA_Admin) =>
  (await list(filter, user)).map((r) => r.slug);
const findById = (id: string, user = tenantA_Admin) =>
  stack.http.queryOk<Record<string, unknown> | null>(
    TemplateResolverQueries.findById,
    { id },
    user,
  );

// No audit-trail test here: stack.events.postSave is not populated in this test stack; the
// resolver and handler tests only prove indirectly that the executor wrote to the database.
describe("template-resolver :: upsertSystem", () => {
  test("SystemAdmin can create a system template", async () => {
    expect(await upsertSystem("system-new")).toMatchObject({ slug: "system-new", isNew: true });
  });

  test("idempotent — zweiter Call updated existing System-Template", async () => {
    await upsertSystem("system-idem", { content: "v1" });
    const result = await upsertSystem("system-idem", { content: "v2" });
    expect(result).toMatchObject({ slug: "system-idem", isNew: false });
  });

  test.each<[string, string, typeof normalUser, string]>([
    ["TenantAdmin denied (access_denied)", "tenant-blocked", tenantA_Admin, "access_denied"],
    ["normal User denied", "user-blocked", normalUser, "access_denied"],
    ["invalid slug rejected", "Invalid Slug!", systemAdmin, "validation_error"],
  ])("%s", async (_name, slug, user, code) => {
    const err = await stack.http.writeErr(
      TemplateResolverHandlers.upsertSystem,
      template(slug),
      user,
    );
    expectErrorIncludes(err, code);
  });
});

describe("template-resolver :: upsertTenant", () => {
  test("TenantAdmin can create an override for their own tenant", async () => {
    expect(await upsertTenant("tenant-own")).toMatchObject({ slug: "tenant-own", isNew: true });
  });

  test("default-status is draft, explicit active also works", async () => {
    const statusOf = async (slug: string) =>
      (await list({ locale: "de", includeSystem: false })).find((r) => r.slug === slug)?.status;

    await upsertTenant("tenant-default-draft");
    expect(await statusOf("tenant-default-draft")).toBe("draft");

    await upsertTenant("tenant-explicit-active", { status: "active" });
    expect(await statusOf("tenant-explicit-active")).toBe("active");
  });

  test("SystemAdmin can write across tenants via tenantIdOverride", async () => {
    const result = await upsertTenant(
      "system-override",
      { tenantIdOverride: tenantA_Admin.tenantId },
      systemAdmin,
    );
    expect(result).toMatchObject({ slug: "system-override", isNew: true });

    const events = await selectMany<{ tenantId: string; createdBy: string }>(
      stack.db,
      eventsTable,
      { aggregateId: String(result.id) },
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.tenantId).toBe(tenantA_Admin.tenantId);
    expect(events[0]?.createdBy).toBe(systemAdmin.id);
  });

  test.each<[string, string, object, typeof normalUser]>([
    [
      "SystemAdmin override for SYSTEM_TENANT_ID → access_denied (use upsertSystem)",
      "denied-system-override",
      { tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    ],
    [
      "TenantAdmin-Override-Versuch → access_denied",
      "denied-override",
      { tenantIdOverride: tenantB_Admin.tenantId },
      tenantA_Admin,
    ],
    ["normal User denied", "user-denied", {}, normalUser],
  ])("%s", async (_name, slug, overrides, user) => {
    const err = await stack.http.writeErr(
      TemplateResolverHandlers.upsertTenant,
      template(slug, overrides),
      user,
    );
    expectErrorIncludes(err, "access_denied");
  });
});

// Cross-tenant publish/archive/findById for SystemAdmin is not implemented: ctx.db is
// tenant-scoped and it would need `tenantIdOverride` in the schema, as in upsertTenant.
describe("template-resolver :: publish + archive", () => {
  test.each<[string, string, string, object, string]>([
    [
      "publish sets status to active",
      TemplateResolverHandlers.publish,
      "publish-test",
      { status: "draft" },
      "active",
    ],
    [
      "archive sets status to archived",
      TemplateResolverHandlers.archive,
      "archive-test",
      { status: "active" },
      "archived",
    ],
  ])("%s", async (_name, handler, slug, initial, status) => {
    const created = await upsertTenant(slug, initial);
    const result = await stack.http.writeOk(handler, { id: created.id }, tenantA_Admin);
    expect(result).toMatchObject({ status });
  });

  test.each<[string, string, string]>([
    [
      "publish: TenantA cannot publish TenantB's Template (refused)",
      TemplateResolverHandlers.publish,
      "isolation-publish",
    ],
    [
      "archive: tenant isolation (refused for foreign tenant)",
      TemplateResolverHandlers.archive,
      "isolation-archive",
    ],
  ])("%s", async (_name, handler, slug) => {
    const created = await upsertTenant(slug);
    const err = await stack.http.writeErr(handler, { id: created.id }, tenantB_Admin);
    expectErrorIncludes(err, "access_denied");
  });

  test("publish: non-existent ID → refused like a locked template", async () => {
    const err = await stack.http.writeErr(
      TemplateResolverHandlers.publish,
      { id: "00000000-0000-4000-8000-000000000999" },
      tenantA_Admin,
    );
    expectErrorIncludes(err, "access_denied");
  });
});

describe("template-resolver :: findById query", () => {
  test("findet eigenes Template", async () => {
    const created = await upsertTenant("find-own");
    expect(await findById(created.id)).toMatchObject({ slug: "find-own", scope: "tenant" });
  });

  test("returns null for a foreign tenant", async () => {
    const created = await upsertTenant("find-isolation");
    expect(await findById(created.id, tenantB_Admin)).toBeNull();
  });

  test("System Templates are visible to all authenticated users", async () => {
    const created = await upsertSystem("find-system");
    expect(await findById(created.id)).toMatchObject({
      slug: "find-system",
      scope: "system",
      tenantId: SYSTEM_TENANT_ID,
    });
  });
});

describe("template-resolver :: list query", () => {
  test("includeSystem=true shows own + system templates", async () => {
    await upsertSystem("list-system-1", { locale: "de" });
    await upsertTenant("list-tenant-1", { locale: "de" });
    const slugs = await listSlugs({ locale: "de", includeSystem: true });
    expect(slugs).toContain("list-system-1");
    expect(slugs).toContain("list-tenant-1");
  });

  test("includeSystem=false shows only their own tenant", async () => {
    await upsertSystem("list-system-2", { locale: "tr" });
    await upsertTenant("list-tenant-2", { locale: "tr" });
    const slugs = await listSlugs({ locale: "tr", includeSystem: false });
    expect(slugs).toContain("list-tenant-2");
    expect(slugs).not.toContain("list-system-2");
  });

  // TenantDb limits SystemAdmin's list to [own, SYSTEM]; TestUsers.systemAdmin belongs to
  // testTenantId(1), not the system tenant.
  test("SystemAdmin + includeSystem=false → only their own tenant, neither System nor foreign-tenant Templates", async () => {
    await upsertSystem("sysown-system", { locale: "pl" });
    await upsertTenant("sysown-own", { locale: "pl" }, systemAdmin);
    await upsertTenant("sysown-tenant-a", { locale: "pl" });
    const slugs = await listSlugs({ locale: "pl", includeSystem: false }, systemAdmin);
    expect(slugs).toContain("sysown-own");
    expect(slugs).not.toContain("sysown-system");
    expect(slugs).not.toContain("sysown-tenant-a");
  });

  test("SystemAdmin + includeSystem=true → own and System Templates, foreign tenant remains invisible", async () => {
    await upsertSystem("syscross-system", { locale: "nl" });
    await upsertTenant("syscross-own", { locale: "nl" }, systemAdmin);
    await upsertTenant("syscross-tenant-b", { locale: "nl" }, tenantB_Admin);
    const slugs = await listSlugs({ locale: "nl", includeSystem: true }, systemAdmin);
    expect(slugs).toContain("syscross-system");
    expect(slugs).toContain("syscross-own");
    expect(slugs).not.toContain("syscross-tenant-b");
  });

  test("tenant isolation: TenantA's templates are not visible to TenantB", async () => {
    await upsertTenant("list-iso", { locale: "fr" });
    const slugs = await listSlugs({ locale: "fr", includeSystem: false }, tenantB_Admin);
    expect(slugs).not.toContain("list-iso");
  });

  test("status-Filter funktioniert", async () => {
    const draft = await upsertTenant("filter-draft", { locale: "es", status: "draft" });
    await upsertTenant("filter-active", { locale: "es", status: "active" });
    const drafts = await listSlugs({ locale: "es", status: "draft", includeSystem: false });
    expect(drafts).toContain("filter-draft");
    expect(drafts).not.toContain("filter-active");

    expect(draft.id).toBeTruthy();
  });
});
