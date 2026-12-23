import { describe, expect, test } from "bun:test";
import {
  createEventStoreExecutor,
  type EventStoreExecutor,
  fetchOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createBrandingFeature } from "../../branding/index.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { sanitizeDocumentHtml } from "../../template-resolver/index.ts";
import { createManagedPagesFeature } from "../feature.ts";
import { BODY_REJECTED_I18N_KEY } from "../handlers/page-body-issues.ts";
import { seedPage } from "../seeding.ts";
import { type PageRow, pageEntity, pagesTable } from "../table.ts";

const TENANT_A = "11111111-1111-4111-8111-111111111111";

const adminA = createTestUser({ id: 20, roles: ["TenantAdmin"], tenantId: TENANT_A });

const managed = createManagedPagesFeature({
  resolveApexTenant: (host) => (host.startsWith("a.") ? TENANT_A : null),
});

const DOCUMENT_BODY = "<p>Hello <strong>document</strong> world</p>";
const SCRIPT_BODY = "<p>ok</p><script>alert(1)</script>";

const stack = setupTestStackForSuite(() => {
  const resolver = createConfigResolver();

  return {
    features: [createConfigFeature(), createBrandingFeature(), managed],
    anonymousAccess: { tenantExists: async (id) => id === TENANT_A },
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
  };
});

async function publicHtml(slug: string): Promise<{ status: number; html: string }> {
  const res = await stack.app.request(`http://a.example.com/p/${slug}`);
  return { status: res.status, html: await res.text() };
}

async function pageBySlug(slug: string): Promise<PageRow | null> {
  const row = await fetchOne<PageRow>(stack.db, pagesTable, {
    tenantId: TENANT_A,
    slug,
    lang: "en",
  });
  return row ?? null;
}

const CREATE = "managed-pages:write:page:create";
const UPDATE = "managed-pages:write:page:update";
const SET = "managed-pages:write:set";
const DOCUMENT = { bodyFormat: "document", published: true };
const PUBLISHED = { published: true };

function payload(slug: string, body: string, extra: Record<string, unknown> = {}) {
  return { slug, lang: "en", title: "x", body, ...extra };
}

async function write(handler: string, data: Record<string, unknown>): Promise<void> {
  await stack.http.writeOk(handler, data, adminA);
}

async function writeErr(handler: string, data: Record<string, unknown>) {
  return stack.http.writeErr(handler, data, adminA);
}

async function existingPage(slug: string): Promise<PageRow> {
  const row = await pageBySlug(slug);
  if (row === null) throw new Error(`page ${slug} missing`);
  return row;
}

async function createPage(
  slug: string,
  body: string,
  extra: Record<string, unknown> = PUBLISHED,
): Promise<PageRow> {
  await write(CREATE, payload(slug, body, extra));
  return existingPage(slug);
}

function changesTo(row: PageRow, changes: Record<string, unknown>) {
  return { id: row.id, version: row.version, changes };
}

