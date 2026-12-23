import { beforeAll, describe, expect, test } from "bun:test";
import {
  defineFeature,
  type SessionUser,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createTemplateResolverApi, TemplateNotFoundError } from "../api.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

const TENANT_EDITABLE = tenantEditableTemplates(
  ["mail", "document-pdf", "mail-layout"],
  [
    "invoice-pdf",
    "invoice-pdf-bad",
    "guard-system-row",
    "lifecycle-system-row",
    "lifecycle-tenant-row",
    "default",
    "layout",
    "fancy",
    "tenant-fancy",
    "overrides-no-tenant-feature",
    "diff-foreign",
    "reset-target",
    "reset-orphan",
    "lifecycle-mailer:notify:bare",
    "lifecycle-mailer:notify:branded",
    "lifecycle-mailer:notify:hello",
    "lifecycle-mailer:notify:plain",
    "lifecycle-archived-system",
  ],
);

const MAIL_SLUG = "lifecycle-mailer:notify:hello";
const PLAIN_SLUG = "lifecycle-mailer:notify:plain";
const BRANDED_SLUG = "lifecycle-mailer:notify:branded";
const BARE_SLUG = "lifecycle-mailer:notify:bare";

const mailer = defineFeature("lifecycle-mailer", (r) => {
  r.writeHandler({
    name: "create",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.notification({
    name: "hello",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
    variables: { name: templateVariable.text({ required: true }) },
    template: { de: { body: '<p>Hi <span data-variable="name"></span></p>' } },
    meta: { de: { subject: "Hallo {{name}}", layoutSlug: "fancy" } },
  });
  r.notification({
    name: "plain",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
    template: { de: { body: "<p>Plain</p>" } },
    meta: { de: { subject: "Plain" } },
  });
  r.notification({
    name: "branded",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
    template: { de: { body: "<p>Branded</p>" } },
    meta: { de: { subject: "Branded", layoutSlug: "fancy" } },
  });
  // No code template: the email channel never renders it through the resolver.
  r.notification({
    name: "bare",
    trigger: { on: "create" },
    recipient: () => null,
    data: () => ({}),
  });
});

const systemAdmin = TestUsers.systemAdmin;
const tenantAdmin = createTestUser({ id: 2, roles: ["TenantAdmin"], tenantId: testTenantId(10) });
const otherTenantAdmin = createTestUser({
  id: 3,
  roles: ["TenantAdmin"],
  tenantId: testTenantId(20),
});

const stack = setupTestStackForSuite(() => ({
  features: [createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE }), mailer],
}));

function plainMailPayload(slug: string, extra: Record<string, unknown> = {}) {
  return {
    slug,
    kind: "mail" as const,
    meta: { subject: "Hallo" },
    locale: "de",
    content: "<p>Hallo</p>",
    contentFormat: "html" as const,
    variableSchema: {},
    linkedResources: {},
    ...extra,
  };
}

function mailPayload(content: string, subject: string) {
  return {
    slug: MAIL_SLUG,
    kind: "mail" as const,
    locale: "de",
    content,
    contentFormat: "html" as const,
    meta: { subject },
    variableSchema: {},
    linkedResources: {},
  };
}

function pdfPayload(slug: string, extra: Record<string, unknown> = {}) {
  return {
    slug,
    kind: "document-pdf" as const,
    locale: "de",
    content: "<p>Rechnung</p>",
    contentFormat: "html" as const,
    variableSchema: {},
    linkedResources: {},
    ...extra,
  };
}

function resolve(tenantIndex: number, slug: string) {
  return createTemplateResolverApi(stack.db, stack.registry).resolveTemplate({
    tenantId: testTenantId(tenantIndex),
    slug,
    kind: "mail",
    locale: "de",
  });
}

type FoundRow = { id: string; status: string; version: number; meta: string | null };

function findById(id: string, user: SessionUser = systemAdmin) {
  return stack.http.queryOk<FoundRow>(TemplateResolverQueries.findById, { id }, user);
}

const upsertSystem = (payload: Record<string, unknown>) =>
  stack.http.writeOk<{ id: string }>(TemplateResolverHandlers.upsertSystem, payload, systemAdmin);
