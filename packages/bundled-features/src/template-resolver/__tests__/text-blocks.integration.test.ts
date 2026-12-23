import { describe, expect, test } from "bun:test";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createTemplateResolverFeature } from "../feature.ts";
import { executor } from "../handlers/shared.ts";
import { seedTextBlock } from "../seeding.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../table.ts";
import { SYSTEM_TENANT_ID, TEXT_BLOCK_KIND } from "../web/constants.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

const TENANT_EDITABLE = tenantEditableTemplates(
  ["text-block"],
  [
    "imprint",
    "privacy",
    "alt",
    "neu",
    "system-imprint-write",
    "about",
    "x",
    "override-target",
    "update-target",
    "updated",
    "evil-override",
    "ok",
    "shared-row",
    "first",
    "second",
    "edited",
    "string",
    "does-not-exist",
    "tenant-only",
    "system-imprint",
    "list-filter-block",
    "stub-page",
    "later-filled",
    "max-length-ok",
    "max-length-fail",
    "xss-test",
    "race-test",
    "from-a",
    "from-b",
    "fulfilled",
    "seed-test",
    "seed-skip",
    "from-write",
    "page-hero",
    "from-seed",
    "system-narrow",
    "own-only-block",
    "zz-sorted",
    "aa-sorted",
    "legacy-html-script",
    "legacy-html-clean",
  ],
);
const systemAdmin = TestUsers.systemAdmin;
const tenantAdmin = createTestUser({ id: 2, roles: ["TenantAdmin"] });
const normalUser = createTestUser({ id: 3 });

const feature = createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE });

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
const text = (slug: string, title: string, content: string | null) => ({
  slug,
  locale: "de",
  title,
  content,
});
const set = (payload: object, user = tenantAdmin) =>
  stack.http.writeOk(TemplateResolverHandlers.set, payload, user);
const setErr = (payload: object, user = tenantAdmin) =>
  stack.http.writeErr(TemplateResolverHandlers.set, payload, user);
const bySlug = <T = Record<string, unknown>>(slug: string, user = tenantAdmin, extra = {}) =>
  stack.http.queryOk<T>(TemplateResolverQueries.bySlug, { slug, locale: "de", ...extra }, user);
const byTenant = (payload = {}, user = tenantAdmin) =>
  stack.http.queryOk<{
    blocks: readonly { slug: string; content: string | null; modifiedAt?: unknown }[];
  }>(TemplateResolverQueries.byTenant, payload, user);
const seed = (
  slug: string,
  title: string,
  extra: Partial<Parameters<typeof seedTextBlock>[1]> = {},
) =>
  seedTextBlock(stack.db, {
    tenantId: tenantAdmin.tenantId,
    slug,
    locale: "de",
    title,
    ...extra,
  });
const storedRow = (slug: string, where: Record<string, unknown> = {}) =>
  fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
    tenantId: tenantAdmin.tenantId,
    slug,
    locale: "de",
    ...where,
  });

