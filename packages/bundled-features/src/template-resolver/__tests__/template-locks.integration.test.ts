import { beforeAll, describe, expect, test } from "bun:test";
import { createAnonymousUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { TemplateNotFoundError } from "../api.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import type { OverviewResponse } from "../index.ts";
import {
  collectionHandlerName,
  collectionQueryName,
  type TemplateResolverHandlers,
} from "../web/qualified-names.ts";
import {
  bundle,
  LOCKED,
  layout,
  mail,
  mailerFeature,
  mailRenderer,
  NOT_FOUND,
  pdf,
  type SavedTemplate,
  says,
  templateSuite,
  textBlock,
} from "./template-stage.ts";

const OPEN = "policy:notify:open";
const CLOSED = "policy:notify:closed";
const UNKNOWN_ID = "00000000-0000-4000-8000-0000000000cc";
const FORBIDDEN = "403 access_denied";
const access = { roles: ["TenantAdmin"] };

/** Every write path a tenant has, aimed at one template. */
const WRITES: [
  keyof typeof TemplateResolverHandlers,
  (target: { slug: string; id: string }) => object,
][] = [
  ["upsertTenant", ({ slug }) => mail(slug)],
  ["publish", ({ id }) => ({ id })],
  ["archive", ({ id }) => ({ id })],
  ["discardDraft", ({ id }) => ({ id })],
  ["resetToSystem", ({ id }) => ({ id })],
  ["importBundle", ({ slug }) => ({ bundle: bundle(slug, "Hallo"), overwrite: true })],
  ["set", ({ slug }) => ({ slug, locale: "de", title: "Block", content: "x" })],
  ["copyLocale", ({ slug }) => ({ slug, kind: "mail", fromLocale: "de", toLocale: "en" })],
  [
    "patchDraft",
    ({ slug }) => ({
      slug,
      kind: "mail",
      locale: "de",
      base: { scope: "tenant", version: 1 },
      ops: [{ op: "setMeta", meta: { subject: "Neu" } }],
    }),
  ],
  ["resourceUpload", ({ id }) => ({ sourceFileRefId: UNKNOWN_ID, templateId: id, key: "logo" })],
  ["resourceRemove", ({ id }) => ({ templateId: id, key: "logo" })],
  [
    "resourceLinkPdf",
    ({ id }) => ({
      templateId: id,
      key: "invoice",
      templateSlug: "policy:pdf",
      fileName: "invoice.pdf",
    }),
  ],
  ["sendTest", ({ slug }) => ({ slug, locale: "de" })],
];

const welcome = (body: string) => ({
  template: { de: { body: `<p>${body}</p>` } },
  meta: { de: { subject: body } },
});
const slugsOf = ({ rows }: OverviewResponse) => rows.map((row) => row.slug);
const asPdf = { kind: "document-pdf" } as const;

describe("without tenantEditable", () => {
  const nav = { label: "x:nav.entries" };
  const LOCKED_USE = "locked-use:notify:welcome";
  const { as, system, seedRow, resolverApi } = templateSuite({
    openSlugs: "none",
    features: [mailerFeature("locked-use", { welcome: welcome("Willkommen") }), ...mailRenderer()],
    collections: [
      { id: "closed-prompts", kind: "ai-prompt", nav },
      { id: "open-prompts", kind: "ai-prompt", access, nav },
      { id: "reply-snippets", kind: "document-pdf", contentFormat: "document", access, nav },
      { id: "pages", kind: "text-block", access, nav },
    ],
  });
  const entry = { slug: "greeting", locale: "de", title: "Hallo", content: "x" };

  test.each(WRITES)("a TenantAdmin is refused: %s", async (handler, payloadOf) => {
    const admin = as();
    const override = { tenantIdOverride: admin.user.tenantId, status: "active" };
    const { id } = await system.save(mail(OPEN, override));
    expect(await admin.refusal(handler, payloadOf({ slug: OPEN, id }))).toBe(FORBIDDEN);
  });

  test.each([
    ["mail", mail],
    ["document-pdf", pdf],
  ] as const)("a SystemAdmin publishes, a stored %s override is not served", async (kind, make) => {
    const admin = as();
    const { id } = await system.saveSystem(make(CLOSED, { content: "<p>System</p>" }));
    await system.call("publishSystem", { id });
    const own = make(CLOSED, { content: "<p>Eigen</p>" });
    await system.save({ ...own, tenantIdOverride: admin.user.tenantId, status: "active" });
    expect((await admin.served(CLOSED, { kind })).content).toBe("<p>System</p>");
  });

  test("a collection without access is for the SystemAdmin only", async () => {
    const list = collectionQueryName("closed-prompts", "list");
    const set = collectionHandlerName("closed-prompts");
    expect(await as().refusal(list)).toBe(FORBIDDEN);
    expect(await as().refusal(set, entry)).toBe(FORBIDDEN);
    await system.call(set, entry);
    expect(await system.call(list)).toMatchObject({ blocks: [{ slug: "greeting" }] });
  });

  test("a collection with access lets a TenantAdmin set and list", async () => {
    const admin = as();
    await admin.call(collectionHandlerName("open-prompts"), entry);
    const listed = await admin.call(collectionQueryName("open-prompts", "list"));
    expect(listed).toMatchObject({ blocks: [{ slug: "greeting" }] });
  });

  test("a locked row leaks neither image keys nor layout choice nor an exact lookup", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const locked = mail(LOCKED_USE, {
      meta: { subject: "Eigen", layoutSlug: "promo" },
      linkedResources: { banner: UNKNOWN_ID },
    });
    await seedRow({ ...locked, tenantId });

    const { warnings } = await admin.call<{ warnings: { detail: string }[] }>("validate", {
      slug: LOCKED_USE,
      kind: "mail",
      contentFormat: "html",
      locale: "de",
      content: `<p>Hallo</p><img data-resource="banner" alt="Banner">`,
      meta: { subject: "Betreff" },
    });
    expect(warnings.map((warning) => warning.detail)).toContain("banner");

    const usage = async (slug: string) => {
      const payload = { slug, kind: "mail-layout" };
      const { usedBy } = await admin.call<{ usedBy: { qualifiedName: string }[] }>(
        "usage",
        payload,
      );
      return usedBy.map((user) => user.qualifiedName);
    };
    expect(await usage("promo")).toEqual([]);
    expect(await usage("default")).toContain(LOCKED_USE);

    const exact = { tenantId, slug: LOCKED_USE, kind: "mail", locale: "de" } as const;
    expect(await resolverApi().findExact(exact)).toBeNull();
  });

  test("document-blocks does not list the image keys of a locked row", async () => {
    const admin = as();
    const slug = "locked-doc";
    await system.saveSystem(pdf(slug, { status: "active" }));
    const linkedResources = { banner: UNKNOWN_ID };
    await seedRow({ ...pdf(slug, { linkedResources }), tenantId: admin.user.tenantId });
    expect((await admin.blocks({ slug, ...asPdf })).resourceKeys).not.toContain("banner");
  });

  describe("a collection does not open system templates", () => {
    const set = collectionHandlerName("reply-snippets");
    const snippet = (slug: string, content: string) => ({
      slug,
      locale: "de",
      title: "Eintrag",
      contentFormat: "html",
      content,
    });

    test("its set refuses the slug of a system template, a stored row is not served", async () => {
      const admin = as();
      const slug = "shadowed-pdf";
      await system.saveSystem(pdf(slug, { content: "<p>System</p>", status: "active" }));
      expect(await admin.refusal(set, snippet(slug, "<p>Tenant</p>"))).toBe(LOCKED);
      expect((await admin.served(slug, asPdf)).content).toBe("<p>System</p>");
      await seedRow({ ...pdf(slug, { content: "Tenant" }), tenantId: admin.user.tenantId });
      expect((await admin.served(slug, asPdf)).content).toBe("<p>System</p>");
    });

    test("a system template in another locale still keeps a row from shadowing it", async () => {
      const admin = as();
      const slug = "es-only-pdf";
      await seedRow({ ...pdf(slug, { locale: "es" }), tenantId: SYSTEM_TENANT_ID });
      await seedRow({ ...pdf(slug), tenantId: admin.user.tenantId });
      await expect(admin.served(slug, asPdf)).rejects.toThrow(TemplateNotFoundError);
    });

    test("an entry without a system template is delivered", async () => {
      const admin = as();
      await admin.call(set, snippet("free-snippet", "<p>Freier Eintrag</p>"));
      expect((await admin.served("free-snippet", asPdf)).content).toContain("Freier Eintrag");
    });

    test("a text block that shadows a system block is not served anonymously", async () => {
      const { tenantId } = userOfNewTenant();
      const block = (owner: string, slug: string, content: string) =>
        seedRow({ ...textBlock(slug, { title: slug, content }), tenantId: owner });
      await block(SYSTEM_TENANT_ID, "imprint", "System-Impressum");
      await block(tenantId, "imprint", "Tenant-Impressum");
      await block(tenantId, "about", "Ueber uns");

      const visitor = as(createAnonymousUser(tenantId));
      expect(await visitor.call("bySlug", { slug: "imprint", locale: "de" })).toBeNull();
      const about = await visitor.call("bySlug", { slug: "about", locale: "de" });
      expect(about.content).toBe("Ueber uns");
      const { blocks } = await visitor.call<{ blocks: { slug: string }[] }>("byTenant");
      expect(blocks.map((listed) => listed.slug)).toEqual(["about"]);
    });
  });
});