const upsertTenant = (payload: Record<string, unknown>, user: SessionUser = tenantAdmin) =>
  stack.http.writeOk<{ id: string }>(TemplateResolverHandlers.upsertTenant, payload, user);
const archiveSystem = (id: string) =>
  stack.http.writeOk(TemplateResolverHandlers.archiveSystem, { id }, systemAdmin);
const publishSystem = (id: string) =>
  stack.http.writeOk(TemplateResolverHandlers.publishSystem, { id }, systemAdmin);
const resetToSystem = <T = unknown>(id: string) =>
  stack.http.writeOk<T>(TemplateResolverHandlers.resetToSystem, { id }, tenantAdmin);
const resetErr = (id: string) =>
  stack.http.writeErr(TemplateResolverHandlers.resetToSystem, { id }, tenantAdmin);
const diffErr = (id: string) =>
  stack.http.queryErr(TemplateResolverQueries.diffToSystem, { id }, tenantAdmin);

describe("template-resolver :: PDF meta", () => {
  test("a document-pdf with valid meta is stored and read back", async () => {
    const meta = {
      pageFormat: "Letter",
      margins: { top: 20, left: 15.5 },
      fileName: "Rechnung-{{invoiceNumber}}.pdf",
      metadata: { title: "Rechnung", author: "ACME" },
    };
    const created = await upsertSystem(pdfPayload("invoice-pdf", { meta }));
    const row = await findById(created.id);
    expect(JSON.parse(row.meta ?? "null")).toEqual(meta);
  });

  test("invalid pdf meta is rejected with meta.* issues", async () => {
    const err = await stack.http.writeErr(
      TemplateResolverHandlers.upsertSystem,
      pdfPayload("invoice-pdf-bad", {
        meta: { pageFormat: "A5", fileName: "../x.pdf", margins: { top: 101 }, extra: 1 },
      }),
      systemAdmin,
    );
    expect(err.httpStatus).toBe(400);
    const fields = (err.details as { fields: Array<{ path: string; code: string }> }).fields;
    const paths = fields.map((field) => field.path);
    expect(paths).toContain("meta.pageFormat");
    expect(paths).toContain("meta.fileName");
    expect(paths).toContain("meta.margins.top");
    expect(fields.every((field) => field.code === "invalid_meta")).toBe(true);
  });
});

describe("template-resolver :: own-tenant status handlers", () => {
  test("a TenantAdmin cannot archive a system row through archive", async () => {
    const created = await upsertSystem(plainMailPayload("guard-system-row"));
    const err = await stack.http.writeErr(
      TemplateResolverHandlers.archive,
      { id: created.id },
      tenantAdmin,
    );
    expect(err.code).toBe("access_denied");
    expect((await findById(created.id)).status).toBe("active");
  });
});

describe("template-resolver :: archive-system / publish-system", () => {
  const slug = "lifecycle-system-row";
  const systemHandlers = [
    TemplateResolverHandlers.archiveSystem,
    TemplateResolverHandlers.publishSystem,
  ];
  let systemRowId: string;

  beforeAll(async () => {
    systemRowId = (await upsertSystem(plainMailPayload(slug))).id;
  });

  test("a TenantAdmin is denied on both handlers", async () => {
    for (const handler of systemHandlers) {
      const err = await stack.http.writeErr(handler, { id: systemRowId }, tenantAdmin);
      expect(err.httpStatus).toBe(403);
    }
  });

  test("archive-system makes the resolver fall through, publish-system serves it again", async () => {
    expect((await resolve(10, slug)).id).toBe(systemRowId);

    await archiveSystem(systemRowId);
    expect((await findById(systemRowId)).status).toBe("archived");
    await expect(resolve(10, slug)).rejects.toBeInstanceOf(TemplateNotFoundError);

    await publishSystem(systemRowId);
    expect((await resolve(10, slug)).id).toBe(systemRowId);
  });

  test("after archive-system, diff-to-system and reset-to-system both report no system template", async () => {
    const overrideSlug = "lifecycle-archived-system";
    const system = await upsertSystem(plainMailPayload(overrideSlug));
    const override = await upsertTenant(
      plainMailPayload(overrideSlug, { content: "<p>Eigener Text</p>" }),
    );
    await stack.http.queryOk(
      TemplateResolverQueries.diffToSystem,
      { id: override.id },
      tenantAdmin,
    );

    await archiveSystem(system.id);

    expect((await diffErr(override.id)).code).toBe("not_found");
    expect(JSON.stringify(await resetErr(override.id))).toContain("no_system_template");
  });

  test("a tenant row id is NotFound for the system handlers", async () => {
    const draft = await upsertTenant(plainMailPayload("lifecycle-tenant-row"));
    for (const handler of systemHandlers) {
      const err = await stack.http.writeErr(handler, { id: draft.id }, systemAdmin);
      expect(err.code).toBe("not_found");
    }
    expect((await findById(draft.id, tenantAdmin)).status).toBe("draft");
  });

  test("publish-system applies the mail gate", async () => {
    const created = await upsertSystem(
      mailPayload('<p>Hi <span data-variable="name"></span></p>', "Hallo {{name}}"),
    );
    await archiveSystem(created.id);
    await publishSystem(created.id);
    expect((await findById(created.id)).status).toBe("active");
  });
});