describe("text-blocks :: write", () => {
  test("TenantAdmin can create a text block", async () => {
    const result = await set(
      text("imprint", "Impressum", "## Angaben gemäß § 5 TMG\n\nAlex Morgan"),
    );
    expect(result).toMatchObject({ slug: "imprint", locale: "de", isNew: true });
  });

  test("set is idempotent — second call updates existing block", async () => {
    await set(text("privacy", "Datenschutz v1", "alt"));
    const result = await set(text("privacy", "Datenschutz v2", "neu"));
    expect(result).toMatchObject({ slug: "privacy", isNew: false });
    expect(await bySlug("privacy")).toMatchObject({ title: "Datenschutz v2", content: "neu" });
  });

  test("SystemAdmin can create text blocks for SYSTEM_TENANT (without TenantAdmin role)", async () => {
    // SystemAdmin has no implicit TenantAdmin, so the ACL must allow it or nobody sets platform texts.
    const result = await set(
      text("system-imprint-write", "System-Impressum", "## Plattform\n\nMarc"),
      systemAdmin,
    );
    expect(result).toMatchObject({ slug: "system-imprint-write", isNew: true });
  });

  test.each<[string, object, typeof tenantAdmin, string]>([
    [
      "normal User cannot create text blocks (access denied)",
      text("about", "Über", null),
      normalUser,
      "access_denied",
    ],
    [
      "invalid slug rejected by schema validation",
      text("Invalid Slug!", "x", null),
      tenantAdmin,
      "validation_error",
    ],
    [
      // Override is SystemAdmin-only, else tenant A's admin could overwrite tenant B's imprint.
      "TenantAdmin's tenantIdOverride attempt → 403 access_denied",
      {
        ...text("evil-override", "evil", null),
        tenantIdOverride: createTestUser({ id: 88 }).tenantId,
      },
      tenantAdmin,
      "access_denied",
    ],
    [
      "invalid lang rejected by schema validation",
      { ...text("ok", "x", null), locale: "DEUTSCH" },
      tenantAdmin,
      "validation_error",
    ],
  ])("%s", async (_name, payload, user, code) => {
    expectErrorIncludes(await setErr(payload, user), code);
  });

  test("SystemAdmin can write with tenantIdOverride to a different tenant (legal-pages use-case)", async () => {
    // Without the override the text lands on systemAdmin.tenantId, where legal-pages never reads it.
    const targetTenant = createTestUser({ id: 99 }).tenantId;
    const result = await set(
      {
        ...text("override-target", "Override-Test", "via tenantIdOverride"),
        tenantIdOverride: targetTenant,
      },
      systemAdmin,
    );
    expect(result).toMatchObject({ slug: "override-target", isNew: true });

    // The target is the SystemAdmin's own tenant, so a plain read returns the block.
    const read = await bySlug("override-target", systemAdmin);
    expect(read).toMatchObject({ slug: "override-target", title: "Override-Test" });

    const row = await storedRow("override-target", { tenantId: targetTenant });
    const events = await selectMany<{ tenantId: string; createdBy: string }>(
      stack.db,
      eventsTable,
      { aggregateId: row?.id },
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.tenantId).toBe(targetTenant);
    expect(events[0]?.createdBy).toBe(systemAdmin.id);
  });

  test("SystemAdmin can UPDATE with tenantIdOverride (regression: stream-lookup must use override-tenantId, not user.tenantId)", async () => {
    // The executor's user context must be remapped too, or the update's stream lookup hits
    // user.tenantId and fails with version_conflict; a create-only test never looks up a stream.
    const tenantIdOverride = createTestUser({ id: 77 }).tenantId;
    await set({ ...text("update-target", "v1", "first"), tenantIdOverride }, systemAdmin);
    const result = await set(
      { ...text("update-target", "v2", "updated"), tenantIdOverride },
      systemAdmin,
    );
    expect(result).toMatchObject({ slug: "update-target", isNew: false });

    const read = await bySlug("update-target", systemAdmin);
    expect(read).toMatchObject({ slug: "update-target", title: "v2", content: "updated" });
  });

  test("update only touches the editable columns — variableSchema/status survive a save", async () => {
    // set.write shares the table with template upserts; writing its whole field set on update
    // would reset variableSchema to {} and force status back to active.
    await set(text("shared-row", "v1", "first"));
    const row = await storedRow("shared-row", { kind: TEXT_BLOCK_KIND });
    await executor.update(
      {
        id: String(row!.id),
        version: row!.version,
        changes: { variableSchema: JSON.stringify({ firstName: "string" }), status: "archived" },
      },
      createSystemUser(tenantAdmin.tenantId),
      createTenantDb({
        db: stack.db,
        tenantId: tenantAdmin.tenantId,
        mode: "system",
        reason: "test seeds system-tenant text blocks",
      }),
    );

    await set(text("shared-row", "v2", "second"));

    expect(await storedRow("shared-row", { kind: TEXT_BLOCK_KIND })).toMatchObject({
      title: "v2",
      content: "second",
      variableSchema: JSON.stringify({ firstName: "string" }),
      status: "archived",
    });
  });
});

