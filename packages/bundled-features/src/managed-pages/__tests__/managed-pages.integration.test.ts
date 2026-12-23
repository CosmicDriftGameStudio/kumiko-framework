import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import {
  BRANDING_QN,
  BRANDING_TOKENS_QUERY_QN,
  createBrandingCssFeature,
  createBrandingFeature,
} from "../../branding/index.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createManagedPagesFeature } from "../feature.ts";
import { seedPage } from "../seeding.ts";
import { type PageRow, pagesTable } from "../table.ts";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";

// Authenticated admin author. Without an explicit `tenantId`, `createTestUser`
// uses the default tenant and only varies the user ID; `otherAdmin` therefore
// needs an explicit, distinct `tenantId` for cross-tenant isolation.
const tenantAdmin = createTestUser({ id: 10, roles: ["TenantAdmin"] });
const otherAdmin = createTestUser({
  id: 11,
  roles: ["TenantAdmin"],
  tenantId: "33333333-3333-4333-8333-333333333333",
});
const normalUser = createTestUser({ id: 12 });

// Frozen only by the rate-limit test: no token refills while the 61 requests run.
let frozenNowMs: number | undefined;

// Host → tenant: a.* → A, b.* → B, otherwise no tenant (404). This models
// publicstatus' and studios' subdomain resolution.
function tenantByHost(host: string): string | null {
  if (host.startsWith("a.")) return TENANT_A;
  if (host.startsWith("b.")) return TENANT_B;
  return null;
}

const knownTenant = async (id: string) => id === TENANT_A || id === TENANT_B;

const managed = createManagedPagesFeature({ resolveApexTenant: tenantByHost });

// managed-pages requires config + branding — both must be in the stack and `ctx.config` wired.
const configFeature = createConfigFeature();

const stack = setupTestStackForSuite(() => {
  // No defaultTenantId: it enables single-tenant mode and would reject the
  // per-page X-Tenant (≠ default) with 400 tenant_mismatch. Multi-tenant mode
  // uses the X-Tenant header (clientTenant wins), and tenantExists validates it.
  // This mirrors publicstatus' host-based tenantResolver without a fixed default.
  const resolver = createConfigResolver();

  return {
    features: [configFeature, createBrandingFeature(), managed],
    rateLimitNowMs: () => frozenNowMs ?? Date.now(),
    anonymousAccess: { tenantExists: knownTenant },
    // Wire ctx.config() so the branding query resolves the (X-Tenant) tenant's
    // branding cascade. Branding keys are not encrypted → no encryption needed.
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
  };
});

async function seed(
  slug: string,
  title: string,
  body: string,
  { tenantId = TENANT_A, published = true, db = stack.db } = {},
): Promise<void> {
  await seedPage(db, { tenantId, slug, lang: "en", title, body, published });
}

async function htmlOf(url: string, app = stack.app): Promise<string> {
  return (await app.request(url)).text();
}

async function publicRead(slug: string) {
  return stack.http.queryOk<{ title: string } | null>(
    "managed-pages:query:by-slug",
    { slug, lang: "en" },
    tenantAdmin,
  );
}

async function pageIdBySlug(slug: string): Promise<string> {
  const list = await stack.http.queryOk<{ rows: Array<{ id: string; slug: string }> }>(
    "managed-pages:query:page:list",
    {},
    tenantAdmin,
  );
  const id = list.rows.find((row) => row.slug === slug)?.id;
  if (!id) throw new Error(`${slug} page not listed`);
  return id;
}

async function pageDetail(id: string) {
  return stack.http.queryOk<{ title: string; published: boolean; version: number }>(
    "managed-pages:query:page:detail",
    { id },
    tenantAdmin,
  );
}

async function expectHostsServeOwnTenant(app = stack.app) {
  const a = await htmlOf("http://a.example.com/p/about", app);
  const b = await htmlOf("http://b.example.com/p/about", app);
  expect(a).toContain("About A");
  expect(a).not.toContain("About B");
  expect(b).toContain("About B");
  expect(b).not.toContain("About A");
}

beforeAll(async () => {
  await seed("about", "About A", "# Hello from **A**");
  await seed("secret", "Secret A", "draft only", { published: false });
  await seed("about", "About B", "# Hello from **B**", { tenantId: TENANT_B });
});

afterEach(async () => {
  frozenNowMs = undefined;
  await stack.redis.flushNamespace();
});

