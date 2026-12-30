import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { handbookKnowledgeFeature } from "../feature";

const LIST_PAGES = "handbook-knowledge:query:list-pages";
const READ_PAGE = "handbook-knowledge:query:read-page";

type ListResult = { locale: string; pages: { id: string; title: string }[] };
const CATALOG = "handbook-knowledge:query:catalog";
const PAGE_HTML = "handbook-knowledge:query:page-html";

type ReadResult = { id: string; locale: string; bodyMd: string; publicPath?: string };

const user = createTestUser({ roles: ["User"] });
let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [handbookKnowledgeFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

async function queryIn<T>(type: string, payload: unknown, locale: string): Promise<T> {
  const res = await stack.http.queryWithHeaders(type, payload, user, { "X-Locale": locale });
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: T }).data;
}

describe("handbook-knowledge recipe", () => {
  test("list-pages returns the catalog in the caller's language", async () => {
    const de = await queryIn<ListResult>(LIST_PAGES, {}, "de");
    expect(de.pages[0]).toMatchObject({ id: "prozess-add-tenant", title: "Mieter hinzufügen" });
  });

  test("read-page falls back to the default language and links the public handbook", async () => {
    const page = await queryIn<ReadResult>(READ_PAGE, { id: "lease-detail" }, "de");
    expect(page).toMatchObject({ locale: "en", publicPath: "/handbuch/lease-detail" });
    expect(page.bodyMd).toContain("tenants, rent and documents");
  });

  test("read-page rejects an unknown id", async () => {
    const error = await stack.http.queryErr(READ_PAGE, { id: "missing" }, user);
    expect(error.code).toBe("not_found");
  });

  test("catalog lists the pages with their screens and the feature options", async () => {
    const catalog = await queryIn<{
      pages: { id: string; screens: string[] }[];
      exampleSearches: string[];
      reportScreen: string;
    }>(CATALOG, {}, "en");
    expect(catalog.pages.find((page) => page.id === "prozess-add-tenant")?.screens).toEqual([
      "lease-detail",
    ]);
    expect(catalog.exampleSearches).toEqual(["handbook.example.add-tenant"]);
    expect(catalog.reportScreen).toBe("helpdesk:screen:report");
  });

  test("a reader opens the catalog but not the AI tools", async () => {
    const reader = createTestUser({ roles: ["Reader"] });
    await stack.http.queryOk(CATALOG, {}, reader);
    const error = await stack.http.queryErr(LIST_PAGES, {}, reader);
    expect(error.code).toBe("access_denied");
  });

  test("page-html returns the full body with handbook links and GFM tables rendered", async () => {
    const page = await queryIn<{ bodyHtml: string }>(PAGE_HTML, { id: "prozess-add-tenant" }, "en");
    expect(page.bodyHtml).toContain('href="#handbook:lease-detail"');
    expect(page.bodyHtml).toContain("<table>");
  });
});
