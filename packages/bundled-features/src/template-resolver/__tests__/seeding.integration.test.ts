import { describe, expect, test } from "bun:test";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createTemplateResolverApi } from "../api.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import { seedSystemTemplate, seedTextBlock } from "../seeding.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../table.ts";
import { SYSTEM_TENANT_ID, TEXT_BLOCK_KIND } from "../web/constants.ts";

const TENANT_ID = testTenantId(710) as TenantId;

const feature = createTemplateResolverFeature();

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

const seed = (slug: string, locale: string, content: string, extra: { ifExists?: "update" } = {}) =>
  seedSystemTemplate(stack.db, {
    slug,
    kind: "ai-prompt",
    locale,
    content,
    contentFormat: "plain",
    ...extra,
  });
const systemRow = (slug: string, locale: string) =>
  fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug,
    kind: "ai-prompt",
    locale,
  });
const storedRows = (tenantId: TenantId, slug: string, kind: string) =>
  selectMany(stack.db, templateResourcesTable, { tenantId, slug, kind, locale: "de" });

describe("seedSystemTemplate", () => {
  test("creates a system template, and resolveTemplate finds it for any tenant", async () => {
    const slug = `welcome-${crypto.randomUUID()}`;
    await seed(slug, "de", JSON.stringify({ header: "Willkommen", sections: [{ text: "Hallo" }] }));

    const api = createTemplateResolverApi(stack.db, stack.registry);
    const resolved = await api.resolveTemplate({
      tenantId: TENANT_ID,
      slug,
      kind: "ai-prompt",
      locale: "de",
    });
    expect(resolved.content).toContain("Willkommen");
    expect(resolved.scope).toBe("system");
  });

  test('ifExists="update" overwrites content', async () => {
    const slug = `incident-${crypto.randomUUID()}`;
    await seed(slug, "en", "v1");
    await seed(slug, "en", "v2", { ifExists: "update" });

    const row = await systemRow(slug, "en");
    expect(row?.content).toBe("v2");
    expect(row?.version).toBe(2);
  });

  test("default skip: second boot call without update changes nothing", async () => {
    const slug = `status-${crypto.randomUUID()}`;
    await seed(slug, "de", "original");
    await seed(slug, "de", "would-overwrite");

    const row = await systemRow(slug, "de");
    expect(row?.content).toBe("original");
    expect(row?.version).toBe(1);
  });
});

describe("seedSystemTemplate :: reserved layout namespace", () => {
  test("a system layout cannot take a tenant-layout- slug", async () => {
    await expect(
      seedSystemTemplate(stack.db, {
        slug: "tenant-layout-brief",
        kind: "pdf-layout",
        locale: "de",
        content: "<div data-content></div>",
        contentFormat: "html",
      }),
    ).rejects.toThrow("reserved_layout_slug");
  });
});

describe("parallel seeds", () => {
  test("two concurrent seedSystemTemplate calls for one key resolve to one row", async () => {
    const slug = `race-${crypto.randomUUID()}`;
    const [a, b] = await Promise.all([seed(slug, "de", "x"), seed(slug, "de", "x")]);
    expect(a.id).toBe(b.id);
    expect(await storedRows(SYSTEM_TENANT_ID, slug, "ai-prompt")).toHaveLength(1);
  });

  test("two concurrent seedTextBlock calls for one key resolve to one row", async () => {
    const slug = `race-${crypto.randomUUID()}`;
    const opts = {
      tenantId: TENANT_ID,
      slug,
      locale: "de",
      title: "T",
      content: "x",
      ifExists: "skip" as const,
    };
    const [a, b] = await Promise.all([
      seedTextBlock(stack.db, opts),
      seedTextBlock(stack.db, opts),
    ]);
    expect(a.id).toBe(b.id);
    expect(await storedRows(TENANT_ID, slug, TEXT_BLOCK_KIND)).toHaveLength(1);
  });
});

describe("seedTextBlock :: content format", () => {
  test("a re-seed applies a changed format and keeps it when none is given", async () => {
    const slug = `format-${crypto.randomUUID()}`;
    const block = { tenantId: TENANT_ID, slug, locale: "de", title: "Impressum", content: "x" };
    const storedFormat = async () =>
      (await storedRows(TENANT_ID, slug, TEXT_BLOCK_KIND))[0]?.["contentFormat"];

    await seedTextBlock(stack.db, block);
    await seedTextBlock(stack.db, { ...block, contentFormat: "html", ifExists: "update" });
    expect(await storedFormat()).toBe("html");

    await seedTextBlock(stack.db, { ...block, content: "y", ifExists: "update" });
    expect(await storedFormat()).toBe("html");
  });
});