describe("managed-pages :: server-render route rate limit", () => {
  // by-slug allows 60 calls per IP and window; the 61st must answer 429 with
  // Retry-After, not degrade to 503 "page unavailable".
  test("exhausted bucket → 429 with Retry-After", async () => {
    await stack.redis.flushNamespace();
    const frozenAtMs = Date.now();
    frozenNowMs = frozenAtMs;
    for (let i = 0; i < 60; i++) {
      const res = await stack.app.request("http://a.example.com/p/about");
      expect(res.status).toBe(200);
    }
    const blocked = await stack.app.request("http://a.example.com/p/about");
    expect(blocked.status).toBe(429);
    const retryAfterSeconds = Number(blocked.headers.get("retry-after"));
    expect(retryAfterSeconds).toBeGreaterThan(0);

    frozenNowMs = frozenAtMs + retryAfterSeconds * 1000;
    const afterRefill = await stack.app.request("http://a.example.com/p/about");
    expect(afterRefill.status).toBe(200);
  });
});

describe("managed-pages :: server-render route", () => {
  test("published Page → 200 with rendered Markdown", async () => {
    const res = await stack.app.request("http://a.example.com/p/about");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("About A");
    expect(html).toContain("<strong>A</strong>");
    expect(html).toContain('lang="en"');
  });

  test.each<[string, string]>([
    ["Draft (unpublished) for anonymous visitors", "http://a.example.com/p/secret"],
    ["unbekannter Slug", "http://a.example.com/p/nope"],
    ["Host without Tenant (resolveApexTenant null)", "http://unknown.example.com/p/about"],
  ])("%s → 404", async (_name, url) => {
    expect((await stack.app.request(url)).status).toBe(404);
  });
});

describe("managed-pages :: Cross-Tenant-Isolation", () => {
  test("the same slug serves the respective tenant content per host", async () => {
    await expectHostsServeOwnTenant();
  });
});