describe("text-blocks :: query (openToAll)", () => {
  test("by-slug returns existing block for matching tenant/lang", async () => {
    await seed("about", "Über uns", { content: "Wir sind ein Team." });
    expect(await bySlug("about")).toMatchObject({
      slug: "about",
      locale: "de",
      title: "Über uns",
      content: "Wir sind ein Team.",
    });
  });

  test("by-slug and by-tenant expose modifiedAt as an ISO timestamp once a block was edited", async () => {
    await set(text("edited", "v1", "first"));
    await set(text("edited", "v2", "second"));

    const block = await bySlug<{ modifiedAt?: unknown }>("edited");
    expect(typeof block.modifiedAt).toBe("string");
    expect(Number.isNaN(Date.parse(String(block.modifiedAt)))).toBe(false);

    const listed = (await byTenant()).blocks.find((b) => b.slug === "edited");
    expect(typeof listed?.modifiedAt).toBe("string");
  });

  test("by-slug returns null for missing block", async () => {
    expect(await bySlug("does-not-exist")).toBeFalsy();
  });

  test("by-slug isolates by tenant — other tenant's block invisible", async () => {
    const otherTenant = createTestUser({
      id: 99,
      tenantId: "11111111-1111-4111-8111-111111111111",
      roles: ["TenantAdmin"],
    });
    await seed("tenant-only", "Tenant-A only");
    expect(await bySlug("tenant-only", otherTenant)).toBeNull();
  });

  test("by-slug works for SystemAdmin scoped to system tenant", async () => {
    await seed("system-imprint", "System-Impressum", {
      tenantId: systemAdmin.tenantId,
      content: "Plattform-Betreiber",
    });
    const result = await bySlug("system-imprint", systemAdmin);
    expect(result).toMatchObject({ title: "System-Impressum" });
  });

  test("list can filter by the text-block kind", async () => {
    await seed("list-filter-block", "Filterbar", { content: "Block" });
    const rows = await stack.http.queryOk<Array<{ slug: string; kind: string }>>(
      TemplateResolverQueries.list,
      { kind: TEXT_BLOCK_KIND, includeSystem: false },
      tenantAdmin,
    );
    expect(rows.map((row) => row.slug)).toContain("list-filter-block");
    expect(rows.every((row) => row.kind === TEXT_BLOCK_KIND)).toBe(true);
  });

  test("a SystemAdmin's read override narrows to SYSTEM_TENANT_ID and refuses any other tenant", async () => {
    await set(
      { ...text("system-narrow", "System", "aus system"), tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    );
    await set(text("own-only-block", "Own", "eigen"), systemAdmin);

    const override = { tenantIdOverride: SYSTEM_TENANT_ID };
    const read = await bySlug("system-narrow", systemAdmin, override);
    expect(read).toMatchObject({ content: "aus system" });

    const listed = await byTenant(override, systemAdmin);
    const listedSlugs = listed.blocks.map((block) => block.slug);
    expect(listedSlugs).toContain("system-narrow");
    expect(listedSlugs).not.toContain("own-only-block");

    const foreignTenant = createTestUser({ id: 98, tenantId: testTenantId(2) }).tenantId;
    const bySlugErr = await stack.http.queryErr(
      TemplateResolverQueries.bySlug,
      { slug: "system-narrow", locale: "de", tenantIdOverride: foreignTenant },
      systemAdmin,
    );
    expectErrorIncludes(bySlugErr, "validation_error");
    const byTenantErr = await stack.http.queryErr(
      TemplateResolverQueries.byTenant,
      { tenantIdOverride: foreignTenant },
      systemAdmin,
    );
    expectErrorIncludes(byTenantErr, "validation_error");
  });

  test("by-tenant lists text blocks with their body, sorted by slug and locale", async () => {
    await set(text("zz-sorted", "Z", "z"));
    await set(text("aa-sorted", "A", "a"));
    const sorted = (await byTenant()).blocks.filter((block) => block.slug.endsWith("-sorted"));
    expect(sorted).toMatchObject([
      { slug: "aa-sorted", content: "a" },
      { slug: "zz-sorted", content: "z" },
    ]);
  });

  test("stored html bodies from before the write gate are served sanitized or withheld", async () => {
    await seed("legacy-html-script", "Alt mit Script", {
      contentFormat: "html",
      content: "<p>Hi</p><script>alert(1)</script>",
    });
    await seed("legacy-html-clean", "Alt sauber", {
      contentFormat: "html",
      content: "<p>Hallo <strong>Welt</strong></p>",
    });

    const rejected = await bySlug("legacy-html-script");
    expect(rejected["content"]).toBeNull();
    expect(rejected["contentFormat"]).toBe("html");

    const clean = await bySlug<{ content: string | null }>("legacy-html-clean");
    expect(clean.content).toContain("<strong>Welt</strong>");

    const { blocks } = await byTenant();
    expect(blocks.find((b) => b.slug === "legacy-html-script")?.content).toBeNull();
    expect(blocks.find((b) => b.slug === "legacy-html-clean")?.content).toContain(
      "<strong>Welt</strong>",
    );
    expect(JSON.stringify(blocks)).not.toContain("<script");
  });
});

describe("text-blocks :: edge-cases", () => {
  test("body=null roundtrip — set + query returns null body", async () => {
    await set(text("stub-page", "Wird noch gefüllt", null));
    const fetched = await bySlug("stub-page");
    expect(fetched).toMatchObject({ title: "Wird noch gefüllt", content: null });
  });

  test("body=null can be set to a string via update", async () => {
    await set(text("later-filled", "Stub", null));
    await set(text("later-filled", "Stub", "Inhalt"));
    expect((await bySlug("later-filled"))["content"]).toBe("Inhalt");
  });

  test("body just below max-length (200k characters) is accepted", async () => {
    const result = await set(text("max-length-ok", "Max", "a".repeat(200_000)));
    expect(result).toMatchObject({ slug: "max-length-ok", isNew: true });
  });

  test("body over max-length (200k+1 characters) → validation_error", async () => {
    const error = await setErr(text("max-length-fail", "Over", "a".repeat(200_001)));
    expectErrorIncludes(error, "validation_error");
  });

  test("body with XSS payload is stored unchanged (Markdown renderer is responsible for escaping)", async () => {
    // Markdown is stored 1:1; consumers decide on sanitizing (legal-pages/README.md, XSS section).
    const xssPayload = "## Title\n\n<script>alert('xss')</script>\n\nText.";
    await set(text("xss-test", "XSS", xssPayload));
    expect((await bySlug("xss-test"))["content"]).toBe(xssPayload);
  });

  test("html text-block bodies with script or event handlers are rejected, not stored", async () => {
    for (const content of ["<p>Hi</p><script>alert(1)</script>", '<p onclick="x()">Bye</p>']) {
      const payload = text("xss-test", "XSS html", content);
      const error = await setErr({ ...payload, locale: "en", contentFormat: "html" });
      expect(error.code).toBe("validation_error");
    }
    expect(await storedRow("xss-test", { locale: "en" })).toBeUndefined();
  });

  test("concurrent set on the same (tenantId, slug, lang) — at least one succeeds", async () => {
    // fetchOne+update is not atomic: the executor's version check may reject one writer with
    // version_conflict, but at least one must go through.
    await set(text("race-test", "Initial", "v1"));
    const results = await Promise.allSettled([
      set(text("race-test", "A", "from-a")),
      set(text("race-test", "B", "from-b")),
    ]);
    const succeeded = results.filter((r) => r.status === "fulfilled").length;
    expect(succeeded).toBeGreaterThanOrEqual(1);

    // No partial state.
    const fetched = await bySlug("race-test");
    expect(["from-a", "from-b", "v1"]).toContain(fetched["content"] as string);
  });
});

describe("text-blocks :: seedTextBlock", () => {
  test('ifExists="update" overwrites existing row (same aggregate id)', async () => {
    const a = await seed("seed-test", "v1", { content: "alt" });
    const b = await seed("seed-test", "v2", { content: "neu", ifExists: "update" });
    expect(a.id).toBe(b.id);
  });

  test('default ifExists="skip" does not overwrite on re-boot', async () => {
    await seed("seed-skip", "Initial", { content: "from seed" });
    await seed("seed-skip", "User edit", { content: "from admin", ifExists: "update" });
    await seed("seed-skip", "Seed again", { content: "would overwrite" });

    const row = await storedRow("seed-skip", { kind: TEXT_BLOCK_KIND });
    expect(row).toMatchObject({ title: "User edit", content: "from admin", version: 2 });

    const events = await selectMany(stack.db, eventsTable, { aggregateId: String(row!.id) });
    expect(events).toHaveLength(2);
    // Sorted: selectMany has no ORDER BY and both events share a timestamp.
    expect(events.map((e) => e["type"]).sort()).toEqual([
      "template-resource.created",
      "template-resource.updated",
    ]);
  });

  // Deliberate drift: seedTextBlock is system-trusted and skips slugSchema (legal-pages seeds use
  // "page:index:hero.title"), set.write enforces kebab-only. Adding seed validation would break
  // those app seeds until a `folder` field replaces the ":" separator.
  test("seedTextBlock + set.write drift: `:`-slugs are seed-only, set.write rejects them", async () => {
    const seeded = await seed("page:hero", "Seeded", { content: "from-seed" });
    expect(seeded.id).toBeDefined();

    const error = await setErr(text("page:hero", "User-edit", "from-write"));
    expectErrorIncludes(error, "validation_error");
  });

  test("seedTextBlock + set.write parity: kebab-only Slugs durchlaufen beide Pfade", async () => {
    await seed("page-hero", "Seeded", { content: "from-seed" });
    const result = await set(text("page-hero", "User-edit", "from-write"));
    expect(result["slug"]).toBe("page-hero");
  });
});
