import { expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { BRANDING_QN } from "../../branding/index.ts";
import { everyTenantExists, pagesForSuite, tenantOfHost } from "./pages-stage.ts";

let rateLimitNowMs = Date.now();

const site = pagesForSuite({ rateLimitNowMs: () => rateLimitNowMs });
const hostRuledSite = pagesForSuite({
  anonymousAccess: {
    // Reads the header only: a URL fallback would hide a render path that re-requests itself.
    tenantResolver: (context) => tenantOfHost(context.req.header("host") ?? ""),
    resolverTrust: "authoritative",
    tenantExists: everyTenantExists,
  },
});
// Interpolates every part as is: the parts must already be safe.
const framedSite = pagesForSuite({
  wrapLayout: (parts) =>
    `<html lang="${parts.langHtml}"><title>${parts.titleHtml}</title>` +
    `<meta name="description" content="${parts.descriptionHtml}">${parts.brandingStyleHtml}` +
    `${parts.brandingHeaderHtml}<main>${parts.bodyHtml}</main></html>`,
});

const { seed, visit, write } = site;

test.each<[string, ReturnType<typeof pagesForSuite>]>([
  ["the server lets clients name a tenant", site],
  ["the Host header is the only authority", hostRuledSite],
])("each host serves the published page of its own tenant when %s", async (_name, pages) => {
  const [first, second] = [userOfNewTenant(), userOfNewTenant()];
  await pages.seed(first, "about", { title: "About first", body: "# Hello from **first**" });
  await pages.seed(second, "about", { title: "About second", body: "# Hello from **second**" });

  const page = await pages.visit(first.tenantId, "about");
  expect(page.status).toBe(200);
  expect(page.headers.get("content-type")).toContain("text/html");
  expect(page.html).toContain('lang="en"');
  expect(page.html).toContain("About first");
  expect(page.html).toContain("<strong>first</strong>");
  expect(page.html).not.toContain("second");

  const other = await pages.visit(second.tenantId, "about");
  expect(other.html).toContain("About second");
  expect(other.html).not.toContain("first");

  const headers = { "X-Tenant": second.tenantId };
  const claimed = await pages.visit(first.tenantId, "about", { headers });
  expect(claimed).toMatchObject({ status: 200, html: page.html });
});

test("a draft, an unknown slug and a host without a tenant are not found", async () => {
  const { tenantId } = userOfNewTenant();
  await seed({ tenantId }, "about");
  await seed({ tenantId }, "secret", { published: false });

  expect((await visit(tenantId, "about")).status).toBe(200);
  expect((await visit(tenantId, "secret")).status).toBe(404);
  expect((await visit(tenantId, "nope")).status).toBe(404);
  expect((await visit("nobody", "about")).status).toBe(404);
});

test("a page is cached per host for a minute and may run no script", async () => {
  const { tenantId } = userOfNewTenant();
  await seed({ tenantId }, "about");
  const { headers } = await visit(tenantId, "about");
  expect(headers.get("vary")).toBe("Host");
  expect(headers.get("cache-control")).toBe("public, max-age=60, must-revalidate");
  expect(headers.get("content-security-policy")).toContain("script-src 'none'");
  expect(headers.get("content-security-policy")).toContain("form-action 'none'");
  expect(headers.get("x-content-type-options")).toBe("nosniff");
});

test("a known revision answers 304, a changed page is sent again, HEAD sends no body", async () => {
  const admin = userOfNewTenant();
  await seed(admin, "about", { body: "first body" });
  const etag = (await visit(admin.tenantId, "about")).headers.get("etag") ?? "";
  expect(etag).not.toBe("");

  const head = await visit(admin.tenantId, "about", { method: "HEAD" });
  expect(head).toMatchObject({ status: 200, html: "" });
  expect(head.headers.get("etag")).toBe(etag);

  const known = { headers: { "if-none-match": etag } };
  expect((await visit(admin.tenantId, "about", known)).status).toBe(304);

  await write("set", { slug: "about", lang: "en", title: "about", body: "second body" }, admin);
  const changed = await visit(admin.tenantId, "about", known);
  expect(changed.status).toBe(200);
  expect(changed.html).toContain("second body");
  expect(changed.html).not.toContain("first body");
});

test("the 61st visit of an address waits for the time Retry-After names", async () => {
  const { tenantId } = userOfNewTenant();
  await seed({ tenantId }, "about");
  for (let visits = 0; visits < 60; visits++) {
    expect((await visit(tenantId, "about")).status).toBe(200);
  }
  const blocked = await visit(tenantId, "about");
  expect(blocked.status).toBe(429);
  const retryAfterSeconds = Number(blocked.headers.get("retry-after"));
  expect(retryAfterSeconds).toBeGreaterThan(0);

  rateLimitNowMs += retryAfterSeconds * 1000;
  expect((await visit(tenantId, "about")).status).toBe(200);
});

test("a script in a Markdown body is shown as text", async () => {
  const { tenantId } = userOfNewTenant();
  await seed({ tenantId }, "xss", { body: "## Test\n\n<script>window.x=1</script>\n\nok" });
  const { status, html } = await visit(tenantId, "xss");
  expect(status).toBe(200);
  expect(html).not.toContain("<script>window.x=1</script>");
  expect(html).toContain("&lt;script&gt;");
});

test("a custom layout gets hostile page and branding values as harmless text", async () => {
  const admin = userOfNewTenant();
  await framedSite.seed(admin, "about", {
    title: `</title><form action="https://evil.example/steal"><input name="pw">`,
    description: `"><form action="https://evil.example/d">`,
    body: "hello",
  });
  await framedSite.set(admin, BRANDING_QN.title, '<form action="https://evil.example/b">');

  const { status, headers, html } = await framedSite.visit(admin.tenantId, "about");
  expect(status).toBe(200);
  expect(headers.get("content-security-policy")).toContain("form-action 'none'");
  expect(html).not.toContain("<form");
  expect(html).toContain("&lt;/title&gt;&lt;form");
  expect(html).toContain('content="&quot;&gt;&lt;form');
  expect(html).toContain(
    '<span class="brand-title">&lt;form action=&quot;https://evil.example/b&quot;&gt;</span>',
  );
});