describe("managed-pages :: Cache + Security-Header", () => {
  test("Vary: Host + CSP/Hardening-Header + revalidate cache", async () => {
    const res = await stack.app.request("http://a.example.com/p/about");
    expect(res.headers.get("vary")).toBe("Host");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, must-revalidate");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.headers.get("content-security-policy")).toContain("script-src 'none'");
    expect(res.headers.get("content-security-policy")).toContain("form-action 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("If-None-Match → 304 when page unchanged", async () => {
    const first = await stack.app.request("http://a.example.com/p/about");
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();
    const second = await stack.app.request("http://a.example.com/p/about", {
      headers: { "if-none-match": etag ?? "" },
    });
    expect(second.status).toBe(304);
  });

  test("HEAD → 200 without body, etag present", async () => {
    // legal-pages got this HEAD-early-exit test alongside its identical
    // Cache/Header pattern; managed-pages received the same HEAD codepath
    // in the same PR but not the test.
    const res = await stack.app.request("http://a.example.com/p/about", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(res.headers.get("etag")).toBeTruthy();
  });
});

describe("managed-pages :: XSS hardening", () => {
  test("<script> in Page body is escaped", async () => {
    await seed("xss", "XSS", "## Test\n\n<script>window.x=1</script>\n\nok");
    const res = await stack.app.request("http://a.example.com/p/xss");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain("<script>window.x=1</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("managed-pages :: Admin-Screens registriert", () => {
  test("entityList + entityEdit Screens are declared in the feature", () => {
    const ids = Object.keys(managed.screens);
    expect(ids).toContain("page-list");
    expect(ids).toContain("page-edit");
  });
});

describe("managed-pages :: Convention-CRUD (Admin-Authoring)", () => {
  test("create → list → detail → update(publish) → public-read → delete", async () => {
    await stack.http.writeOk(
      "managed-pages:write:page:create",
      { slug: "crud", lang: "en", title: "CRUD", body: "# Body", published: false },
      tenantAdmin,
    );

    // Retrieve the ID from the list so this test does not depend on the create
    // response shape.
    const id = await pageIdBySlug("crud");
    const detail = await pageDetail(id);
    expect(detail).toMatchObject({ title: "CRUD", published: false });

    // The published-only public query does not expose drafts.
    expect(await publicRead("crud")).toBeFalsy();

    await stack.http.writeOk(
      "managed-pages:write:page:update",
      { id, version: detail.version, changes: { published: true, title: "CRUD v2" } },
      tenantAdmin,
    );
    expect(await publicRead("crud")).toMatchObject({ title: "CRUD v2" });

    await stack.http.writeOk("managed-pages:write:page:delete", { id }, tenantAdmin);
    expect(await pageDetail(id)).toBeFalsy();
  });

  test("regular User cannot create (access_denied)", async () => {
    const error = await stack.http.writeErr(
      "managed-pages:write:page:create",
      { slug: "denied", lang: "en", title: "x", body: null },
      normalUser,
    );
    expectErrorIncludes(error, "access_denied");
  });

  test("Cross-Tenant-Isolation: List shows only its own Pages", async () => {
    await stack.http.writeOk(
      "managed-pages:write:page:create",
      { slug: "tenant-a-only", lang: "en", title: "A only", body: "x", published: false },
      tenantAdmin,
    );
    const otherList = await stack.http.queryOk<{ rows: Array<{ slug: string }> }>(
      "managed-pages:query:page:list",
      {},
      otherAdmin,
    );
    expect(otherList.rows.some((r) => r.slug === "tenant-a-only")).toBe(false);
  });
});

describe("managed-pages :: set (Provisioning-API)", () => {
  test("idempotenter slug-keyed Upsert + preserve-on-omit (published)", async () => {
    const set = (input: { title: string; body: string; published?: boolean }) =>
      stack.http.writeOk<{ isNew: boolean }>(
        "managed-pages:write:set",
        { slug: "prov", lang: "en", ...input },
        tenantAdmin,
      );

    expect(await set({ title: "Prov v1", body: "a", published: true })).toMatchObject({
      isNew: true,
    });
    // The second call updates the same slug+lang; omitting published preserves its value.
    expect(await set({ title: "Prov v2", body: "b" })).toMatchObject({ isNew: false });

    // published survived the omission: the public query returns the new title.
    expect(await publicRead("prov")).toMatchObject({ title: "Prov v2" });
  });
});

// The SystemAdmin-only `tenantIdOverride` cross-tenant write path had zero
// coverage: not the happy path, not the access guard, not the
// documented `executorUser`-rebase fix (the override must rebase the executor's
// tenant or getStreamVersion runs against the wrong tenant → version_conflict
// on the second write).
describe("managed-pages :: set with tenantIdOverride (cross-tenant, SystemAdmin)", () => {
  const sysAdmin = createTestUser({ id: 40, roles: ["SystemAdmin"] }); // distinct tenant

  test("(a) SystemAdmin override writes the row under the TARGET tenant", async () => {
    const res = await stack.http.writeOk<{ isNew: boolean }>(
      "managed-pages:write:set",
      {
        slug: "sys-cross",
        lang: "en",
        title: "Cross-tenant by system",
        body: "x",
        published: true,
        tenantIdOverride: TENANT_A,
      },
      sysAdmin,
    );
    expect(res).toMatchObject({ isNew: true });

    // The persisted row carries TENANT_A — not the SystemAdmin's own tenant.
    const row = await fetchOne<PageRow>(stack.db, pagesTable, {
      tenantId: TENANT_A,
      slug: "sys-cross",
      lang: "en",
    });
    expect(row?.tenantId).toBe(TENANT_A);
    expect(row?.title).toBe("Cross-tenant by system");

    // The stream lives in the target tenant while the operator stays the actor.
    const events = await selectMany<{ tenantId: string; createdBy: string }>(
      stack.db,
      eventsTable,
      { aggregateId: row?.id },
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.tenantId).toBe(TENANT_A);
    expect(events[0]?.createdBy).toBe(sysAdmin.id);

    // End-to-end: it renders under a.* (TENANT_A) and is absent under b.*.
    const aHtml = await htmlOf("http://a.example.com/p/sys-cross");
    expect(aHtml).toContain("Cross-tenant by system");
    const bRes = await stack.app.request("http://b.example.com/p/sys-cross");
    expect(bRes.status).toBe(404);
  });

  test("(b) non-SystemAdmin with tenantIdOverride → access_denied", async () => {
    const error = await stack.http.writeErr(
      "managed-pages:write:set",
      { slug: "sneak", lang: "en", title: "x", body: "y", tenantIdOverride: TENANT_B },
      tenantAdmin, // TenantAdmin, NOT SystemAdmin
    );
    expectErrorIncludes(error, "access_denied");
    expect(JSON.stringify(error)).toContain("tenant_override_requires_system_admin");

    // The write was rejected — no row leaked into TENANT_B.
    const leaked = await fetchOne<PageRow>(stack.db, pagesTable, {
      tenantId: TENANT_B,
      slug: "sneak",
      lang: "en",
    });
    expect(leaked).toBeFalsy();
  });

  test("(c) SystemAdmin override on an EXISTING page updates it — no version_conflict", async () => {
    // First override-write creates the row under TENANT_A.
    const set = (input: { title: string; body: string; published?: boolean }) =>
      stack.http.writeOk<{ isNew: boolean }>(
        "managed-pages:write:set",
        { slug: "sys-rebase", lang: "en", ...input, tenantIdOverride: TENANT_A },
        sysAdmin,
      );
    await set({ title: "v1", body: "a", published: true });

    // Second override-write must hit the UPDATE path. Two prior bugs broke this:
    // (1) the existing-check used the tenant-scoped ctx.db → blind to the target
    // tenant's row → create → unique_violation; (2) even reaching update,
    // getStreamVersion ran against the executor's tenant → version_conflict.
    // The fix reads the existing row through the unscoped runner AND rebases the
    // executor user to the override tenant.
    expect(await set({ title: "v2", body: "b" })).toMatchObject({ isNew: false });

    const html = await htmlOf("http://a.example.com/p/sys-rebase");
    expect(html).toContain("v2");
  });
});

describe("managed-pages :: by-tenant-published (Discovery-Query)", () => {
  // tenantAdmin/otherAdmin operate under other tenants than TENANT_A/TENANT_B.
  const pageAdminA = createTestUser({ id: 14, roles: ["TenantAdmin"], tenantId: TENANT_A });
  const pageAdminB = createTestUser({ id: 15, roles: ["TenantAdmin"], tenantId: TENANT_B });
  type Pages = { pages: Array<{ slug: string; lang: string; title: string }> };
  const published = (payload: Record<string, unknown>, user: typeof pageAdminA) =>
    stack.http.queryOk<Pages>("managed-pages:query:by-tenant-published", payload, user);

  test("lists only published Pages for the Tenant, SQL-filtered (Drafts omitted)", async () => {
    const slugs = (await published({}, pageAdminA)).pages.map((p) => p.slug);
    expect(slugs).toContain("about");
    expect(slugs).not.toContain("secret");
  });

  test.each<[string, Record<string, unknown>]>([
    ["TENANT_B sees only its own Slugs, none from TENANT_A", {}],
    ["an override in the payload is no field", { tenantIdOverride: TENANT_A }],
  ])("Cross-Tenant-Isolation: %s", async (_name, payload) => {
    const res = await published(payload, pageAdminB);
    expect(res.pages).toEqual([expect.objectContaining({ slug: "about", title: "About B" })]);
  });
});

describe("managed-pages :: by-tenant-published ordering and columns", () => {
  const TENANT_SORT = "44444444-4444-4444-8444-444444444444";
  const sortAdmin = createTestUser({ id: 16, roles: ["TenantAdmin"], tenantId: TENANT_SORT });

  test("returns published pages sorted by slug with only the discovery columns", async () => {
    const tenantId = TENANT_SORT;
    await seed("zeta", "Zeta", "z", { tenantId });
    await seed("alpha", "Alpha", "a", { tenantId });
    await seed("hidden", "Hidden", "h", { tenantId, published: false });
    const res = await stack.http.queryOk<{ pages: Array<Record<string, unknown>> }>(
      "managed-pages:query:by-tenant-published",
      {},
      sortAdmin,
    );
    expect(res.pages.map((p) => p["slug"])).toEqual(["alpha", "zeta"]);
    expect(Object.keys(res.pages[0] ?? {}).sort()).toEqual(["lang", "slug", "title", "updatedAt"]);
  });
});

describe("managed-pages :: page field rules on every write path", () => {
  const create = "managed-pages:write:page:create";

  test.each<[string, string, Record<string, unknown>, string]>([
    ["create rejects a slug that is not kebab-case", create, { slug: "Foo Bar" }, "slug"],
    ["create rejects a malformed lang", create, { slug: "valid-lang", lang: "xx_YY" }, "lang"],
    [
      "create rejects a non-https ogImage",
      create,
      { slug: "og-js", ogImage: "javascript:alert(1)" },
      "ogImage",
    ],
    [
      "set rejects an http ogImage",
      "managed-pages:write:set",
      { slug: "set-og", body: null, ogImage: "http://insecure.example/og.png" },
      "ogImage",
    ],
  ])("%s", async (_name, handler, overrides, field) => {
    const error = await stack.http.writeErr(
      handler,
      { lang: "en", title: "x", body: "x", ...overrides },
      tenantAdmin,
    );
    expectErrorIncludes(error, field);
  });

  test("update rejects a bad slug in changes", async () => {
    await stack.http.writeOk(
      create,
      {
        slug: "og-ok",
        lang: "en",
        title: "x",
        body: "x",
        ogImage: "https://cdn.example.com/og.png",
      },
      tenantAdmin,
    );
    const id = await pageIdBySlug("og-ok");
    const { version } = await pageDetail(id);
    const error = await stack.http.writeErr(
      "managed-pages:write:page:update",
      { id, version, changes: { slug: "Bad Slug" } },
      tenantAdmin,
    );
    expectErrorIncludes(error, "slug");
  });
});

describe("managed-pages :: Branding (Config + Render)", () => {
  // config:write:set derives tenantId from user.tenantId, so tenant-specific
  // admins store branding for TENANT_A or TENANT_B (hosts a.*/b.*).
  const adminA = createTestUser({ id: 20, roles: ["TenantAdmin"], tenantId: TENANT_A });
  const adminB = createTestUser({ id: 21, roles: ["TenantAdmin"], tenantId: TENANT_B });
  const setBranding = (key: string, value: string, user = adminA) =>
    stack.http.writeOk("config:write:set", { key, value }, user);
  const tokens = (user = adminA) =>
    stack.http.queryOk<{ siteUrl: string; title: string }>(BRANDING_TOKENS_QUERY_QN, {}, user);

  test("managed-pages no longer registers the branding-settings screen (it lives in branding)", () => {
    expect(Object.keys(managed.screens)).not.toContain("branding-settings");
  });

  test("Custom-CSS-Key NOT registered without allowCustomCss (fail-closed-by-construction)", async () => {
    // With allowCustomCss=false, the custom-css key is not registered and
    // writes are rejected. This preserves the fail-closed behavior if keys are
    // ever registered unconditionally.
    const error = await stack.http.writeErr(
      "config:write:set",
      { key: BRANDING_QN.customCss, value: ".x { color: red; }" },
      adminA,
    );
    expect(error).toMatchObject({
      code: "not_found",
      httpStatus: 404,
      i18nKey: "config.errors.unknownKey",
    });
  });

  test("valid Branding (Hex + https + Preset) is set and applied in rendering", async () => {
    await setBranding(BRANDING_QN.accentColor, "#ff8800");
    await setBranding(BRANDING_QN.logoUrl, "https://cdn-a.example.com/logo.png");
    await setBranding(BRANDING_QN.title, "Acme A");
    await setBranding(BRANDING_QN.layoutPreset, "wide");
    await setBranding(BRANDING_QN.description, "Acme status and docs");

    const html = await htmlOf("http://a.example.com/p/about");
    // Scoped :root override with the accent color and preset max-width.
    expect(html).toContain('<style id="tenant-theme">');
    expect(html).toContain("--accent:#ff8800");
    expect(html).toContain("--page-max-width:1100px");
    // Logo + Titel im Branding-Header
    expect(html).toContain('src="https://cdn-a.example.com/logo.png"');
    expect(html).toContain("Acme A");
    // The branding description becomes site-default metadata because "about" has none.
    expect(html).toContain('<meta name="description" content="Acme status and docs">');
  });

  test.each<[string, string, string]>([
    [
      "Accent color that is not hex (CSS injection attempt)",
      BRANDING_QN.accentColor,
      "red; } body{display:none}",
    ],
    ["non-https Logo-URL", BRANDING_QN.logoUrl, "http://insecure.example.com/logo.png"],
    ["overlong Title (>200, Server length cap)", BRANDING_QN.title, "x".repeat(201)],
  ])("%s → Write rejected", async (_name, key, value) => {
    const error = await stack.http.writeErr("config:write:set", { key, value }, adminA);
    expectErrorIncludes(error, "invalid_format");
  });

  test("empty value (clear) is allowed — Pattern allow-empty", async () => {
    await setBranding(BRANDING_QN.siteUrl, "https://acme.test");
    await setBranding(BRANDING_QN.siteUrl, "");
    expect((await tokens()).siteUrl).toBe("");
  });

  test("Cross-Tenant-Isolation: TENANT_A Branding does not leak to TENANT_B", async () => {
    await setBranding(BRANDING_QN.accentColor, "#0033cc", adminB);
    const htmlB = await htmlOf("http://b.example.com/p/about");
    expect(htmlB).toContain("--accent:#0033cc");
    expect(htmlB).not.toContain("#ff8800");
    expect(htmlB).not.toContain("cdn-a.example.com");
    expect(htmlB).not.toContain("Acme A");
  });

  // createSystemUser(tenant) is the exact identity ctx.systemWriteAs injects
  // (roles=[SYSTEM_ROLE]) and stack.dispatcher the command path it drives, so a
  // provisioning seed must pass the write-role of the REAL config:write:set.
  test("system executor provisions a branding key (systemWriteAs path), read back per tenant", async () => {
    const res = await stack.dispatcher.write(
      "config:write:set",
      { key: BRANDING_QN.title, value: "Provisioned by system" },
      createSystemUser(TENANT_A),
    );
    expect(res.isSuccess).toBe(true);

    expect((await tokens()).title).toBe("Provisioned by system");
    // The provisioned value lands on TENANT_A only — not leaked to TENANT_B.
    expect((await tokens(adminB)).title).not.toBe("Provisioned by system");
  });
});

// Separate stack with allowCustomCss:true and the companion toggle feature. The
// per-tenant gate is simulated through `effectiveFeatures`: TENANT_A enables
// `branding-css`, while TENANT_B disables it: same app opt-in
// (allowCustomCss), different operator/tier toggle. This verifies end-to-end
// rendering, the kill switch, and that the render sanitizer catches values that
// bypassed the write-path validation.
describe("managed-pages :: Custom CSS (gated, sanitized render)", () => {
  const cssAdminA = createTestUser({ id: 30, roles: ["TenantAdmin"], tenantId: TENANT_A });
  const cssAdminB = createTestUser({ id: 31, roles: ["TenantAdmin"], tenantId: TENANT_B });

  const managedWithCss = createManagedPagesFeature({ resolveApexTenant: tenantByHost });
  const brandingWithCss = createBrandingFeature({ allowCustomCss: true });
  const cssGate = createBrandingCssFeature();
  const cssConfigFeature = createConfigFeature();

  const cssStack = setupTestStackForSuite(() => {
    const resolver = createConfigResolver();

    return {
      features: [cssConfigFeature, brandingWithCss, managedWithCss, cssGate],
      anonymousAccess: { tenantExists: knownTenant },
      // Per-Tenant-Toggle: A enabled, B disabled.
      effectiveFeatures: (tid) =>
        tid === TENANT_A
          ? new Set(["config", "branding", "managed-pages", "branding-css"])
          : new Set(["config", "branding", "managed-pages"]),
      extraContext: ({ registry }) => ({
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      }),
    };
  });

  const setCss = (value: string, user = cssAdminA) =>
    cssStack.http.writeOk("config:write:set", { key: BRANDING_QN.customCss, value }, user);

  beforeAll(async () => {
    const db = cssStack.db;
    await seed("about", "About A", "# A", { db });
    await seed("about", "About B", "# B", { db, tenantId: TENANT_B });
  });

  test("custom-css Config-Key is registered when allowCustomCss (Write ok)", async () => {
    await setCss(".note { color: red; }");
    // The branding query returns the raw customCss, proving both that the key is
    // registered and that its value persists—not merely that the write succeeds.
    const branding = await cssStack.http.queryOk<{ customCss?: string }>(
      BRANDING_TOKENS_QUERY_QN,
      {},
      cssAdminA,
    );
    expect(branding.customCss).toContain(".note");
  });

  test("Gate AN: Tenant-CSS gescoped in <style data-tenant-css> gerendert", async () => {
    await setCss(".note { color: rebeccapurple; }");
    const html = await htmlOf("http://a.example.com/p/about", cssStack.app);
    expect(html).toContain("<style data-tenant-css>");
    expect(html).toContain("[data-tenant-content] .note");
    expect(html).toContain("color: rebeccapurple");
    expect(html).toContain("<main data-tenant-content>");
    // full containment (position/isolation + overflow clip) ships in the
    // tenant-css block, only alongside tenant CSS — boxes + clips tenant paint
    // off host chrome.
    expect(html).toContain("[data-tenant-content]{position:relative;isolation:isolate}");
    expect(html).toContain("[data-tenant-content]{overflow:hidden}");
  });

  test("stored attack CSS is sanitized during rendering (Write-Gate-Bypass defense)", async () => {
    // The length-cap pattern permits storage; the render sanitizer is the actual
    // allowlist gate, so each attack vector is tested separately.
    const attack =
      ".evil { position: fixed; top: 0; } .ok { color: red; } @import url('http://evil.test');";
    await setCss(attack);
    const html = await htmlOf("http://a.example.com/p/about", cssStack.app);
    expect(html).not.toContain("position: fixed");
    expect(html).not.toContain("@import");
    expect(html).not.toContain("evil.test");
    // The one safe rule survives, scoped to tenant content.
    expect(html).toContain("[data-tenant-content] .ok");
    expect(html).toContain("color: red");
  });

  test("Gate OFF (Toggle off for Tenant B): no Tenant CSS despite stored value", async () => {
    await setCss(".note { color: red; }", cssAdminB);
    const html = await htmlOf("http://b.example.com/p/about", cssStack.app);
    expect(html).not.toContain("<style data-tenant-css>");
    expect(html).not.toContain("[data-tenant-content] .note");
    // no tenant CSS → no clip (plain pages keep normal overflow for wide content)
    expect(html).not.toContain("overflow:hidden");
  });

  test("configEdit-Screen displays the customCss field when allowCustomCss", () => {
    const screen = brandingWithCss.screens["branding-settings"];
    expect(screen).toBeTruthy();
    expect(JSON.stringify(screen)).toContain(BRANDING_QN.customCss);
  });
});

// resolverTrust: "authoritative": this suite wires a real host-based
// anonymousAccess. It uses tenantResolver rather than only tenantExists, matching
// the configuration used by publicstatus/show-pony.
//
// An internal self-fetch (the former app.fetch path) has no Host header; the host
// exists only in the request URL. A resolver that, like publicstatus' real
// resolver, reads only c.req.header("host") therefore resolves null for the
// internal request. With resolverTrust: "authoritative", there is no client-tenant
// fallback, producing tenant_required and then "page unavailable" 503 even though
// the outer request resolved the tenant correctly. systemQuery (see feature.ts)
// removes the internal HTTP round trip and passes the resolved tenantId in-process.
// The fallback-free resolver and systemQuery path verify this behavior end to end.
describe("managed-pages :: resolverTrust authoritative (host-based, as in publicstatus/show-pony)", () => {
  const authManaged = createManagedPagesFeature({ resolveApexTenant: tenantByHost });
  const authConfigFeature = createConfigFeature();

  const authStack = setupTestStackForSuite(() => {
    const resolver = createConfigResolver();

    return {
      features: [authConfigFeature, createBrandingFeature(), authManaged],
      anonymousAccess: {
        // No URL fallback—this mirrors publicstatus' real resolver
        // (resolveSubdomain(c.req.header("Host") ?? "")). An internal
        // self-fetch has no Host header; the host exists only in the URL, not
        // in Headers, so a header-only resolver returns null. A URL fallback
        // would mask this bug.
        tenantResolver: (c) => tenantByHost(c.req.header("host") ?? ""),
        resolverTrust: "authoritative",
        tenantExists: knownTenant,
      },
      extraContext: ({ registry }) => ({
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      }),
    };
  });

  beforeAll(async () => {
    const db = authStack.db;
    await seed("about", "About A", "# Hello from **A**", { db });
    await seed("about", "About B", "# Hello from **B**", { db, tenantId: TENANT_B });
  });

  test("published Page → 200 (systemQuery render path survives authoritative resolver)", async () => {
    const res = await authStack.app.request("http://a.example.com/p/about");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("About A");
    expect(html).toContain("<strong>A</strong>");
  });

  test("Cross-Tenant-Isolation: Host resolves the respective Tenant", async () => {
    await expectHostsServeOwnTenant(authStack.app);
  });

  test("X-Tenant-Header on the render route has no effect — Host remains the sole authority", async () => {
    // The render route resolves the tenant only through resolveApexTenant(host),
    // never through the client header. Unlike query/write dispatch, it has no
    // X-Tenant override path, so a conflicting header is ignored: the response
    // remains 200 and serves A's page.
    const res = await authStack.app.request("http://a.example.com/p/about", {
      headers: { "X-Tenant": TENANT_B },
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("About A");
    expect(body).not.toContain("About B");
  });
});
