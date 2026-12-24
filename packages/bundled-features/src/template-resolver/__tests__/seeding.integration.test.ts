import { describe, expect, test } from "bun:test";
import { LOCALE_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";
import {
  defineFeature,
  SYSTEM_TENANT_ID,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createSeedMigrationContext } from "@cosmicdrift/kumiko-framework/es-ops";
import {
  seedRow as seedProjectionRow,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { OverviewResponse } from "../index.ts";
import {
  type SeedSystemTemplateOptions,
  seedLegalContentFromJson,
  seedSystemTemplate,
  seedTextBlock,
} from "../seeding.ts";
import { templateResourcesTable } from "../table.ts";
import { TemplateResolverQueries } from "../web/qualified-names.ts";
import { templateSuite } from "./template-stage.ts";

const TITLE_KEY = "money-horse:template.creditSchedule.title";
const moneyHorse = defineFeature("money-horse", (r) => {
  r.translations({
    keys: { [TITLE_KEY]: { de: "Tilgungsplan", en: "Credit repayment schedule" } },
  });
});

const { stack, as, system, storedRow, freshSlug } = templateSuite({ features: [moneyHorse] });

const CREATED = "template-resource.created";
const UPDATED = "template-resource.updated";
const eventTypes = async (aggregateId: string | number) =>
  (await storedEvents(stack.db, { aggregateId: String(aggregateId) })).map((event) => event.type);

const seedPrompt = (slug: string, content: string, more: Partial<SeedSystemTemplateOptions> = {}) =>
  seedSystemTemplate(stack.db, {
    slug,
    kind: "ai-prompt",
    locale: "de",
    content,
    contentFormat: "plain",
    ...more,
  });
const seedDocument = (slug: string, more: Partial<SeedSystemTemplateOptions> = {}) =>
  seedSystemTemplate(stack.db, {
    slug,
    kind: "document-pdf",
    locale: "de",
    contentFormat: "html",
    content: "<p>Tilgungsplan</p>",
    ...more,
  });

/** A row a lost event stream left behind in the projection. */
const orphanRow = async (columns: object) => {
  await seedProjectionRow(
    stack.db,
    templateResourcesTable,
    { tenantId: SYSTEM_TENANT_ID, locale: "de", scope: "system", status: "active", ...columns },
    { projectionOnly: "prod desync: projection row left behind with an empty event stream" },
  );
  const { id } = await storedRow({ ...columns });
  expect(await eventTypes(id)).toEqual([]);
};

describe("seedSystemTemplate", () => {
  test("a seeded template is served to any tenant", async () => {
    const slug = freshSlug();
    const content = JSON.stringify({ header: "Willkommen", sections: [{ text: "Hallo" }] });
    await seedPrompt(slug, content);
    expect(await as().served(slug, { kind: "ai-prompt" })).toMatchObject({
      content,
      scope: "system",
    });
  });

  test("a re-seed changes nothing by default and the content with ifExists update", async () => {
    const slug = freshSlug();
    const { id } = await seedPrompt(slug, "v1");
    await seedPrompt(slug, "v2");
    expect(await storedRow(id)).toMatchObject({ content: "v1", version: 1 });
    await seedPrompt(slug, "v2", { ifExists: "update" });
    expect(await storedRow(id)).toMatchObject({ content: "v2", version: 2 });
  });

  test("a projection row without events is created anew", async () => {
    const slug = freshSlug();
    await orphanRow({ slug, kind: "ai-prompt", content: "old", contentFormat: "plain" });
    const { id } = await seedPrompt(slug, "new from template", { ifExists: "update" });
    expect(await storedRow({ slug })).toMatchObject({ id, content: "new from template" });
    expect(await eventTypes(id)).toEqual([CREATED]);
  });

  test("two parallel seeds of one key end in one row", async () => {
    const slug = freshSlug();
    const [first, second] = await Promise.all([seedPrompt(slug, "x"), seedPrompt(slug, "x")]);
    expect(first.id).toBe(second.id);
    expect((await storedRow({ slug })).id).toBe(first.id);
  });

  test("a system layout cannot take a slug of the tenant layouts", async () => {
    const content = "<div data-content></div>";
    await expect(
      seedDocument("tenant-layout-brief", { kind: "pdf-layout", content }),
    ).rejects.toThrow("reserved_layout_slug");
  });

  test("a body the write rules refuse is named in plain text", async () => {
    await expect(
      seedDocument("seed-evil", { content: "<script>alert(1)</script>" }),
    ).rejects.toThrow(
      "seedSystemTemplate seed-evil/document-pdf/de rejected: script_element (script)",
    );
  });

  test("a seed migration finds system rows, with tenantId the tenant's own", async () => {
    const slug = freshSlug();
    const admin = as();
    const { tenantId } = admin.user;
    await seedPrompt(slug, "Welcome", { locale: "en" });
    await seedPrompt(slug, "Willkommen");
    await admin.save({
      slug,
      kind: "ai-prompt",
      locale: "de",
      content: "Willkommen beim Mieter",
      contentFormat: "plain",
      variableSchema: {},
      linkedResources: {},
    });
    const { dispatcher, db } = stack;
    const context = createSeedMigrationContext({ dispatcher, dbRunner: db });
    const rows = await context.findTemplateResources({ slug });
    expect(rows.map((row) => `${row.tenantId}/${row.locale}/${row.status}`)).toEqual([
      `${SYSTEM_TENANT_ID}/de/active`,
      `${SYSTEM_TENANT_ID}/en/active`,
    ]);
    expect(await context.findTemplateResources({ tenantId, slug })).toEqual([
      expect.objectContaining({ tenantId, slug, kind: "ai-prompt", locale: "de", status: "draft" }),
    ]);
  });
});

describe("a translated title", () => {
  const KEYED = "money-horse:credit-schedule";
  const PLAIN = "money-horse:rent-invoice";

  test("the overview lists its key and finds it by the text of the request's locale", async () => {
    await seedDocument(KEYED, { titleI18nKey: TITLE_KEY });
    await seedDocument(PLAIN);
    const { rows } = await system.call<OverviewResponse>("overview");
    const titles = Object.fromEntries(rows.map((row) => [row.slug, row.title]));
    expect(titles).toMatchObject({ [KEYED]: TITLE_KEY, [PLAIN]: PLAIN });

    const found = async (search: string, locale: string) => {
      const headers = { [LOCALE_HEADER_NAME]: locale };
      const query = TemplateResolverQueries.overview;
      const answer = await stack.http.queryWithHeaders(query, { search }, system.user, headers);
      const { data }: { data: OverviewResponse } = await answer.json();
      return data.rows.map((row) => row.slug);
    };
    expect(await found("Tilgungsplan", "de")).toEqual([KEYED]);
    expect(await found("repayment schedule", "en")).toEqual([KEYED]);
    expect(await found("Tilgungsplan", "en")).toEqual([]);
  });

  test.each([
    [
      "free text as key",
      { titleI18nKey: "Tilgungsplan fuer Kredite" },
      /not a "namespace:key" i18n key/,
    ],
    [
      "a title beside the key",
      { title: "Plain", titleI18nKey: TITLE_KEY },
      /either title or titleI18nKey/,
    ],
  ])("%s is refused", async (_, titles, message) => {
    await expect(seedDocument("money-horse:refused", titles)).rejects.toThrow(message);
  });
});

describe("seedTextBlock", () => {
  const blockOf = (slug: string) => {
    const { tenantId } = userOfNewTenant();
    return { tenantId, slug, locale: "de", title: "Impressum", content: "x" };
  };

  test("two parallel seeds of one key end in one row", async () => {
    const block = { ...blockOf(freshSlug()), ifExists: "skip" } as const;
    const [first, second] = await Promise.all([
      seedTextBlock(stack.db, block),
      seedTextBlock(stack.db, block),
    ]);
    expect(first.id).toBe(second.id);
    const { tenantId, slug } = block;
    expect(await storedRow({ tenantId, slug })).toMatchObject({ id: first.id, kind: "text-block" });
  });

  test("a re-seed overwrites the block with ifExists update only", async () => {
    const block = blockOf(freshSlug());
    const { id } = await seedTextBlock(stack.db, { ...block, content: "from seed" });
    const edit = { ...block, title: "User edit", content: "from admin" };
    expect((await seedTextBlock(stack.db, { ...edit, ifExists: "update" })).id).toBe(id);
    await seedTextBlock(stack.db, { ...block, title: "Again", content: "would overwrite" });
    expect(await storedRow({ tenantId: block.tenantId, slug: block.slug })).toMatchObject({
      id,
      title: "User edit",
      content: "from admin",
      version: 2,
    });
    expect(await eventTypes(id)).toEqual([CREATED, UPDATED]);
  });

  test("a re-seed applies a changed format, markdown when none is given", async () => {
    const block = blockOf(freshSlug());
    const { id } = await seedTextBlock(stack.db, block);
    await seedTextBlock(stack.db, { ...block, contentFormat: "html", ifExists: "update" });
    expect((await storedRow(id)).contentFormat).toBe("html");
    await seedTextBlock(stack.db, { ...block, content: "y", ifExists: "update" });
    expect(await storedRow(id)).toMatchObject({ contentFormat: "markdown", content: "y" });
  });
});

// Legal texts live in the system tenant, and a changed text has to land on a block seeded before.
describe("seedLegalContentFromJson", () => {
  const legalRow = (slug: string, locale = "de") =>
    storedRow({ tenantId: SYSTEM_TENANT_ID, slug, kind: "text-block", locale });
  const seedLegal = (slug: string, content: string) =>
    seedLegalContentFromJson(stack.db, [{ slug, locale: "de", title: "Datenschutz", content }]);

  test("stores every block in the system tenant as the system user", async () => {
    const slug = freshSlug();
    const content = "Alex Morgan";
    await seedLegalContentFromJson(stack.db, [
      { slug, locale: "de", title: "Impressum", content },
      { slug, locale: "en", title: "Imprint", content },
    ]);
    const insertedById = SYSTEM_USER_ID;
    expect(await legalRow(slug)).toMatchObject({ title: "Impressum", content, insertedById });
    expect(await legalRow(slug, "en")).toMatchObject({ title: "Imprint", content, insertedById });
  });

  test("a changed text updates the block in place, the same text writes nothing", async () => {
    const slug = freshSlug();
    await seedLegal(slug, "v1");
    const created = await legalRow(slug);
    expect(created.content).toBe("v1");
    await seedLegal(slug, "v1");
    expect(await legalRow(slug)).toEqual(created);
    expect(await eventTypes(created.id)).toEqual([CREATED]);

    await seedLegal(slug, "v2 + Sub-Processor-Tabelle");
    expect(await legalRow(slug)).toMatchObject({
      id: created.id,
      content: "v2 + Sub-Processor-Tabelle",
      modifiedById: SYSTEM_USER_ID,
    });
    expect(await eventTypes(created.id)).toEqual([CREATED, UPDATED]);
  });

  test("a projection row without events is created anew", async () => {
    const slug = freshSlug();
    const old = { title: "Datenschutz", content: "old", contentFormat: "markdown" };
    await orphanRow({ slug, kind: "text-block", ...old });
    await seedLegal(slug, "new from template");
    const row = await legalRow(slug);
    expect(row).toMatchObject({ title: "Datenschutz", content: "new from template" });
    expect(await eventTypes(row.id)).toEqual([CREATED]);
  });
});
