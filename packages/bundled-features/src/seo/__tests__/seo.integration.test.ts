import { beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { createBrandingFeature } from "@cosmicdrift/kumiko-bundled-features/branding";
import { createLegalPagesFeature } from "@cosmicdrift/kumiko-bundled-features/legal-pages";
import { createManagedPagesFeature } from "@cosmicdrift/kumiko-bundled-features/managed-pages";
import { seedPage } from "@cosmicdrift/kumiko-bundled-features/managed-pages/seeding";
import {
  createTemplateResolverApi,
  createTemplateResolverFeature,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedTextBlock } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { SEO_CONFIG_QN } from "../constants.ts";
import { createSeoFeature, runSeoBootCheck } from "../feature.ts";

const TENANT_A = "11111111-1111-4111-8111-111111111111";

const tenantByHost = (host: string) => (host.startsWith("a.") ? TENANT_A : null);

const seo = createSeoFeature({
  sitemapEntries: (host) => [{ loc: `https://${host}/`, changefreq: "daily" }],
  includeLegalPages: true,
  managedPages: { resolveApexTenant: tenantByHost },
});
const managed = createManagedPagesFeature({ resolveApexTenant: tenantByHost });
const legal = createLegalPagesFeature();
const configFeature = createConfigFeature();
const templateResolver = createTemplateResolverFeature();

const stack = setupTestStackForSuite(() => {
  const resolver = createConfigResolver();

  return {
    features: [configFeature, createBrandingFeature(), templateResolver, managed, legal, seo],
    anonymousAccess: {
      tenantExists: async (id) => id === TENANT_A || id === SYSTEM_TENANT_ID,
    },
    extraContext: ({ registry, db }) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      templateResolver: createTemplateResolverApi(db, registry),
    }),
  };
});

async function seedEnglishPage(slug: string, title: string, published = true, db = stack.db) {
  await seedPage(db, {
    tenantId: TENANT_A,
    slug,
    lang: "en",
    title,
    body: `# ${title}`,
    published,
  });
}

async function fetchOk(url: string, headers?: Record<string, string>, app = stack.app) {
  const res = await app.request(url, { headers });
  expect(res.status).toBe(200);
  return res;
}

beforeAll(async () => {
  for (const [slug, title] of [
    ["imprint", "Impressum"],
    ["privacy", "Datenschutz"],
  ] as const) {
    await seedTextBlock(stack.db, {
      tenantId: SYSTEM_TENANT_ID,
      slug,
      locale: "de",
      title,
      content: "## Test\n\nAcme",
    });
  }
  await seedEnglishPage("about", "About");
  await seedEnglishPage("draft", "Draft", false);

  const admin = createTestUser({ id: 1, roles: ["TenantAdmin"], tenantId: TENANT_A });
  const setConfig = (key: string, value: string) =>
    stack.http.writeOk("config:write:set", { key, value }, admin);
  await setConfig(SEO_CONFIG_QN.organizationName, "Acme");
  await setConfig(SEO_CONFIG_QN.llmsSummary, "Acme builds things.");
});

