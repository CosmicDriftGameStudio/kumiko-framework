import { describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { TemplateNotFoundError } from "../api.ts";
import {
  LOCKED,
  mail,
  mailerFeature,
  NOT_FOUND,
  pdf,
  type SavedTemplate,
  templateSuite,
} from "./template-stage.ts";

const HELLO = "lifecycle-mailer:notify:hello";
const PLAIN = "lifecycle-mailer:notify:plain";
const BRANDED = "lifecycle-mailer:notify:branded";
const BARE = "lifecycle-mailer:notify:bare";
const NAME = '<span data-variable="name"></span>';

const mailer = mailerFeature("lifecycle-mailer", {
  hello: {
    variables: { name: templateVariable.text({ required: true }) },
    template: { de: { body: `<p>Hi ${NAME}</p>` } },
    meta: { de: { subject: "Hallo {{name}}", layoutSlug: "fancy" } },
  },
  plain: { template: { de: { body: "<p>Plain</p>" } }, meta: { de: { subject: "Plain" } } },
  branded: {
    template: { de: { body: "<p>Branded</p>" } },
    meta: { de: { subject: "Branded", layoutSlug: "fancy" } },
  },
  // No code template: the email channel never renders it through the resolver.
  bare: {},
});

const { as, system, freshSlug, stack } = templateSuite({
  features: [mailer],
  openSlugs: [HELLO, PLAIN, BRANDED],
});

const prompt = (slug: string, overrides: object = {}) => ({
  ...mail(slug),
  kind: "ai-prompt",
  meta: undefined,
  content: "Hello {{variables.name}}",
  contentFormat: "markdown",
  variableSchema: { name: { type: "string" } },
  ...overrides,
});

// stack.events.postSave stays empty in this stack, so no case here reads the audit trail.
describe("upsert", () => {
  test("a system template is created once and updated by the next save", async () => {
    const slug = freshSlug();
    const saved = await system.saveSystem(prompt(slug, { content: "v1" }));
    expect(saved).toMatchObject({ slug, isNew: true });
    const again = await system.saveSystem(prompt(slug, { content: "v2" }));
    expect(again).toMatchObject({ slug, isNew: false });
  });

  test("a tenant's own template starts as a draft unless it is saved as active", async () => {
    const admin = as();
    const [draft, active] = [freshSlug(), freshSlug()];
    expect(await admin.save(prompt(draft))).toMatchObject({ slug: draft, isNew: true });
    await admin.save(prompt(active, { status: "active" }));

    const rows = await admin.call<SavedTemplate[]>("list", { locale: "de", includeSystem: false });
    expect(rows.map(({ slug, status }) => ({ slug, status }))).toEqual([
      { slug: draft, status: "draft" },
      { slug: active, status: "active" },
    ]);
  });

  test("a SystemAdmin writes into another tenant with tenantIdOverride", async () => {
    const { tenantId } = userOfNewTenant();
    const slug = freshSlug();
    const saved = await system.save(prompt(slug, { tenantIdOverride: tenantId }));
    expect(saved).toMatchObject({ slug, isNew: true });
    expect(await storedEvents(stack.db, { aggregateId: saved.id })).toMatchObject([
      { tenantId, createdBy: system.user.id },
    ]);
  });

  test.each([
    ["upsertSystem as TenantAdmin", as(), "upsertSystem", {}, "403 access_denied"],
    [
      "upsertSystem as User",
      as(userOfNewTenant(["User"])),
      "upsertSystem",
      {},
      "403 access_denied",
    ],
    [
      "upsertSystem, bad slug",
      system,
      "upsertSystem",
      { slug: "Invalid Slug!" },
      "400 validation_error slug:invalid_format",
    ],
    [
      "upsertTenant into the system tenant",
      system,
      "upsertTenant",
      { tenantIdOverride: SYSTEM_TENANT_ID },
      "403 access_denied system_tenant_override_not_allowed_use_upsert_system",
    ],
    [
      "upsertTenant into a foreign tenant as TenantAdmin",
      as(),
      "upsertTenant",
      { tenantIdOverride: userOfNewTenant().tenantId },
      "403 access_denied tenant_override_requires_system_admin",
    ],
    [
      "upsertTenant as User",
      as(userOfNewTenant(["User"])),
      "upsertTenant",
      {},
      "403 access_denied",
    ],
  ] as const)("refused: %s", async (_name, actor, handler, overrides, refusal) => {
    expect(await actor.refusal(handler, prompt(freshSlug(), overrides))).toBe(refusal);
  });

  test("a PDF template keeps its page settings", async () => {
    const meta = {
      pageFormat: "Letter",
      margins: { top: 20, left: 15.5 },
      fileName: "Rechnung-{{invoiceNumber}}.pdf",
      metadata: { title: "Rechnung", author: "ACME" },
    };
    const { id } = await system.saveSystem(pdf(freshSlug(), { meta }));
    expect(JSON.parse((await system.find(id))?.meta ?? "null")).toEqual(meta);
  });

  test("bad page settings are reported per field", async () => {
    const meta = { pageFormat: "A5", fileName: "../x.pdf", margins: { top: 101 }, extra: 1 };
    expect(await system.refusal("upsertSystem", pdf(freshSlug(), { meta }))).toBe(
      "400 validation_error meta.pageFormat:invalid_meta meta.margins.top:invalid_meta " +
        "meta.fileName:invalid_meta meta:invalid_meta",
    );
  });
});

// A SystemAdmin cannot publish, archive or read across tenants: ctx.db is tenant-scoped, it would
// need `tenantIdOverride` in the schema as in upsertTenant.
describe("publish and archive", () => {
  test.each([
    ["publish", "draft", "active"],
    ["archive", "active", "archived"],
  ] as const)("%s turns %s into %s", async (handler, before, after) => {
    const admin = as();
    const { id } = await admin.save(prompt(freshSlug(), { status: before }));
    expect(await admin.call(handler, { id })).toMatchObject({ status: after });
  });

  test("a foreign, a system and an unknown template are refused alike", async () => {
    const { id } = await as().save(prompt(freshSlug()));
    const other = as();
    expect(await other.refusal("publish", { id })).toBe(LOCKED);
    expect(await other.refusal("archive", { id })).toBe(LOCKED);
    const unknown = { id: "00000000-0000-4000-8000-000000000999" };
    expect(await other.refusal("publish", unknown)).toBe(LOCKED);

    const systemRow = await system.saveSystem(mail(freshSlug()));
    expect(await other.refusal("archive", { id: systemRow.id })).toBe(LOCKED);
    expect(await system.find(systemRow.id)).toMatchObject({ status: "active" });
  });

  test("an archived system template is no longer served until it is published again", async () => {
    const slug = freshSlug();
    const { id } = await system.saveSystem(mail(slug));
    const tenant = as();
    expect(await tenant.refusal("archiveSystem", { id })).toBe("403 access_denied");
    expect(await tenant.refusal("publishSystem", { id })).toBe("403 access_denied");
    expect((await tenant.served(slug)).id).toBe(id);

    await system.call("archiveSystem", { id });
    expect(await system.find(id)).toMatchObject({ status: "archived" });
    await expect(tenant.served(slug)).rejects.toBeInstanceOf(TemplateNotFoundError);

    await system.call("publishSystem", { id });
    expect((await tenant.served(slug)).id).toBe(id);
  });

  test("the system handlers do not find a tenant's template", async () => {
    const admin = as();
    const { id } = await admin.save(mail(freshSlug()));
    expect(await system.refusal("archiveSystem", { id })).toBe(NOT_FOUND);
    expect(await system.refusal("publishSystem", { id })).toBe(NOT_FOUND);
    expect(await admin.find(id)).toMatchObject({ status: "draft" });
  });

  test("a mail with its required placeholder passes the gate of publishSystem", async () => {
    const { id } = await system.saveSystem(
      mail(HELLO, { content: `<p>Hi ${NAME}</p>`, meta: { subject: "Hallo {{name}}" } }),
    );
    await system.call("archiveSystem", { id });
    await system.call("publishSystem", { id });
    expect(await system.find(id)).toMatchObject({ status: "active" });
  });
});

describe("findById and list", () => {
  test("a template is found in its own tenant only, a system template everywhere", async () => {
    const admin = as();
    const [own, shared] = [freshSlug(), freshSlug()];
    const { id } = await admin.save(prompt(own));
    expect(await admin.find(id)).toMatchObject({ slug: own, scope: "tenant" });
    expect(await as().find(id)).toBeNull();

    const systemRow = await system.saveSystem(prompt(shared));
    expect(await admin.find(systemRow.id)).toMatchObject({
      slug: shared,
      scope: "system",
      tenantId: SYSTEM_TENANT_ID,
    });
  });

  // TestUsers.systemAdmin belongs to testTenantId(1), not to the system tenant.
  test.each([
    ["TenantAdmin", as()],
    ["SystemAdmin", system],
  ])("a %s lists the own tenant and on request the system", async (_role, actor) => {
    const [own, shared, foreign] = [freshSlug(), freshSlug(), freshSlug()];
    await actor.save(prompt(own, { locale: "pl" }));
    await as().save(prompt(foreign, { locale: "pl" }));
    await system.saveSystem(prompt(shared, { locale: "pl" }));
    const slugs = async (includeSystem: boolean) => {
      const filter = { kind: "ai-prompt", locale: "pl", includeSystem };
      return (await actor.call<SavedTemplate[]>("list", filter)).map(({ slug }) => slug);
    };
    expect(await slugs(false)).toEqual([own]);
    const all = await slugs(true);
    expect(all).toEqual(expect.arrayContaining([own, shared]));
    expect(all).not.toContain(foreign);
  });

  test("the list filters by status", async () => {
    const admin = as();
    const draft = freshSlug();
    await admin.save(prompt(draft, { status: "draft" }));
    await admin.save(prompt(freshSlug(), { status: "active" }));
    const filter = { kind: "ai-prompt", locale: "de", status: "draft", includeSystem: false };
    const drafts = await admin.call<SavedTemplate[]>("list", filter);
    expect(drafts.map(({ slug }) => slug)).toEqual([draft]);
  });
});

describe("usage", () => {
  type Usage = { usedBy: { qualifiedName: string; role: string; [key: string]: unknown }[] };
  const usedBy = async (actor: ReturnType<typeof as>, slug: string, kind: string) =>
    (await actor.call<Usage>("usage", { slug, kind })).usedBy;
  const layoutUsers = async (actor: ReturnType<typeof as>, slug: string) =>
    (await usedBy(actor, slug, "mail-layout")).map(
      ({ qualifiedName, role }) => `${qualifiedName} ${role}`,
    );

  test("a mail template names its notification, other kinds and codeless mails none", async () => {
    expect(await usedBy(as(), HELLO, "mail")).toEqual([
      {
        qualifiedName: HELLO,
        feature: "lifecycle-mailer",
        notification: "hello",
        trigger: "lifecycle-mailer:write:create",
        role: "template",
        tenantTransport: false,
      },
    ]);
    expect(await usedBy(as(), BARE, "mail")).toEqual([]);
    expect(await usedBy(as(), HELLO, "document-pdf")).toEqual([]);
  });

  test("an override with another layout moves its notification for that tenant only", async () => {
    // The stored system template names no layout, which wins over the layoutSlug in the code.
    await system.saveSystem(mail(HELLO, { content: `<p>${NAME}</p>` }));
    const [admin, other] = [as(), as()];
    expect(await layoutUsers(admin, "default")).toEqual([`${HELLO} layout`, `${PLAIN} layout`]);
    expect(await layoutUsers(admin, "fancy")).toEqual([`${BRANDED} layout`]);

    const meta = { subject: "Eigen", layoutSlug: "tenant-fancy" };
    await admin.save(mail(BRANDED, { meta }));
    expect(await layoutUsers(admin, "tenant-fancy")).toEqual([`${BRANDED} layout`]);
    expect(await layoutUsers(admin, "fancy")).toEqual([]);
    expect(await layoutUsers(other, "tenant-fancy")).toEqual([]);
    expect(await layoutUsers(other, "fancy")).toEqual([`${BRANDED} layout`]);
  });
});

describe("override and system template", () => {
  const override = async (overrides: object = {}, systemOverrides: object = {}) => {
    const admin = as();
    const slug = freshSlug();
    const shared = await system.saveSystem(mail(slug, { ...systemOverrides }));
    const own = await admin.save(mail(slug, { content: "<p>Eigen</p>", ...overrides }));
    return { admin, slug, shared, own };
  };

  test("overrides are counted per status, without a total if no tenant feature runs", async () => {
    const { slug } = await override({ status: "active" });
    await as().save(mail(slug));
    const counts = await system.call("tenantOverrides", { slug, kind: "mail" });
    expect(counts).toMatchObject({ activeOverrides: 1, draftOverrides: 1, totalTenants: null });
  });

  test("the diff shows the changed paragraph and the changed subject", async () => {
    const { admin, shared, own } = await override(
      { content: "<p>Hi</p><p>Neu</p>", meta: { subject: "Servus" } },
      { content: "<p>Hi</p><p>Alt</p>", meta: { subject: "Hallo" } },
    );
    expect(await admin.call<object>("diffToSystem", { id: own.id })).toMatchObject({
      identical: false,
      tenant: { templateId: own.id, contentFormat: "html" },
      system: { templateId: shared.id, contentFormat: "html" },
      blocks: [
        { change: "same" },
        { change: "removed", content: expect.stringContaining("Alt") },
        { change: "added", content: expect.stringContaining("Neu") },
      ],
      meta: [{ key: "subject", tenant: "Servus", system: "Hallo" }],
    });
  });

  test("an override with the system text is identical", async () => {
    const { admin, own } = await override({ content: "<p>Hallo</p>" });
    const diff = await admin.call<object>("diffToSystem", { id: own.id });
    expect(diff).toMatchObject({ identical: true, meta: [] });
  });

  test("there is no diff for a system row or a foreign row", async () => {
    const { shared, own } = await override();
    expect(await as().refusal("diffToSystem", { id: shared.id })).toBe(NOT_FOUND);
    expect(await as().refusal("diffToSystem", { id: own.id })).toBe(NOT_FOUND);
  });

  test("a reset archives the override and serves the system text again", async () => {
    const { admin, slug, shared, own } = await override({ status: "active" });
    expect((await admin.served(slug)).id).toBe(own.id);
    const reset = await admin.call<object>("resetToSystem", { id: own.id });
    expect(reset).toEqual({ id: own.id, status: "archived", systemTemplateId: shared.id });
    expect((await admin.served(slug)).id).toBe(shared.id);
    expect(await admin.call("resetToSystem", { id: own.id })).toMatchObject({ status: "archived" });
    expect(await admin.refusal("resetToSystem", { id: shared.id })).toBe(LOCKED);
  });

  test("without an active system template there is neither a diff nor a reset", async () => {
    const { admin, shared, own } = await override({ status: "active" });
    expect(await admin.call<object>("diffToSystem", { id: own.id })).toHaveProperty("identical");
    await system.call("archiveSystem", { id: shared.id });
    expect(await admin.refusal("diffToSystem", { id: own.id })).toBe(NOT_FOUND);
    expect(await admin.refusal("resetToSystem", { id: own.id })).toBe(
      "400 validation_error id:no_system_template",
    );

    const orphan = await admin.save(mail(freshSlug(), { status: "active" }));
    expect(await admin.refusal("resetToSystem", { id: orphan.id })).toBe(
      "400 validation_error id:no_system_template",
    );
  });
});