describe("managed-pages :: document bodies (create)", () => {
  test("a document page is stored as document and served as sanitized HTML", async () => {
    await write(CREATE, payload("doc-create", DOCUMENT_BODY, DOCUMENT));
    expect((await pageBySlug("doc-create"))?.bodyFormat).toBe("document");

    const { status, html } = await publicHtml("doc-create");
    expect(status).toBe(200);
    expect(html).toContain("<strong>document</strong>");
    // Markdown rendering would have escaped the tags as text.
    expect(html).not.toContain("&lt;strong&gt;");
  });

  test("a markdown page created without bodyFormat renders as before", async () => {
    await write(CREATE, payload("md-create", "# Hi **there**", PUBLISHED));
    expect((await pageBySlug("md-create"))?.bodyFormat).toBe("markdown");
    const { html } = await publicHtml("md-create");
    expect(html).toContain("<strong>there</strong>");
    expect(html).toContain("<h1");
  });

  test("a rejected document body is a field error on body and nothing is stored", async () => {
    const error = await writeErr(CREATE, payload("doc-bad", SCRIPT_BODY, DOCUMENT));
    expectErrorIncludes(error, BODY_REJECTED_I18N_KEY);
    expectErrorIncludes(error, '"path":"body"');
    expect(await pageBySlug("doc-bad")).toBeNull();
  });

  test("a script in a markdown body is still accepted (escaped on render)", async () => {
    await write(CREATE, payload("md-script", SCRIPT_BODY, PUBLISHED));
    const { html } = await publicHtml("md-script");
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe("managed-pages :: document bodies (update)", () => {
  test("converting to document with body and bodyFormat in one update", async () => {
    const row = await createPage("upd-convert", "old **markdown**");
    await write(UPDATE, changesTo(row, { body: DOCUMENT_BODY, bodyFormat: "document" }));
    const { html } = await publicHtml("upd-convert");
    expect(html).toContain("<strong>document</strong>");
  });

  test("an invalid document body in an update is rejected as a field error", async () => {
    const row = await createPage("upd-bad", "fine");
    const changes = { body: SCRIPT_BODY, bodyFormat: "document" };
    const error = await writeErr(UPDATE, changesTo(row, changes));
    expectErrorIncludes(error, BODY_REJECTED_I18N_KEY);
    expect((await pageBySlug("upd-bad"))?.body).toBe("fine");
  });

  test("switching only bodyFormat re-checks the stored body", async () => {
    // Stored as markdown, so the script is legal until the format flips.
    const row = await createPage("upd-flip", SCRIPT_BODY);
    const error = await writeErr(UPDATE, changesTo(row, { bodyFormat: "document" }));
    expectErrorIncludes(error, BODY_REJECTED_I18N_KEY);
    expect((await pageBySlug("upd-flip"))?.bodyFormat).toBe("markdown");
  });

  test("editing only the body of a document page is checked as document", async () => {
    const row = await createPage("upd-doc-body", DOCUMENT_BODY, DOCUMENT);
    const error = await writeErr(UPDATE, changesTo(row, { body: SCRIPT_BODY }));
    expectErrorIncludes(error, BODY_REJECTED_I18N_KEY);
  });
});

describe("managed-pages :: set with bodyFormat", () => {
  test("document via set, and omitting bodyFormat later resets to markdown", async () => {
    await write(SET, payload("set-doc", DOCUMENT_BODY, DOCUMENT));
    expect((await pageBySlug("set-doc"))?.bodyFormat).toBe("document");
    expect((await publicHtml("set-doc")).html).toContain("<strong>document</strong>");

    await write(SET, payload("set-doc", "plain **markdown**"));
    expect((await pageBySlug("set-doc"))?.bodyFormat).toBe("markdown");
    expect((await publicHtml("set-doc")).html).toContain("<strong>markdown</strong>");
  });

  test("set without bodyFormat stays markdown", async () => {
    await write(SET, payload("set-md", "# Title", PUBLISHED));
    expect((await pageBySlug("set-md"))?.bodyFormat).toBe("markdown");
  });

  test("an invalid document body via set is a field error and nothing is written", async () => {
    const data = payload("set-bad", SCRIPT_BODY, { bodyFormat: "document" });
    const error = await writeErr(SET, data);
    expectErrorIncludes(error, BODY_REJECTED_I18N_KEY);
    expectErrorIncludes(error, '"path":"body"');
    expect(await pageBySlug("set-bad")).toBeNull();
  });
});

describe("managed-pages :: document bodies are stored as the rebuilt html", () => {
  const LOOSE_BODY = '<p class="x">Hi <a href="https://example.com" target="_blank">link</a></p>';
  const rebuilt = (() => {
    const result = sanitizeDocumentHtml(LOOSE_BODY);
    if (!result.ok) throw new Error("fixture body must be accepted");
    return result.html;
  })();

  test("the fixture really changes under the sanitizer", () => {
    expect(rebuilt).not.toBe(LOOSE_BODY);
    expect(rebuilt).not.toContain("target");
  });

  const asDocument = { bodyFormat: "document" };

  test("create stores the rebuilt html", async () => {
    expect((await createPage("rb-create", LOOSE_BODY, asDocument)).body).toBe(rebuilt);
  });

  test("update stores the rebuilt html", async () => {
    const row = await createPage("rb-update", DOCUMENT_BODY, asDocument);
    await write(UPDATE, changesTo(row, { body: LOOSE_BODY }));
    expect((await pageBySlug("rb-update"))?.body).toBe(rebuilt);
  });

  test("set stores the rebuilt html", async () => {
    await write(SET, payload("rb-set", LOOSE_BODY, asDocument));
    expect((await pageBySlug("rb-set"))?.body).toBe(rebuilt);
  });

  test("seedPage stores the rebuilt html and throws on a rejected body", async () => {
    const seed = (slug: string, body: string) =>
      seedPage(stack.db, {
        tenantId: TENANT_A,
        slug,
        lang: "en",
        title: "x",
        body,
        bodyFormat: "document",
      });
    await seed("rb-seed", LOOSE_BODY);
    expect((await pageBySlug("rb-seed"))?.body).toBe(rebuilt);
    await expect(seed("rb-seed-bad", SCRIPT_BODY)).rejects.toThrow("seedPage rejected the body");
    expect(await pageBySlug("rb-seed-bad")).toBeNull();
  });
});

// A raw executor write skips the write-time checks, like a row that predates them.
async function storeRaw(executor: EventStoreExecutor, data: Record<string, unknown>) {
  const created = await executor.create(
    { ...data, lang: "en", description: null, ogImage: null, published: true, tenantId: TENANT_A },
    createSystemUser(TENANT_A),
    createTenantDb({
      db: stack.db,
      tenantId: TENANT_A,
      mode: "system",
      reason: "test stores pages that predate write-time body validation",
    }),
  );
  expect(created.isSuccess).toBe(true);
}

describe("managed-pages :: public render of a stored document that fails the sanitizer", () => {
  test("serves an empty body instead of the raw HTML", async () => {
    await storeRaw(createEventStoreExecutor(pagesTable, pageEntity, { entityName: "page" }), {
      slug: "doc-stored-bad",
      title: "Stored bad",
      body: SCRIPT_BODY,
      bodyFormat: "document",
    });
    const { status, html } = await publicHtml("doc-stored-bad");
    expect(status).toBe(200);
    expect(html).toContain("Stored bad");
    expect(html).not.toContain("alert(1)");
  });
});

describe("managed-pages :: pages written before bodyFormat existed", () => {
  // The same entity without the field: its create event carries no bodyFormat,
  // exactly like an event stored before the column was introduced.
  const legacyFields = Object.fromEntries(
    Object.entries(pageEntity.fields).filter(([name]) => name !== "bodyFormat"),
  );
  const legacyExecutor = createEventStoreExecutor(
    pagesTable,
    { ...pageEntity, fields: legacyFields },
    { entityName: "page" },
  );

  test("the old event reads as markdown, also after a projection rebuild", async () => {
    await storeRaw(legacyExecutor, { slug: "legacy", title: "Legacy", body: "old **page**" });

    const row = await existingPage("legacy");
    const events = await selectMany<{ payload: unknown }>(stack.db, eventsTable, {
      aggregateId: row.id,
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]?.payload)).not.toContain("bodyFormat");

    expect((await publicHtml("legacy")).html).toContain("<strong>page</strong>");

    await rebuildProjection("managed-pages:projection:page-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    const afterRebuild = await publicHtml("legacy");
    expect(afterRebuild.status).toBe(200);
    expect(afterRebuild.html).toContain("<strong>page</strong>");
    const bySlug = await stack.http.queryOk<{ bodyFormat: string }>(
      "managed-pages:query:by-slug",
      { slug: "legacy", lang: "en" },
      adminA,
    );
    expect(bySlug.bodyFormat).toBe("markdown");
  });
});

describe("managed-pages :: unsafe document markup never reaches the public page", () => {
  test.each([
    ["a script element", "<p>ok</p><script>alert(1)</script>"],
    ["an inline event handler", '<p onclick="steal()">ok</p>'],
    ["a javascript link", '<p><a href="javascript:steal()">x</a></p>'],
    ["a protocol-relative link", '<p><a href="//evil.example/x">x</a></p>'],
  ])("%s is rejected at write time and nothing is served", async (_name, body) => {
    const slug = `unsafe-${_name.replaceAll(" ", "-")}`;
    const error = await writeErr(CREATE, payload(slug, body, DOCUMENT));
    expectErrorIncludes(error, BODY_REJECTED_I18N_KEY);
    expect((await publicHtml(slug)).status).toBe(404);
  });

  test("a relative link survives into the rendered page, also on the cached second request", async () => {
    const body = '<p>See the <a href="/impressum">imprint</a></p>';
    await write(CREATE, payload("rel-link", body, DOCUMENT));
    const first = await publicHtml("rel-link");
    const second = await publicHtml("rel-link");
    expect(first.html).toContain('<a href="/impressum">imprint</a>');
    expect(second.html).toBe(first.html);
  });

  test("constructs the document model drops never appear, on the miss or the cached hit", async () => {
    const body =
      '<style>body{display:none}</style><div style="color:red" class="x"><span data-foo="1">kept text</span> <a href="/contact">contact</a></div>';
    await write(CREATE, payload("dropped-constructs", body, DOCUMENT));
    const first = await publicHtml("dropped-constructs");
    const second = await publicHtml("dropped-constructs");
    expect(first.status).toBe(200);
    expect(second.html).toBe(first.html);
    for (const page of [first.html, second.html]) {
      const html = page.slice(page.indexOf("<main data-tenant-content>"), page.indexOf("</main>"));
      expect(html).toContain("kept text");
      expect(html).toContain('href="/contact"');
      expect(html).not.toMatch(/<style|display:none|style="|class="x"|data-foo/);
    }
  });

  test("an update is rendered, not the cached previous version", async () => {
    await write(CREATE, payload("cache-bump", "<p>first body</p>", DOCUMENT));
    expect((await publicHtml("cache-bump")).html).toContain("first body");
    const row = await existingPage("cache-bump");
    await write(UPDATE, changesTo(row, { body: "<p>second body</p>" }));
    const { html } = await publicHtml("cache-bump");
    expect(html).toContain("second body");
    expect(html).not.toContain("first body");
  });
});