describe("seo :: GET /sitemap.xml", () => {
  test("merges the app callback + legal-pages routes + managed-pages published slugs", async () => {
    const res = await fetchOk("http://a.example.com/sitemap.xml");
    expect(res.headers.get("content-type")).toContain("application/xml");
    expect(res.headers.get("vary")).toBe("Host");
    const xml = await res.text();
    expect(xml).toContain("<loc>https://a.example.com/</loc>");
    expect(xml).toContain("<loc>http://a.example.com/legal/impressum</loc>");
    expect(xml).toContain("<loc>http://a.example.com/p/about</loc>");
    expect(xml).not.toContain("/p/draft");
  });

  test("cache-control revalidate + etag", async () => {
    const res = await stack.app.request("http://a.example.com/sitemap.xml");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300, must-revalidate");
    expect(res.headers.get("etag")).toBeTruthy();
  });

  test("x-forwarded-proto: https → every merged URL uses https, not the raw http hop", async () => {
    const res = await fetchOk("http://a.example.com/sitemap.xml", {
      "x-forwarded-proto": "https",
    });
    const xml = await res.text();
    expect(xml).toContain("<loc>https://a.example.com/</loc>");
    expect(xml).toContain("<loc>https://a.example.com/legal/impressum</loc>");
    expect(xml).toContain("<loc>https://a.example.com/p/about</loc>");
    expect(xml).not.toContain("http://a.example.com");
  });

  test("x-forwarded-proto: garbage value → falls back to the raw URL scheme, not the header", async () => {
    const res = await fetchOk("http://a.example.com/sitemap.xml", {
      "x-forwarded-proto": "javascript",
    });
    const xml = await res.text();
    expect(xml).toContain("<loc>http://a.example.com/legal/impressum</loc>");
    expect(xml).not.toContain("javascript://a.example.com");
  });

  test("host without a managed-pages tenant → callback + legal-pages entries only", async () => {
    const xml = await (await fetchOk("http://unknown.example.com/sitemap.xml")).text();
    expect(xml).toContain("<loc>https://unknown.example.com/</loc>");
    expect(xml).toContain("/legal/impressum");
    expect(xml).not.toContain("/p/about");
  });
});

describe("seo :: rate-limited managed-pages read", () => {
  // by-tenant-published allows 60 calls per IP and window; the 61st read
  // must surface as 429 instead of a sitemap that silently lost its pages.
  // The bucket refills one token per second, so the clock stands still while the reads run;
  // under load the 61 reads took over three seconds and the last one passed.
  test("sitemap.xml and llms.txt answer 429 with Retry-After once the bucket is exhausted", async () => {
    await stack.redis.flushNamespace();
    setSystemTime(new Date("2026-06-01T12:00:00Z"));
    try {
      for (let i = 0; i < 60; i++) await fetchOk("http://a.example.com/sitemap.xml");
      const sitemap = await stack.app.request("http://a.example.com/sitemap.xml");
      expect(sitemap.status).toBe(429);
      expect(Number(sitemap.headers.get("retry-after"))).toBeGreaterThan(0);
      const llms = await stack.app.request("http://a.example.com/llms.txt");
      expect(llms.status).toBe(429);
    } finally {
      setSystemTime();
      await stack.redis.flushNamespace();
    }
  });
});

describe("seo :: GET /llms.txt", () => {
  test("emits org name + summary + a Pages section with all entries", async () => {
    const res = await fetchOk("http://a.example.com/llms.txt");
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get("vary")).toBe("Host");
    const text = await res.text();
    expect(text).toStartWith("# Acme");
    expect(text).toContain("> Acme builds things.");
    expect(text).toContain("## Pages");
    expect(text).toContain("http://a.example.com/p/about");
    // The managed-page's real title, not its URL, is the link text.
    expect(text).toContain("[About](http://a.example.com/p/about)");
  });
});

describe("seo :: GET /robots.txt (not registered without robotsPolicy)", () => {
  test("404 — no route registered", async () => {
    const res = await stack.app.request("http://a.example.com/robots.txt");
    expect(res.status).toBe(404);
  });
});

describe("seo :: GET /robots.txt (opted in)", () => {
  const robotsStack = setupTestStackForSuite(() => {
    const seoWithRobots = createSeoFeature({
      sitemapEntries: () => [],
      includeLegalPages: true,
      robotsPolicy: (host) => ({
        allow: host !== "staging.example.com",
        sitemapUrl: `https://${host}/sitemap.xml`,
      }),
    });

    return {
      features: [createConfigFeature(), seoWithRobots],
      anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    };
  });

  test("allow host → no Disallow rule + Sitemap line", async () => {
    const res = await fetchOk("http://prod.example.com/robots.txt", undefined, robotsStack.app);
    expect(res.headers.get("vary")).toBe("Host");
    const text = await res.text();
    expect(text).toBe("User-agent: *\nDisallow:\nSitemap: https://prod.example.com/sitemap.xml\n");
  });

  test("disallowed host → Disallow: /", async () => {
    const res = await robotsStack.app.request("http://staging.example.com/robots.txt");
    const text = await res.text();
    expect(text).toContain("Disallow: /");
  });
});