describe("template-resolver :: usage", () => {
  type Usage = {
    usedBy: Array<{
      qualifiedName: string;
      feature: string;
      notification: string;
      trigger: string;
      role: string;
      tenantTransport: boolean;
    }>;
  };

  const usageOf = async (slug: string, kind: string, user: SessionUser = tenantAdmin) =>
    (await stack.http.queryOk<Usage>(TemplateResolverQueries.usage, { slug, kind }, user)).usedBy;
  const layoutUsers = async (slug: string, user?: SessionUser) =>
    (await usageOf(slug, "mail-layout", user)).map((entry) => entry.qualifiedName);

  test("a mail slug lists the notification it belongs to", async () => {
    expect(await usageOf(MAIL_SLUG, "mail")).toEqual([
      {
        qualifiedName: MAIL_SLUG,
        feature: "lifecycle-mailer",
        notification: "hello",
        trigger: "lifecycle-mailer:write:create",
        role: "template",
        tenantTransport: false,
      },
    ]);
  });

  test("the default layout is used by notifications without a layoutSlug, a named one by its notification", async () => {
    // MAIL_SLUG has a stored system template without layoutSlug, which wins over its code meta.
    const byDefault = await usageOf("default", "mail-layout");
    expect(byDefault.map((entry) => [entry.qualifiedName, entry.role])).toEqual([
      [MAIL_SLUG, "layout"],
      [PLAIN_SLUG, "layout"],
    ]);
    expect(await layoutUsers("fancy")).toEqual([BRANDED_SLUG]);
  });

  test("a tenant override that names another layout moves the notification to that layout, for that tenant only", async () => {
    await upsertTenant(
      plainMailPayload(BRANDED_SLUG, {
        content: "<p>Eigen</p>",
        meta: { subject: "Eigen", layoutSlug: "tenant-fancy" },
      }),
    );

    expect(await layoutUsers("tenant-fancy", tenantAdmin)).toEqual([BRANDED_SLUG]);
    expect(await layoutUsers("fancy", tenantAdmin)).toEqual([]);
    expect(await layoutUsers("tenant-fancy", otherTenantAdmin)).toEqual([]);
    expect(await layoutUsers("fancy", otherTenantAdmin)).toEqual([BRANDED_SLUG]);
  });

  test.each([
    ["a mail slug without a code template has no usage", BARE_SLUG, "mail"],
    ["other kinds have no usage", MAIL_SLUG, "document-pdf"],
  ])("%s", async (_name, slug, kind) => {
    expect(await usageOf(slug, kind)).toEqual([]);
  });
});

describe("template-resolver :: tenant-overrides without the tenant feature", () => {
  test("counts overrides per tenant and reports no total", async () => {
    const slug = "overrides-no-tenant-feature";
    await upsertSystem(plainMailPayload(slug));
    await upsertTenant(plainMailPayload(slug, { status: "active" }));
    await upsertTenant(plainMailPayload(slug), otherTenantAdmin);
    const counts = await stack.http.queryOk(
      TemplateResolverQueries.tenantOverrides,
      { slug, kind: "mail" },
      systemAdmin,
    );
    expect(counts).toMatchObject({ activeOverrides: 1, draftOverrides: 1, totalTenants: null });
  });
});