describe("with some templates unlocked", () => {
  const OPEN_BLOCK = "policy-block-open";
  const OPEN_PDF = "policy:pdf-open";
  const CLOSED_PDF = "policy:pdf-closed";
  const OPEN_LAYOUT = "policy-layout-open";
  const CLOSED_LAYOUT = "policy-layout-closed";
  const SYSTEM_ONLY = "account-so:notify:deletion-verification";
  const WELCOME = "account-so:notify:welcome";
  const SYSTEM_LAYOUT =
    "<mjml><mj-body><mj-section><mj-column><mj-text>system layout</mj-text>" +
    "<mj-raw>{{{content}}}</mj-raw></mj-column></mj-section></mj-body></mjml>";
  const TENANT_LAYOUT =
    "<div data-header><p>override layout</p></div><div data-content></div>" +
    "<div data-signature><p>Gruß</p></div><div data-footer><p>Impressum</p></div>";
  const { as, system } = templateSuite({
    tenantEditable: [
      { kind: "mail", slug: OPEN, access },
      { kind: "mail", slug: SYSTEM_ONLY, access },
      { kind: "mail", slug: WELCOME, access },
      { kind: "document-pdf", slug: OPEN_PDF, access },
      { kind: "mail-layout", slug: OPEN_LAYOUT, access },
      { kind: "text-block", slug: OPEN_BLOCK, access },
    ],
    files: { storageProvider: createInMemoryFileProvider() },
    features: [
      mailerFeature("account-so", {
        "deletion-verification": { systemOnly: true, ...welcome("Löschung bestätigen") },
        welcome: welcome("Willkommen"),
      }),
      ...mailRenderer(),
    ],
  });
  const active = { status: "active" };
  const block = { slug: OPEN_BLOCK, locale: "de", title: "Block", content: "x" };
  const templates = {
    [OPEN]: mail,
    [CLOSED]: mail,
    [SYSTEM_ONLY]: mail,
    [WELCOME]: mail,
    [OPEN_PDF]: pdf,
    [CLOSED_PDF]: pdf,
  };
  /** A TenantAdmin and the override a SystemAdmin stored in that tenant for the closed mail. */
  const adminWithLockedOverride = async () => {
    const admin = as();
    const override = says("Plattform", { ...active, tenantIdOverride: admin.user.tenantId });
    const { id } = await system.save(mail(CLOSED, override));
    return { admin, id };
  };

  beforeAll(async () => {
    for (const [slug, make] of Object.entries(templates)) {
      await system.saveSystem(make(slug, { content: "<p>System</p>", ...active }));
    }
    for (const slug of [OPEN_LAYOUT, CLOSED_LAYOUT]) {
      const mjml = { contentFormat: "mjml", content: SYSTEM_LAYOUT, locale: "en", ...active };
      await system.saveSystem(layout("mail-layout", slug, mjml));
    }
  });

  test("a TenantAdmin runs the full lifecycle on the unlocked slug", async () => {
    const admin = as();
    const { id } = await admin.save(mail(OPEN));
    await admin.call("publish", { id });
    const target = { slug: OPEN, kind: "mail" };
    await admin.patch(target, [{ op: "setMeta", meta: { subject: "Neu" } }]);
    await admin.save(mail(OPEN, { content: "<p>Entwurf</p>" }));
    await admin.call("discardDraft", { id });
    await admin.call("copyLocale", { ...target, fromLocale: "de", toLocale: "en" });
    const sourceFileRefId = await admin.uploadImage();
    await admin.call("resourceUpload", { sourceFileRefId, templateId: id, key: "logo" });
    await admin.call("resourceRemove", { templateId: id, key: "logo" });
    await admin.call("archive", { id });
    await admin.call("resetToSystem", { id });
    expect(await admin.find(id)).toMatchObject({ status: "archived" });
  });

  test.each(WRITES.filter(([handler]) => handler !== "set"))(
    "a TenantAdmin is refused on another slug of the kind: %s",
    async (handler, payloadOf) => {
      const { admin, id } = await adminWithLockedOverride();
      expect(await admin.refusal(handler, payloadOf({ slug: CLOSED, id }))).toBe(LOCKED);
    },
  );

  // The same answer as for a closed row, so a TenantAdmin cannot probe which ids exist.
  test.each([
    ["publish", { id: UNKNOWN_ID }],
    ["archive", { id: UNKNOWN_ID }],
    ["discardDraft", { id: UNKNOWN_ID }],
    ["resetToSystem", { id: UNKNOWN_ID }],
    ["resourceRemove", { templateId: UNKNOWN_ID, key: "logo" }],
  ])("an unknown id is locked for a TenantAdmin: %s", async (handler, payload) => {
    expect(await as().refusal(handler, payload)).toBe(LOCKED);
    expect(await system.refusal(handler, payload)).toBe(NOT_FOUND);
  });

  test("the unlocked slug's test mail passes the policy and stops at the channel", async () => {
    expect(await as().refusal("sendTest", { slug: OPEN, locale: "de" })).toBe(
      "422 unprocessable template_test_mail_no_channel",
    );
  });

  test("a refused bundle writes nothing", async () => {
    const { admin } = await adminWithLockedOverride();
    const before = await admin.call("list", { kind: "mail" });
    const payload = { bundle: bundle(CLOSED, "Salut", "mail", "fr"), overwrite: true };
    expect(await admin.refusal("importBundle", payload)).toBe(LOCKED);
    expect(await admin.call("list", { kind: "mail" })).toEqual(before);
  });

  test.each([
    ["another tenant", userOfNewTenant().tenantId],
    ["the system tenant", SYSTEM_TENANT_ID],
  ])("a TenantAdmin never writes into %s", async (_name, tenantIdOverride) => {
    const admin = as();
    const sourceFileRefId = await admin.uploadImage();
    const { id: templateId } = await admin.save(mail(OPEN));
    await admin.call("set", block);
    const upload = { sourceFileRefId, templateId, key: "logo", tenantIdOverride };
    expect([
      await admin.refusal("upsertTenant", mail(OPEN, { tenantIdOverride })),
      await admin.refusal("set", { ...block, tenantIdOverride }),
      await admin.refusal("resourceUpload", upload),
    ]).toEqual(Array(3).fill("403 access_denied tenant_override_requires_system_admin"));
  });

  test.each([
    [OPEN, "mail", "tenant"],
    [CLOSED, "mail", "system"],
    [OPEN_PDF, "document-pdf", "tenant"],
    [CLOSED_PDF, "document-pdf", "system"],
  ] as const)("the stored override of %s (%s) serves the %s version", async (slug, kind, scope) => {
    const admin = as();
    const override = { content: "<p>tenant</p>", tenantIdOverride: admin.user.tenantId, ...active };
    await system.save(templates[slug](slug, override));
    const content = scope === "tenant" ? "<p>tenant</p>" : "<p>System</p>";
    expect(await admin.served(slug, { kind })).toMatchObject({ scope, content });
  });

  test.each([
    [OPEN_LAYOUT, TENANT_LAYOUT],
    [CLOSED_LAYOUT, SYSTEM_LAYOUT],
  ])("of the stored override of %s the right layout is served", async (slug, content) => {
    const admin = as();
    const override = { content: TENANT_LAYOUT, locale: "en", ...active };
    const { tenantId: tenantIdOverride } = admin.user;
    await system.save(layout("mail-layout", slug, { ...override, tenantIdOverride }));
    expect((await admin.servedLayout(slug, { locale: "en" })).content).toBe(content);
  });

  test("find-by-id and list hide the locked override and refuse a plain user", async () => {
    const { admin, id } = await adminWithLockedOverride();
    expect(await admin.find(id)).toBeNull();
    const rows = await admin.call<SavedTemplate[]>("list", { kind: "mail" });
    expect(rows.map((row) => row.id)).not.toContain(id);
    const plain = as(colleagueOf(admin.user, ["User"]));
    expect(await plain.refusal("findById", { id })).toBe(FORBIDDEN);
    expect(await plain.refusal("list", { kind: "mail" })).toBe(FORBIDDEN);
  });

  test("the overview shows a TenantAdmin the unlocked templates, a SystemAdmin all", async () => {
    const own = slugsOf(await as().call<OverviewResponse>("overview"));
    expect(own.sort()).toEqual([WELCOME, OPEN_LAYOUT, OPEN, OPEN_PDF]);
    const all = slugsOf(await system.call<OverviewResponse>("overview"));
    expect(all).toEqual(expect.arrayContaining([...Object.keys(templates), CLOSED_LAYOUT]));
  });

  test("a SystemAdmin sees and resets a locked override of the own tenant", async () => {
    const admin = as(colleagueOf(system.user, ["TenantAdmin"]));
    await system.save(mail(OPEN, active));
    const { id } = await system.save(pdf(CLOSED_PDF, active));
    const rowOf = async (key: string) => {
      const { rows } = await system.call<OverviewResponse>("overview");
      return rows.find((row) => row.id === key);
    };
    const lockedRow = await rowOf(`document-pdf|${CLOSED_PDF}`);
    expect(lockedRow).toMatchObject({
      lockedOverride: true,
      origin: "system",
      lockedOverrideI18nKey: "templateResolver.overview.lockedOverride",
      lockedOverrideId: id,
      canResetLockedOverride: true,
    });
    expect(await rowOf(`mail|${OPEN}`)).toMatchObject({
      lockedOverride: false,
      origin: "tenant",
      lockedOverrideId: null,
      canResetLockedOverride: false,
    });
    const own = JSON.stringify(await admin.call("overview"));
    expect(own).toContain(`mail|${OPEN}`);
    expect(own).not.toContain(CLOSED_PDF);
    expect(own).not.toContain('lockedOverride":true');
    expect((await system.find(id))?.slug).toBe(CLOSED_PDF);
    expect(await admin.find(id)).toBeNull();

    await system.call("resetToSystem", { id: lockedRow?.lockedOverrideId });
    expect((await rowOf(`document-pdf|${CLOSED_PDF}`))?.lockedOverride).toBe(false);
  });

  test("without a system version the locked row offers no reset", async () => {
    await system.save(pdf("policy:orphan", active));
    const { rows } = await system.call<OverviewResponse>("overview");
    expect(rows.find((row) => row.slug === "policy:orphan")).toMatchObject({
      lockedOverride: true,
      lockedOverrideId: null,
      canResetLockedOverride: false,
    });
  });

  describe("a systemOnly notification stays with the system, even when it is unlocked", () => {
    const systemOnly = {
      httpStatus: 403,
      code: "access_denied",
      i18nKey: "templateResolver.errors.systemOnlyTemplate",
    };
    const exported = { slug: SYSTEM_ONLY, kind: "mail", scope: "system" };

    test("a TenantAdmin can neither open nor export it, a SystemAdmin can", async () => {
      const rows = await system.call<SavedTemplate[]>("list");
      const row = rows.find(({ slug, scope }) => slug === SYSTEM_ONLY && scope === "system");
      expect(row).toBeDefined();
      expect(await as().call("findById", { id: row?.id })).toBeNull();
      expect(await as().refusal("exportBundle", exported)).toBe(NOT_FOUND);
      expect((await system.call("exportBundle", exported)).slug).toBe(SYSTEM_ONLY);
    });

    test.each([
      ["upsertTenant", mail(SYSTEM_ONLY)],
      ["copyLocale", { slug: SYSTEM_ONLY, kind: "mail", fromLocale: "de", toLocale: "en" }],
      ["importBundle", { bundle: bundle(SYSTEM_ONLY, "Eigen"), overwrite: true }],
    ])("a TenantAdmin cannot override it: %s", async (handler, payload) => {
      expect(await as().error(handler, payload)).toMatchObject(systemOnly);
    });

    test("a SystemAdmin edits it but cannot push an override into a tenant", async () => {
      const { tenantId: tenantIdOverride } = userOfNewTenant();
      const refused = await system.error("upsertTenant", mail(SYSTEM_ONLY, { tenantIdOverride }));
      expect(refused).toMatchObject(systemOnly);
      await system.saveSystem(mail(SYSTEM_ONLY, { content: "<p>System neu</p>" }));
      await as().save(mail(WELCOME));
    });
  });
});