describe("seo :: runSeoBootCheck (direct unit-tests)", () => {
  // Without overrides there is no sitemap source at all.
  const bootCheck = (over: Partial<Parameters<typeof runSeoBootCheck>[0]>) =>
    runSeoBootCheck({
      sitemapEntries: () => [],
      includeLegalPages: false,
      hasManagedPages: false,
      ...over,
    });

  async function withNodeEnv(value: string, run: () => Promise<void>): Promise<void> {
    const originalEnv = process.env["NODE_ENV"];
    process.env["NODE_ENV"] = value;
    try {
      await run();
    } finally {
      if (originalEnv === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = originalEnv;
    }
  }

  test("has a source (non-empty callback) → log.info, no throw", async () => {
    const infos: string[] = [];
    await expect(
      bootCheck({
        sitemapEntries: () => [{ loc: "https://x.test/" }],
        log: { info: (m) => infos.push(m) },
      }),
    ).resolves.toBeUndefined();
    expect(infos).toHaveLength(1);
  });

  test("no source + includeLegalPages true → counts as a source", async () => {
    const infos: string[] = [];
    await bootCheck({ includeLegalPages: true, log: { info: (m) => infos.push(m) } });
    expect(infos).toHaveLength(1);
  });

  test("no source at all + NODE_ENV=production → throws", async () => {
    await withNodeEnv("production", async () => {
      await expect(bootCheck({})).rejects.toThrow(/Boot-Validation failed/);
    });
  });

  test("no source at all + NODE_ENV!=production → log.warn, no throw", async () => {
    const warns: string[] = [];
    await withNodeEnv("development", async () => {
      await bootCheck({ log: { warn: (m) => warns.push(m) } });
      expect(warns).toHaveLength(1);
      expect(warns[0]).toContain("sitemap.xml/llms.txt will serve an empty document");
    });
  });
});

// resolverTrust: "authoritative" —
// The same regression as in the managed-pages suite, for sitemap.xml/llms.txt.
// gatherEntries' internal self-fetch for the by-tenant-published query had no
// Host header; a resolver without a fallback (like this one and
// publicstatus' real resolver) therefore returned null → tenant_required
// instead of the Managed-Pages entries. systemQuery fixes this (see the
// managed-pages suite for the full mechanism explanation and red/green proof).
describe("seo :: resolverTrust authoritative (host-based, like publicstatus/show-pony)", () => {
  const authManaged = createManagedPagesFeature({ resolveApexTenant: tenantByHost });
  const authSeo = createSeoFeature({
    sitemapEntries: (host) => [{ loc: `https://${host}/`, changefreq: "daily" }],
    managedPages: { resolveApexTenant: tenantByHost },
  });
  const authConfigFeature = createConfigFeature();

  const authStack = setupTestStackForSuite(() => {
    const resolver = createConfigResolver();

    return {
      features: [authConfigFeature, createBrandingFeature(), authManaged, authSeo],
      anonymousAccess: {
        // No URL fallback — mirrors publicstatus' real resolver. An internal
        // self-fetch has no Host header; with a fallback, this test would mask
        // the bug (see the managed-pages suite).
        tenantResolver: (c) => tenantByHost(c.req.header("host") ?? ""),
        resolverTrust: "authoritative",
        tenantExists: async (id) => id === TENANT_A,
      },
      extraContext: ({ registry }) => ({
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      }),
    };
  });

  beforeAll(async () => {
    await seedEnglishPage("about", "About", true, authStack.db);
  });

  test("sitemap.xml → 200, merges managed-pages' published slugs via systemQuery", async () => {
    const res = await fetchOk("http://a.example.com/sitemap.xml", undefined, authStack.app);
    const xml = await res.text();
    expect(xml).toContain("<loc>https://a.example.com/</loc>");
    expect(xml).toContain("<loc>http://a.example.com/p/about</loc>");
  });

  test("llms.txt → 200", async () => {
    await fetchOk("http://a.example.com/llms.txt", undefined, authStack.app);
  });
});
