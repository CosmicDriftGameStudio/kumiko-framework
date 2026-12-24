import { describe, expect, test } from "bun:test";
import {
  createEventStoreExecutor,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSelectField,
  type EntityDefinition,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import type { LayoutSourceResponse, OverviewResponse } from "../index.ts";
import { seedSystemTemplate, seedTextBlock } from "../seeding.ts";
import {
  type TemplateResourceRow,
  templateResourceEntity,
  templateResourcesTable,
} from "../table.ts";
import { TEMPLATE_KINDS } from "../web/constants.ts";
import { TemplateResolverQueries } from "../web/qualified-names.ts";
import {
  bundle,
  layout,
  mail,
  mailerFeature,
  mailRenderer,
  NOT_FOUND,
  pdf,
  type SavedTemplate,
  says,
  templateSuite,
} from "./template-stage.ts";

const GATED = "dd-mailer:notify:gated";
const PREVIEWED = "dd-mailer:notify:previewed";
const NO_DRAFT = "400 validation_error id:no_draft";
const NAME = '<p>Hi <span data-variable="name"></span></p>';

const mailer = mailerFeature("dd-mailer", {
  gated: { variables: { name: templateVariable.text({ required: true }) } },
  previewed: {},
});

const { stack, as, system, freshSlug, storedRow } = templateSuite({
  features: [...mailRenderer(), mailer],
  openSlugs: [GATED, PREVIEWED],
});

type Actor = ReturnType<typeof as>;

/** An active mail "Aktiv" with the open draft "Entwurf" beside it. */
async function mailWithDraft(slug = freshSlug()) {
  const admin = as();
  const { id } = await admin.save(mail(slug, says("Aktiv", { status: "active" })));
  const active = await admin.find(id);
  await admin.save(mail(slug, says("Entwurf")));
  return { admin, slug, id, activeVersion: active?.version ?? -1 };
}

const overviewRow = async (actor: Actor, slug: string) =>
  (await actor.call<OverviewResponse>("overview")).rows.find((row) => row.id === `mail|${slug}`);

const headed = (header: string) =>
  `<div data-header><p>${header}</p></div><div data-content></div>` +
  "<div data-signature><p>Gruss</p></div><div data-footer><p>Impressum</p></div>";

describe("a tenant's draft beside the active version", () => {
  test("the draft leaves the served version and the preview alone", async () => {
    const { admin, slug, id, activeVersion } = await mailWithDraft(PREVIEWED);
    expect((await admin.served(slug)).content).toBe("<p>Aktiv</p>");
    const request = { slug, kind: "mail", locale: "de" };
    const { html } = await admin.call<{ html: string }>("preview", request);
    expect(html).toContain("Aktiv");
    expect(html).not.toContain("Entwurf");
    expect(await admin.find(id)).toMatchObject({
      status: "draft",
      content: "<p>Entwurf</p>",
      version: activeVersion + 1,
      active: { version: activeVersion },
    });
    const row = await overviewRow(admin, slug);
    expect(row).toMatchObject({ status: "active", version: activeVersion });
    expect(row?.draftVersion).toBe(activeVersion + 1);
    expect(row?.activeSince).toBeString();
  });

  test("publish serves the draft under a new version number", async () => {
    const { admin, slug, id } = await mailWithDraft();
    await admin.call("publish", { id });
    expect((await admin.served(slug)).content).toBe("<p>Entwurf</p>");
    const { version, activeVersion, draft } = await storedRow(id);
    expect({ activeVersion, draft }).toEqual({ activeVersion: version, draft: null });
    expect(await admin.find(id)).toMatchObject({ status: "active", version, active: { version } });
  });

  test("discardDraft restores the served version and its number, once", async () => {
    const { admin, slug, id, activeVersion } = await mailWithDraft();
    await admin.call("discardDraft", { id });
    expect(await admin.find(id)).toMatchObject({
      status: "active",
      content: "<p>Aktiv</p>",
      version: activeVersion,
      active: { version: activeVersion },
    });
    expect(await overviewRow(admin, slug)).toMatchObject({
      status: "active",
      version: activeVersion,
      draftVersion: null,
    });
    expect(await admin.refusal("discardDraft", { id })).toBe(NO_DRAFT);
  });

  test("an archived template keeps its draft and publish brings the draft back", async () => {
    const { admin, slug, id } = await mailWithDraft();
    await admin.call("archive", { id });
    expect(await admin.find(id)).toMatchObject({ status: "archived", content: "<p>Entwurf</p>" });
    await admin.call("publish", { id });
    expect(await admin.find(id)).toMatchObject({ status: "active" });
    expect((await admin.served(slug)).content).toBe("<p>Entwurf</p>");
  });

  test("a draft without a required placeholder is saved but not published", async () => {
    const admin = as();
    const { id } = await admin.save(mail(GATED, { content: NAME, status: "active" }));
    await admin.save(mail(GATED, { content: "<p>ohne</p>" }));
    const refusal = await admin.refusal("publish", { id });
    expect(refusal).toBe("400 validation_error content:missing_required_placeholder");
    expect((await admin.served(GATED)).content).toContain('data-variable="name"');
    expect(await admin.find(id)).toMatchObject({ status: "draft" });
  });

  test("a layout draft is the working source, the active layout stays served", async () => {
    const admin = as();
    const slug = freshSlug();
    const save = (content: string, more: object = {}) =>
      admin.save(layout("mail-layout", slug, { content, ...more }));
    await save(headed("Aktiver Kopf"), { status: "active" });
    await save(headed("Entwurf Kopf"));

    expect((await admin.servedLayout(slug)).content).toContain("Aktiver Kopf");
    const request = { kind: "mail-layout", slug };
    const source = await admin.call<LayoutSourceResponse>("layoutSource", request);
    expect(source.tenant?.status).toBe("draft");
    expect(source.tenant?.active?.version).toBeGreaterThan(0);
    expect(source.regions.header).toContain("Entwurf Kopf");
  });

  test("copyLocale copies the open draft and lands beside an active target", async () => {
    const { admin, slug } = await mailWithDraft();
    const english = says("Aktiv EN", { status: "active", locale: "en" });
    const target = await admin.save(mail(slug, english));
    const copy = { slug, kind: "mail", fromLocale: "de", toLocale: "en", overwrite: true };
    await admin.call("copyLocale", copy);
    expect((await admin.served(slug, { locale: "en" })).content).toBe("<p>Aktiv EN</p>");
    const working = await admin.find(target.id);
    expect(working).toMatchObject({ status: "draft", content: "<p>Entwurf</p>" });
  });

  test("an import over an active row lands as a draft beside it", async () => {
    const admin = as();
    const slug = freshSlug();
    const { id } = await admin.save(pdf(slug, { content: "<p>Aktiv</p>", status: "active" }));
    const imported = bundle(slug, "Import", "document-pdf");
    await admin.call("importBundle", { bundle: imported, overwrite: true });
    const served = await admin.served(slug, { kind: "document-pdf" });
    expect(served.content).toBe("<p>Aktiv</p>");
    expect(await admin.find(id)).toMatchObject({ status: "draft", content: "<p>Import</p>" });
  });

  test("tenantOverrides counts it as active, with the served version", async () => {
    const { admin, slug, activeVersion } = await mailWithDraft();
    await system.saveSystem(mail(slug, says("System")));
    const request = { slug, kind: "mail", diffTenantId: admin.user.tenantId };
    expect(await system.call<object>("tenantOverrides", request)).toMatchObject({
      activeOverrides: 1,
      draftOverrides: 0,
      rows: [{ version: activeVersion }],
      diff: { tenant: { templateVersion: activeVersion } },
    });
  });

  test("the overview declares the entity it reads, so it stays live", () => {
    const { liveEntities } = stack.registry.getQueryHandler(TemplateResolverQueries.overview) ?? {};
    expect(liveEntities).toEqual([templateResourceEntity.name]);
  });
});

describe("a system draft", () => {
  /** Only a copy leaves a system template as a draft. */
  const copyInSystem = (slug: string, fromLocale: string, toLocale: string, kind = "mail") =>
    system.call("copyLocale", {
      slug,
      kind,
      fromLocale,
      toLocale,
      overwrite: true,
      scope: "system",
    });

  test("is discarded by discardDraftSystem as SystemAdmin only", async () => {
    const slug = freshSlug();
    await system.saveSystem(mail(slug, says("Aktiv DE")));
    const { id } = await system.saveSystem(mail(slug, says("Aktiv EN", { locale: "en" })));
    await copyInSystem(slug, "de", "en");
    expect(await system.find(id)).toMatchObject({ status: "draft" });

    expect(await as().refusal("discardDraftSystem", { id })).toBe("403 access_denied");
    await system.call("discardDraftSystem", { id });
    expect(await system.find(id)).toMatchObject({ status: "active", content: "<p>Aktiv EN</p>" });
    expect(await system.refusal("discardDraftSystem", { id })).toBe(NO_DRAFT);
  });

  test("never reaches a tenant", async () => {
    const slug = freshSlug();
    const admin = as();
    await system.saveSystem(mail(slug, says("Quelle EN", { locale: "en" })));
    const { id } = await system.saveSystem(mail(slug, says("Aktiv DE")));
    await copyInSystem(slug, "en", "de");
    const neverServed = await copyInSystem(slug, "en", "fr");
    expect(await system.find(id)).toMatchObject({ content: "<p>Quelle EN</p>" });
    expect(await system.find(neverServed.id)).toMatchObject({ status: "draft" });

    expect(await overviewRow(admin, slug)).toMatchObject({
      origin: "system",
      status: "active",
      draftVersion: null,
      locales: ["de", "en"],
    });
    expect(await admin.find(neverServed.id)).toBeNull();
    const seen = await admin.find(id);
    expect(seen).toMatchObject({ status: "active", content: "<p>Aktiv DE</p>" });
    expect(seen?.meta).not.toContain("Quelle EN");
    const listed = (await admin.call<SavedTemplate[]>("list", { kind: "mail" })).map(
      (row) => row.id,
    );
    expect(listed).toContain(id);
    expect(listed).not.toContain(neverServed.id);

    const copy = { slug, kind: "mail", fromLocale: "de", toLocale: "fr" };
    const copied = await admin.call("copyLocale", copy);
    expect(await admin.find(copied.id)).toMatchObject({ content: "<p>Aktiv DE</p>" });
    expect(await admin.refusal("diffToSystem", { id: copied.id })).toBe(NOT_FOUND);
  });

  test("of a layout is shown to the SystemAdmin only", async () => {
    const slug = freshSlug();
    const save = (locale: string, header: string) =>
      system.saveSystem(layout("mail-layout", slug, { locale, content: headed(header) }));
    await save("en", "Aktiver Kopf");
    await save("de", "Entwurf Kopf");
    await copyInSystem(slug, "de", "en", "mail-layout");
    await copyInSystem(slug, "de", "fr", "mail-layout");
    const source = (actor: Actor, locale: string) =>
      actor.call<LayoutSourceResponse>("layoutSource", { kind: "mail-layout", slug, locale });

    const forTenant = await source(as(), "en");
    expect(forTenant).toMatchObject({ tenant: null, system: { status: "active" } });
    expect(forTenant.regions.header).toContain("Aktiver Kopf");
    const forSystem = await source(system, "en");
    expect(forSystem.system?.status).toBe("draft");
    expect(forSystem.regions.header).toContain("Entwurf Kopf");
    expect((await source(as(), "fr")).system?.locale).toBe("de");
    expect((await source(system, "fr")).system?.locale).toBe("fr");
  });
});

describe("rows from seeds, old releases and a rebuild", () => {
  /** Writes as a release with another entity definition did. */
  async function writeAs(entity: EntityDefinition, row: object) {
    const admin = as();
    const { tenantId } = admin.user;
    const executor = createEventStoreExecutor(templateResourcesTable, entity, {
      entityName: "template-resource",
    });
    const tenantDb = createTenantDb({ db: stack.db, tenantId });
    const created = await executor.create(
      {
        ...mail(freshSlug(), { meta: JSON.stringify({ subject: "Alt" }), content: "<p>Alt</p>" }),
        variableSchema: "{}",
        linkedResources: "{}",
        scope: "tenant",
        ...row,
      },
      admin.user,
      tenantDb,
    );
    if (!created.isSuccess) throw new Error(created.error.code);
    return { admin, executor, tenantDb, id: String(created.data["id"]) };
  }
  const rebuild = () =>
    rebuildProjection("template-resolver:projection:template-resource-entity", {
      db: stack.db,
      registry: stack.registry,
    });

  test("a row without a recorded served version gets it with the first draft", async () => {
    const { admin, id } = await writeAs(templateResourceEntity, { status: "active" });
    const legacy = await admin.find(id);
    expect(legacy?.active?.version).toBe(legacy?.version ?? -1);
    await admin.save(mail(legacy?.slug ?? "", says("Neuer Entwurf")));
    const active = { version: legacy?.version ?? -1 };
    expect(await admin.find(id)).toMatchObject({ status: "draft", active });
    expect((await admin.served(legacy?.slug ?? "")).content).toBe("<p>Alt</p>");
  });

  test("a re-seeded system template serves its new version", async () => {
    const slug = freshSlug();
    const seed = (content: string) =>
      seedSystemTemplate(stack.db, {
        slug,
        kind: "ai-prompt",
        locale: "de",
        content,
        contentFormat: "plain",
        ifExists: "update",
      });
    const { id } = await seed("v1");
    await seed("v2");
    const { version, activeVersion } = await storedRow(id);
    expect(version).toBeGreaterThan(1);
    expect(activeVersion).toBe(version);
    expect(await system.find(id)).toMatchObject({ content: "v2", version, active: { version } });
  });

  test("a re-seeded text block stays archived", async () => {
    const admin = as();
    const block = { slug: freshSlug(), locale: "de", title: "Block" };
    const seed = (content: string) =>
      seedTextBlock(stack.db, {
        ...block,
        tenantId: admin.user.tenantId,
        content,
        ifExists: "update",
      });
    const { id } = await seed("v1");
    await admin.call("archive", { id });
    await seed("v2");
    expect(await storedRow(id)).toMatchObject({ content: "v2", status: "archived" });
  });

  test("a rebuild reproduces every row, drafts and served versions included", async () => {
    const { admin, slug, id } = await mailWithDraft();
    await admin.call("publish", { id });
    await admin.save(mail(slug, says("Drei")));
    await admin.call("discardDraft", { id });
    await admin.save(mail(slug, says("Vier")));

    const snapshot = async () => {
      const rows = await selectMany<TemplateResourceRow>(stack.db, templateResourcesTable);
      return new Map(rows.map((row) => [row.id, row]));
    };
    const before = await snapshot();
    expect(before.get(id)?.draft).toContain("Vier");
    await rebuild();
    expect(await snapshot()).toEqual(before);
  });

  test("a rebuild reads old events of kind mail-html as mail", async () => {
    const kind = createSelectField({ required: true, options: [...TEMPLATE_KINDS, "mail-html"] });
    const entityV1 = createEntity({
      name: "entityV1",
      table: "read_template_resources",
      fields: { ...templateResourceEntity.fields, kind },
      indexes: templateResourceEntity.indexes,
    });
    const row = { kind: "mail-html", content: "<p>v1</p>", status: "draft" };
    const { admin, executor, tenantDb, id } = await writeAs(entityV1, row);
    const changes = { kind: "mail-html", content: "<p>v2</p>" };
    const updated = await executor.update({ id, version: 1, changes }, admin.user, tenantDb);
    expect(updated.isSuccess).toBe(true);
    await rebuild();
    expect(await storedRow(id)).toMatchObject({ kind: "mail", content: "<p>v2</p>" });
  });
});