describe("template-resolver :: diff-to-system", () => {
  type Diff = {
    tenant: { templateId: string; templateVersion: number; contentFormat: string };
    system: { templateId: string; templateVersion: number; contentFormat: string };
    identical: boolean;
    blocks: Array<{ change: string; content: string }>;
    meta: Array<{ key: string; tenant: unknown; system: unknown }>;
  };
  const systemBody = '<p>Hi <span data-variable="name"></span></p><p>Alt</p>';
  let systemRowId: string;

  const diffOf = (id: string, user: SessionUser = tenantAdmin) =>
    stack.http.queryOk<Diff>(TemplateResolverQueries.diffToSystem, { id }, user);

  beforeAll(async () => {
    systemRowId = (await upsertSystem(mailPayload(systemBody, "Hallo {{name}}"))).id;
  });

  test("reports the changed paragraph and the changed subject", async () => {
    const draft = await upsertTenant(
      mailPayload('<p>Hi <span data-variable="name"></span></p><p>Neu</p>', "Servus {{name}}"),
    );
    const diff = await diffOf(draft.id);
    expect(diff.identical).toBe(false);
    expect(diff.tenant.contentFormat).toBe("html");
    expect(diff.system.contentFormat).toBe("html");
    expect(diff.tenant.templateId).toBe(draft.id);
    expect(diff.system.templateId).toBe(systemRowId);
    expect(diff.blocks.map((block) => block.change)).toEqual(["same", "removed", "added"]);
    expect(diff.blocks[1]?.content).toContain("Alt");
    expect(diff.blocks[2]?.content).toContain("Neu");
    expect(diff.meta).toEqual([
      { key: "subject", tenant: "Servus {{name}}", system: "Hallo {{name}}" },
    ]);
  });

  test("an identical override is reported as identical", async () => {
    const draft = await upsertTenant(mailPayload(systemBody, "Hallo {{name}}"), otherTenantAdmin);
    const diff = await diffOf(draft.id, otherTenantAdmin);
    expect(diff.identical).toBe(true);
    expect(diff.meta).toEqual([]);
  });

  test("a system row id and a foreign tenant row id are NotFound", async () => {
    expect((await diffErr(systemRowId)).code).toBe("not_found");
    const foreignDraft = await upsertTenant(plainMailPayload("diff-foreign"), otherTenantAdmin);
    expect((await diffErr(foreignDraft.id)).code).toBe("not_found");
  });
});

describe("template-resolver :: reset-to-system", () => {
  const slug = "reset-target";
  let systemRowId: string;

  beforeAll(async () => {
    systemRowId = (await upsertSystem(plainMailPayload(slug))).id;
  });

  test("archives the override so the resolver serves the system row again", async () => {
    const override = await upsertTenant(
      plainMailPayload(slug, { content: "<p>Eigener Text</p>", status: "active" }),
    );
    expect((await resolve(10, slug)).id).toBe(override.id);

    const result = await resetToSystem<{
      id: string;
      status: string;
      systemTemplateId: string;
    }>(override.id);
    expect(result).toEqual({ id: override.id, status: "archived", systemTemplateId: systemRowId });
    expect((await resolve(10, slug)).id).toBe(systemRowId);

    const again = await resetToSystem<{ status: string }>(override.id);
    expect(again.status).toBe("archived");
  });

  test("the system row id is refused like a locked template", async () => {
    expect((await resetErr(systemRowId)).code).toBe("access_denied");
  });

  test("an override without an active system counterpart is a validation error", async () => {
    const orphan = await upsertTenant(plainMailPayload("reset-orphan", { status: "active" }));
    const err = await resetErr(orphan.id);
    expect(err.httpStatus).toBe(400);
    expect((err.details as { fields: Array<{ code: string }> }).fields[0]?.code).toBe(
      "no_system_template",
    );
  });
});
