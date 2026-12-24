import { describe, expect, test } from "bun:test";
import {
  createEventStoreExecutor,
  type EventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { BODY_REJECTED_I18N_KEY as i18nKey } from "../handlers/page-body-issues.ts";
import { type PageRow, pageEntity, pagesTable } from "../table.ts";
import { pagesForSuite } from "./pages-stage.ts";

const { stack, seed, storedPage, pageCount, write, refusal, visit } = pagesForSuite();

const SCRIPT_BODY = "<p>ok</p><script>alert(1)</script>";
const LOOSE_BODY =
  '<p class="x">Hi <strong>there</strong> <a href="https://example.com" target="_blank">link</a></p>';
const REBUILT_BODY = '<p>Hi <strong>there</strong> <a href="https://example.com">link</a></p>';

const newPage = (body: string, extra: Record<string, unknown> = {}) => ({
  slug: "page",
  lang: "en",
  title: "Page",
  published: true,
  body,
  ...extra,
});
const asDocument = { bodyFormat: "document" };

async function existingPage(admin: SessionUser, page: Record<string, unknown>): Promise<PageRow> {
  await write("page:create", page, admin);
  return storedPage(admin, "page");
}
const changesTo = ({ id, version }: PageRow, changes: Record<string, unknown>) => ({
  id,
  version,
  changes,
});

async function contentOf({ tenantId }: SessionUser, slug = "page"): Promise<string> {
  const { status, html } = await visit(tenantId, slug);
  expect(status).toBe(200);
  const [, content = "no content element"] =
    html.match(/<main data-tenant-content>([\s\S]*)<\/main>/) ?? [];
  return content.trim();
}

type Write = [handler: string, payload: Record<string, unknown>];
describe.each<[string, (admin: SessionUser, body: string) => Promise<Write>]>([
  ["creating it", async (_admin, body) => ["page:create", newPage(body, asDocument)]],
  ["provisioning it", async (_admin, body) => ["set", newPage(body, asDocument)]],
  [
    "editing only its body",
    async (admin, body) => {
      const page = await existingPage(admin, newPage("<p>before</p>", asDocument));
      return ["page:update", changesTo(page, { body })];
    },
  ],
  [
    "turning a Markdown page into one with a new body",
    async (admin, body) => {
      const page = await existingPage(admin, newPage("old **markdown**"));
      return ["page:update", changesTo(page, { body, ...asDocument })];
    },
  ],
  [
    "switching only the format of a Markdown page",
    async (admin, body) => {
      const page = await existingPage(admin, newPage(body));
      return ["page:update", changesTo(page, asDocument)];
    },
  ],
])("a document page by %s", (_name, prepare) => {
  test("is stored and served as the rebuilt HTML", async () => {
    const admin = userOfNewTenant();
    await write(...(await prepare(admin, LOOSE_BODY)), admin);
    expect(await storedPage(admin, "page")).toMatchObject({ ...asDocument, body: REBUILT_BODY });
    expect(await contentOf(admin)).toBe(REBUILT_BODY);
  });

  test("is refused at its body field with a script inside and changes nothing", async () => {
    const admin = userOfNewTenant();
    const prepared = await prepare(admin, SCRIPT_BODY);
    const before = await selectMany<PageRow>(stack.db, pagesTable, { tenantId: admin.tenantId });
    expect(await refusal(...prepared, admin)).toMatchObject({
      code: "validation_error",
      details: { fields: [{ path: "body", i18nKey }] },
    });
    const after = await selectMany<PageRow>(stack.db, pagesTable, { tenantId: admin.tenantId });
    expect(after).toEqual(before);
  });
});

test("a seeded document is rebuilt as well, a refused one stops the seed", async () => {
  const admin = userOfNewTenant();
  await seed(admin, "seeded", { body: LOOSE_BODY, bodyFormat: "document" });
  expect((await storedPage(admin, "seeded")).body).toBe(REBUILT_BODY);
  const refused = seed(admin, "refused", { body: SCRIPT_BODY, bodyFormat: "document" });
  await expect(refused).rejects.toThrow("seedPage rejected the body");
  expect(await pageCount(admin)).toBe(1);
});

test.each([["page:create"], ["set"]])(
  "a page written by %s without a format is Markdown",
  async (handler) => {
    const admin = userOfNewTenant();
    await write(handler, newPage(`# Hi **there**\n\n${SCRIPT_BODY}`), admin);
    expect((await storedPage(admin, "page")).bodyFormat).toBe("markdown");
    const content = await contentOf(admin);
    expect(content).toContain("<h1");
    expect(content).toContain("<strong>there</strong>");
    expect(content).not.toContain("<script>");
  },
);

test("provisioning a document page again without a format makes it Markdown", async () => {
  const admin = userOfNewTenant();
  await write("set", newPage(LOOSE_BODY, asDocument), admin);
  await write("set", newPage("plain **markdown**"), admin);
  expect((await storedPage(admin, "page")).bodyFormat).toBe("markdown");
  expect(await contentOf(admin)).toContain("<strong>markdown</strong>");
});

test.each([
  ["an inline event handler", '<p onclick="steal()">ok</p>'],
  ["a javascript link", '<p><a href="javascript:steal()">x</a></p>'],
  ["a protocol-relative link", '<p><a href="//evil.example/x">x</a></p>'],
])("a document with %s is refused and never served", async (_name, body) => {
  const admin = userOfNewTenant();
  expect(await refusal("page:create", newPage(body, asDocument), admin)).toMatchObject({
    details: { fields: [{ path: "body", i18nKey }] },
  });
  expect((await visit(admin.tenantId, "page")).status).toBe(404);
});

test.each([
  [
    "a relative link stays",
    '<p>See the <a href="/impressum">imprint</a></p>',
    '<p>See the <a href="/impressum">imprint</a></p>',
  ],
  [
    "styles, classes and data attributes go",
    '<style>body{display:none}</style><div style="color:red" class="x">' +
      '<span data-foo="1">kept text</span> <a href="/contact">contact</a></div>',
    '<p>kept text <a href="/contact">contact</a></p>',
  ],
])("in a document %s, also on the cached second visit", async (_name, body, served) => {
  const admin = userOfNewTenant();
  await write("page:create", newPage(body, asDocument), admin);
  expect(await contentOf(admin)).toBe(served);
  expect(await contentOf(admin)).toBe(served);
});

describe("pages stored before the write-time rules", () => {
  // A raw executor write skips the checks of the handlers.
  async function store(executor: EventStoreExecutor, page: Record<string, unknown>) {
    const admin = userOfNewTenant();
    const { tenantId } = admin;
    const created = await executor.create(
      { ...page, description: null, ogImage: null, tenantId },
      createSystemUser(tenantId),
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test stores pages that predate write-time body validation",
      }),
    );
    expect(created.isSuccess).toBe(true);
    return admin;
  }

  test("a stored document with a script is served with an empty body", async () => {
    const executor = createEventStoreExecutor(pagesTable, pageEntity, { entityName: "page" });
    const admin = await store(executor, newPage(SCRIPT_BODY, asDocument));
    expect((await visit(admin.tenantId, "page")).html).toContain("Page");
    expect(await contentOf(admin)).toBe("");
  });

  test("an event without a format reads as Markdown, also after a rebuild", async () => {
    const { bodyFormat: _bodyFormat, ...fields } = pageEntity.fields;
    const entity = { ...pageEntity, fields };
    const executor = createEventStoreExecutor(pagesTable, entity, { entityName: "page" });
    const admin = await store(executor, newPage("old **page**"));

    const { id } = await storedPage(admin, "page");
    const events = await selectMany<{ payload: unknown }>(stack.db, eventsTable, {
      aggregateId: id,
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]?.payload)).not.toContain("bodyFormat");
    expect(await contentOf(admin)).toContain("<strong>page</strong>");

    const { db, registry } = stack;
    await rebuildProjection("managed-pages:projection:page-entity", { db, registry });
    expect(await contentOf(admin)).toContain("<strong>page</strong>");
    const page = await stack.http.queryOk(
      "managed-pages:query:by-slug",
      { slug: "page", lang: "en" },
      admin,
    );
    expect(page).toMatchObject({ bodyFormat: "markdown" });
  });
});
