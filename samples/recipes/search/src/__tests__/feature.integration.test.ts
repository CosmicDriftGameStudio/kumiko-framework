// Search Sample — Integration Test
// Proves: searchable fields indexed via system hook, search returns matches

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { productFeature } from "../feature";

let stack: TestStack;

const admin = TestUsers.admin;

beforeAll(async () => {
  stack = await setupTestStack({ features: [productFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  // Advance the dispatcher cursor past previous-test events so each test
  // starts with a clean horizon — same pattern as realtime-sse sample.
  await stack.eventDispatcher?.runOnce();
  stack.events.reset();
});

describe("search indexing", () => {
  test("created product is findable via search", async () => {
    await stack.http.writeOk(
      "shop:write:product:create",
      {
        name: "Wireless Mouse",
        brand: "Logitech",
        sku: "WM-001",
        category: "peripherals",
      },
      admin,
    );

    // Since D.4 search indexing runs as an async EventConsumer — drain the
    // dispatcher before asserting.
    await stack.eventDispatcher?.runOnce();

    // Search via SearchAdapter directly
    const results = await stack.search.search("00000000-0000-4000-8000-000000000001", "wireless", {
      filterType: "product",
    });
    expect(results.some((r) => r.entityType === "product")).toBe(true);
  });

  test("search via list handler returns matching rows", async () => {
    await stack.http.writeOk(
      "shop:write:product:create",
      {
        name: "Mechanical Keyboard",
        brand: "Cherry",
        sku: "MK-002",
      },
      admin,
    );
    await stack.eventDispatcher?.runOnce();

    const list = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "shop:query:product:list",
      { search: "mechanical" },
      admin,
    );

    expect(list.rows.some((r) => r["name"] === "Mechanical Keyboard")).toBe(true);
  });

  test("search by brand field", async () => {
    await stack.http.writeOk(
      "shop:write:product:create",
      {
        name: "Budget Mouse",
        brand: "UniqueTestBrand",
        sku: "BM-003",
      },
      admin,
    );
    await stack.eventDispatcher?.runOnce();

    const results = await stack.search.search(
      "00000000-0000-4000-8000-000000000001",
      "UniqueTestBrand",
      { filterType: "product" },
    );
    expect(results.length).toBeGreaterThan(0);
  });

  test("non-searchable field not indexed", async () => {
    await stack.http.writeOk(
      "shop:write:product:create",
      {
        name: "Hidden SKU Product",
        sku: "SECRET-SKU-999",
        category: "test",
      },
      admin,
    );
    await stack.eventDispatcher?.runOnce();

    // SKU is not searchable, should not find via SKU search
    const results = await stack.search.search(
      "00000000-0000-4000-8000-000000000001",
      "SECRET-SKU-999",
      { filterType: "product" },
    );
    expect(results).toHaveLength(0);
  });
});

describe("longText find: fuzzy and the trash list", () => {
  type ArticleList = { rows: Record<string, unknown>[] };
  const listArticles = (payload: Record<string, unknown>) =>
    stack.http.queryOk<ArticleList>("shop:query:article:list", payload, admin);

  test("a word deep inside a long body is found, and a deleted article moves to the trash and back", async () => {
    const body = `${"filler ".repeat(5_000)}deepneedle`;
    const created = await stack.http.writeOk<{ id: string }>(
      "shop:write:article:create",
      { title: "Handbook", body },
      admin,
    );
    await stack.eventDispatcher?.runOnce();
    expect((await listArticles({ search: "deepneedle" })).rows.map((r) => r["id"])).toEqual([
      created.id,
    ]);

    await stack.http.writeOk("shop:write:article:delete", { id: created.id }, admin);
    await stack.eventDispatcher?.runOnce();
    expect((await listArticles({ search: "deepneedle" })).rows).toEqual([]);
    expect((await listArticles({})).rows.some((r) => r["id"] === created.id)).toBe(false);
    expect((await listArticles({ onlyDeleted: true })).rows.map((r) => r["id"])).toEqual([
      created.id,
    ]);

    await stack.http.writeOk("shop:write:article:restore", { id: created.id }, admin);
    await stack.eventDispatcher?.runOnce();
    expect((await listArticles({ onlyDeleted: true })).rows).toEqual([]);
    expect((await listArticles({ search: "deepneedle" })).rows.map((r) => r["id"])).toEqual([
      created.id,
    ]);
  });
});

describe("searchable hasMany relation", () => {
  const listArticleIds = async (search: string) =>
    (
      await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
        "shop:query:article:list",
        { search },
        admin,
      )
    ).rows.map((r) => r["id"]);

  test("a list search finds the parent through a matching child row", async () => {
    const article = await stack.http.writeOk<{ id: string }>(
      "shop:write:article:create",
      { title: "Quarterly report", body: "numbers" },
      admin,
    );
    await stack.http.writeOk(
      "shop:write:comment:create",
      { articleId: article.id, text: "zebracomment needs a source" },
      admin,
    );
    await stack.eventDispatcher?.runOnce();

    expect(await listArticleIds("zebracomment")).toEqual([article.id]);
    expect(await listArticleIds("nomatchanywhere")).toStrictEqual([]);
  });
});