describe("the reads follow the roles of tenantEditable", () => {
  const { as, system } = templateSuite({
    tenantEditable: [{ kind: "mail", slug: OPEN, access: { roles: ["Editor"] } }],
  });
  const editor = as(userOfNewTenant(["Editor"]));

  beforeAll(async () => {
    for (const slug of [OPEN, CLOSED]) await system.saveSystem(mail(slug, { status: "active" }));
  });

  test("an opted-in role gets exactly the unlocked template and the test-mail status", async () => {
    const rows = await editor.call<SavedTemplate[]>("list", { kind: "mail" });
    expect(rows.map((row) => row.slug)).toContain(OPEN);
    expect(slugsOf(await editor.call<OverviewResponse>("overview"))).toEqual([OPEN]);
    const status = await editor.call<object>("sendTestStatus");
    expect(status).toEqual({ canSend: false, reason: "no_channel" });
  });

  test.each([
    ["User", "list", { kind: "mail" }],
    ["User", "findById", { id: UNKNOWN_ID }],
    ["TenantAdmin", "overview", {}],
    ["TenantAdmin", "sendTestStatus", {}],
  ])("the role %s is refused: %s", async (role, query, payload) => {
    expect(await as(userOfNewTenant([role])).refusal(query, payload)).toBe(FORBIDDEN);
  });
});

test.each([
  ["empty slug", [{ kind: "mail", slug: " ", access }]],
  ["no roles", [{ kind: "mail", slug: OPEN, access: { roles: [] } }]],
  [
    "twice",
    [
      { kind: "mail", slug: OPEN, access },
      { kind: "mail", slug: OPEN, access },
    ],
  ],
] as const)("the mount refuses a policy with %s", (message, tenantEditable) => {
  expect(() => createTemplateResolverFeature({ tenantEditable })).toThrow(message);
});
