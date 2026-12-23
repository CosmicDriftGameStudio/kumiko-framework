import { beforeAll, describe, expect, test } from "bun:test";
import type {
  TemplateResolverApi,
  TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  createTemplateResolverApi,
  createTemplateResolverFeature,
  TEXT_BLOCK_KIND,
  TemplateNotFoundError,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedTextBlock } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createRegistry, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createLegalPagesFeature, runLegalPagesBootCheck } from "../feature.ts";
import { renderMarkdownToHtml, wrapInLayout } from "../markdown.ts";

const textFeature = createTemplateResolverFeature();
const legalFeature = createLegalPagesFeature();

type LegalPagesOptions = NonNullable<Parameters<typeof createLegalPagesFeature>[0]>;
type TestStack = Awaited<ReturnType<typeof setupTestStack>>;

// legal-pages needs anonymousAccess (the /legal/* routes run without JWT) and
// extraContext.templateResolver (boot check and cross-feature lookup).
const resolverContext: NonNullable<Parameters<typeof setupTestStack>[0]["extraContext"]> = ({
  db,
  registry,
}) => ({ templateResolver: createTemplateResolverApi(db, registry) });

const stack = setupTestStackForSuite(() => ({
  features: [textFeature, legalFeature],
  anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  extraContext: resolverContext,
}));

async function withLegalStack(
  options: LegalPagesOptions,
  run: (custom: TestStack) => Promise<void>,
): Promise<void> {
  const custom = await setupTestStack({
    features: [createTemplateResolverFeature(), createLegalPagesFeature(options)],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    extraContext: resolverContext,
  });
  try {
    await run(custom);
  } finally {
    await custom.cleanup();
  }
}

type SystemBlock = [slug: string, locale: string, title: string, content: string | null];

const seedSystemBlock = (
  [slug, locale, title, content]: SystemBlock,
  { db = stack.db, ifExists }: { db?: TestStack["db"]; ifExists?: "update" } = {},
) =>
  seedTextBlock(db, {
    tenantId: SYSTEM_TENANT_ID,
    slug,
    locale,
    title,
    content,
    ...(ifExists && { ifExists }),
  });

beforeAll(async () => {
  await seedSystemBlock([
    "imprint",
    "de",
    "Impressum",
    "## Angaben gemäß § 5 TMG\n\n**Alex Morgan**\n\nMusterstraße 1, Musterstadt",
  ]);
  await seedSystemBlock([
    "privacy",
    "de",
    "Datenschutzerklärung",
    "## 1. Überblick\n\nWir verarbeiten **keine Tracking-Cookies**.",
  ]);
  await seedSystemBlock([
    "imprint",
    "en",
    "Imprint",
    "## Provider\n\n**Alex Morgan**\n\nMusterstadt, Germany",
  ]);
});

describe("legal-pages :: rendered routes", () => {
  test.each([
    // <h2> is the markdown-rendered ## heading, <strong> the markdown bold.
    ["/legal/impressum", ["<title>Impressum</title>", 'lang="de"', "Alex Morgan", "<h2>"]],
    ["/legal/datenschutz", ["<title>Datenschutzerklärung</title>", "Tracking-Cookies", "<strong>"]],
    ["/legal/imprint", ['lang="en"', "Musterstadt"]],
  ])("GET %s returns the rendered HTML", async (path, fragments) => {
    const res = await stack.app.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    for (const fragment of fragments) expect(body).toContain(fragment);
  });
});

describe("legal-pages :: GET /legal/privacy (EN, not seeded)", () => {
  test("returns 404 with helpful message when block missing", async () => {
    const res = await stack.app.request("/legal/privacy");
    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).toContain("Privacy Policy");
    expect(body).toContain("Tenant-Admin");
  });
});

describe("legal-pages :: edge-cases", () => {
  // content=null is a legitimate stub; serving it as an empty page would falsely present a
  // GDPR-required page as existing.
  test("Block exists with body=null → route returns 404 instead of empty HTML", async () => {
    await seedSystemBlock(["imprint", "fr", "Mentions légales", null]);
    // No fr route is registered, so the behavior is proven on the privacy-en block.
    await seedSystemBlock(["privacy", "en", "Privacy Policy", null]);
    const res = await stack.app.request("/legal/privacy");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Tenant-Admin");
  });

  // Untrusted tenant authors: raw HTML in the Markdown body is escaped as text.
  test("Markdown body containing <script> is escaped (XSS hardening)", async () => {
    const content = "## XSS-Test\n\n<script>window.x=1</script>\n\nDanach.";
    await seedSystemBlock(["imprint", "de", "Impressum", content], { ifExists: "update" });
    const res = await stack.app.request("/legal/impressum");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain("<script>window.x=1</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("legal-pages :: cache-control", () => {
  const etagOf = async (path: string) => (await stack.app.request(path)).headers.get("etag");

  test("sets revalidate cache header + etag", async () => {
    const res = await stack.app.request("/legal/impressum");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, must-revalidate");
    expect(res.headers.get("etag")).toBeTruthy();
  });

  test("If-None-Match → 304 when content unchanged", async () => {
    const etag = await etagOf("/legal/impressum");
    expect(etag).toBeTruthy();
    const second = await stack.app.request("/legal/impressum", {
      headers: { "if-none-match": etag ?? "" },
    });
    expect(second.status).toBe(304);
  });

  test("etag changes once the block was edited", async () => {
    const before = await etagOf("/legal/datenschutz");
    const content = "**Tracking-Cookies** neu gefasst";
    await seedSystemBlock(["privacy", "de", "Datenschutzerklärung", content], {
      ifExists: "update",
    });
    const after = await etagOf("/legal/datenschutz");
    expect(before).toBeTruthy();
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);
  });

  test("HEAD → 200 without body, etag present", async () => {
    const res = await stack.app.request("/legal/impressum", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(res.headers.get("etag")).toBeTruthy();
  });
});

describe("legal-pages :: security headers", () => {
  test("server-gerenderte Pages tragen CSP + Hardening-Header", async () => {
    const res = await stack.app.request("/legal/impressum");
    const csp = res.headers.get("content-security-policy");
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });
});

describe("markdown render helpers", () => {
  test("renderMarkdownToHtml converts markdown to HTML", () => {
    const html = renderMarkdownToHtml("# Title\n\n**bold**");
    expect(html).toContain("<h1>");
    expect(html).toContain("<strong>bold</strong>");
  });

  test("wrapInLayout produces valid HTML5 with title + lang", () => {
    const html = wrapInLayout({ title: "Test", bodyHtml: "<p>x</p>", lang: "de" });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain('lang="de"');
    expect(html).toContain("<title>Test</title>");
    expect(html).toContain("<p>x</p>");
  });

  test("wrapInLayout escapes title to prevent XSS", () => {
    const html = wrapInLayout({
      title: "<script>alert(1)</script>",
      bodyHtml: "x",
      lang: "en",
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("legal-pages :: boot gate wiring", () => {
  // The abort behaviour itself is proven in the framework's job-runner
  // integration tests ("boot gates"); this only pins that legal-pages is
  // wired onto that path and not onto the fire-and-forget runOnBoot one.
  test("boot check is declared as a bootGate, not as runOnBoot", () => {
    const registry = createRegistry([textFeature, legalFeature]);
    const job = registry.getJob("legal-pages:job:legal-pages-boot-check");
    expect(job).toBeDefined();
    expect(job?.bootGate).toBe(true);
    expect(job?.runOnBoot).toBeUndefined();
  });
});
// publicstatus resolves the tenant from the host; legal-pages must still query SYSTEM_TENANT,
// otherwise tenant-x.example.com/legal/impressum hits tenant-x's empty block and returns 404.
describe("legal-pages :: SYSTEM_TENANT-routing (production-bug-regression)", () => {
  test("legal-pages serve SYSTEM_TENANT text even when tenantResolver returns a different tenant", async () => {
    const otherTenantId = "22222222-2222-4222-8222-222222222222";
    const hostScopedStack = await setupTestStack({
      features: [createTemplateResolverFeature(), createLegalPagesFeature()],
      anonymousAccess: {
        tenantResolver: () => otherTenantId,
        // Host-derived tenant cannot be forged, so it is trusted over any client-supplied one.
        resolverTrust: "authoritative",
        tenantExists: async (id) => id === otherTenantId || id === SYSTEM_TENANT_ID,
      },
      extraContext: resolverContext,
    });
    try {
      const block: SystemBlock = [
        "imprint",
        "de",
        "System-Impressum",
        "## Plattform\n\nAlex Morgan",
      ];
      await seedSystemBlock(block, { db: hostScopedStack.db });

      const res = await hostScopedStack.app.request("/legal/impressum");
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain("System-Impressum");
      expect(body).toContain("Alex Morgan");
    } finally {
      await hostScopedStack.cleanup();
    }
  });
});

describe("legal-pages :: wrapLayout receives route.slug", () => {
  test("custom wrapLayout receives the matching slug per route, not always imprint", async () => {
    const seenSlugs: (string | undefined)[] = [];
    const wrapLayout: LegalPagesOptions["wrapLayout"] = (opts) => {
      seenSlugs.push(opts.slug);
      return `<html data-slug="${opts.slug ?? ""}">${opts.bodyHtml}</html>`;
    };
    await withLegalStack({ wrapLayout }, async ({ app, db }) => {
      await seedSystemBlock(["imprint", "de", "Impressum", "Body"], { db });
      await seedSystemBlock(["privacy", "de", "Datenschutzerklärung", "Body"], { db });

      const imprintRes = await app.request("/legal/impressum");
      expect(imprintRes.status).toBe(200);
      expect(await imprintRes.text()).toContain('data-slug="imprint"');

      const privacyRes = await app.request("/legal/datenschutz");
      expect(privacyRes.status).toBe(200);
      expect(await privacyRes.text()).toContain('data-slug="privacy"');

      expect(seenSlugs).toEqual(["imprint", "privacy"]);
    });
  });
});

const esRoute = (path: string, slug = "imprint", titleFallback = "Aviso") => ({
  path,
  slug,
  lang: "es",
  titleFallback,
});

describe("legal-pages :: configurable routes/requiredBlocks (non-DACH apps)", () => {
  test("custom route (es) serves the seeded Spanish text-block", async () => {
    const options: LegalPagesOptions = {
      routes: [esRoute("/legal/aviso-legal", "imprint", "Aviso legal")],
      requiredBlocks: [{ slug: "imprint", lang: "es" }],
    };
    await withLegalStack(options, async ({ app, db }) => {
      const content = "## Datos del titular\n\n**Alex Morgan**";
      await seedSystemBlock(["imprint", "es", "Aviso legal", content], { db });

      const res = await app.request("/legal/aviso-legal");
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain('lang="es"');
      expect(body).toContain("<title>Aviso legal</title>");
      expect(body).toContain("Datos del titular");

      // Default DACH routes are gone once `routes` is overridden.
      const dachRes = await app.request("/legal/impressum");
      expect(dachRes.status).toBe(404);
    });
  });

  test("titleHeading prepends an escaped <h1> with the title; default leaves the body unchanged", async () => {
    const route = { slug: "terms", lang: "en", titleFallback: "Terms" };
    const options: LegalPagesOptions = {
      routes: [
        { ...route, path: "/legal/with-heading", titleHeading: true },
        { ...route, path: "/legal/without-heading" },
      ],
      requiredBlocks: [],
    };
    await withLegalStack(options, async ({ app, db }) => {
      await seedSystemBlock(["terms", "en", "Terms <b>& Conditions</b>", "Body text"], { db });

      const withHeading = await (await app.request("/legal/with-heading")).text();
      expect(withHeading).toContain(
        "<h1>Terms &lt;b&gt;&amp; Conditions&lt;/b&gt;</h1><p>Body text</p>",
      );

      const withoutHeading = await (await app.request("/legal/without-heading")).text();
      expect(withoutHeading).not.toContain("<h1>");
      expect(withoutHeading).toContain("<p>Body text</p>");
    });
  });

  test.each([
    [
      "duplicate route path",
      [esRoute("/legal/aviso-legal"), esRoute("/legal/aviso-legal", "privacy", "Privacidad")],
      /duplicate route path/,
    ],
    ["empty path/slug/lang", [esRoute("")], /missing a required field/],
    ["a path not starting with /", [esRoute("legal/aviso-legal")], /must start with/],
  ])("createLegalPagesFeature throws on %s", (_case, routes, message) => {
    expect(() => createLegalPagesFeature({ routes })).toThrow(message);
  });

  test("createLegalPagesFeature throws when custom routes cover no default required block and requiredBlocks is omitted", () => {
    const routes = [esRoute("/legal/aviso-legal")];
    expect(() => createLegalPagesFeature({ routes })).toThrow(/without `requiredBlocks`/);
    expect(() =>
      createLegalPagesFeature({ routes, requiredBlocks: [{ slug: "imprint", lang: "es" }] }),
    ).not.toThrow();
  });

  test("empty routes array is allowed (boot-check only, no public routes)", () => {
    expect(() => createLegalPagesFeature({ routes: [] })).not.toThrow();
  });
});

// The boot-check logic is tested with constructed contexts; r.job() is only a thin shell.
describe("legal-pages :: runLegalPagesBootCheck (direct unit-tests)", () => {
  type Block = { slug: string; lang: string; title: string; content: string | null };

  function fakeTemplateResolver(blocks: readonly Block[]): {
    api: TemplateResolverApi;
    calls: { tenantId: string; slug: string; lang: string }[];
  } {
    const calls: { tenantId: string; slug: string; lang: string }[] = [];
    const find = (slug: string, locale: string): TemplateResource | null => {
      const block = blocks.find((b) => b.slug === slug && b.lang === locale);
      if (!block) return null;
      return {
        id: `${block.slug}-${block.lang}`,
        version: 1,
        tenantId: SYSTEM_TENANT_ID,
        slug: block.slug,
        kind: TEXT_BLOCK_KIND,
        locale: block.lang,
        title: block.title,
        folder: null,
        content: block.content ?? "",
        contentFormat: "markdown",
        variableSchema: {},
        linkedResources: {},
        meta: null,
        scope: "system",
        parentTemplateId: null,
        status: "active",
        modifiedAt: null,
      };
    };
    return {
      calls,
      api: {
        findExact: async ({ tenantId, slug, locale }) => {
          calls.push({ tenantId, slug, lang: locale });
          return find(slug, locale);
        },
        resolveTemplate: async ({ slug, kind, locale }) => {
          const found = find(slug, locale);
          if (!found) throw new TemplateNotFoundError({ slug, kind, locale });
          return found;
        },
        resolveLayout: async ({ slug, kind, locale }) => {
          throw new TemplateNotFoundError({ slug, kind, locale });
        },
      },
    };
  }

  const block = (slug: string, lang: string, content: string | null = "x"): Block => ({
    slug,
    lang,
    title: "T",
    content,
  });
  const dachBlocks = [block("imprint", "de"), block("privacy", "de")];
  const esRequired = [
    { slug: "imprint", lang: "es" },
    { slug: "privacy", lang: "es" },
  ];
  const contextFor = (api: TemplateResolverApi) => ({
    services: { extensions: { templateResolver: api } },
  });

  test("all required blocks present → log.info, no throw", async () => {
    const { api } = fakeTemplateResolver(dachBlocks);
    const infos: string[] = [];
    const warns: string[] = [];
    await expect(
      runLegalPagesBootCheck({
        ...contextFor(api),
        obs: { log: { info: (m) => infos.push(m), warn: (m) => warns.push(m) } },
      }),
    ).resolves.toBeUndefined();
    expect(infos).toHaveLength(1);
    expect(infos[0]).toContain("alle Pflicht-Blocks vorhanden");
    expect(warns).toHaveLength(0);
  });

  test("missing blocks + NODE_ENV=production → throws with slug list", async () => {
    const { api } = fakeTemplateResolver([]);
    await withEnv({ NODE_ENV: "production" }, async () => {
      await expect(runLegalPagesBootCheck(contextFor(api))).rejects.toThrow(
        /Boot-Validation failed.*imprint\/de.*privacy\/de/s,
      );
    });
  });

  test("missing blocks + NODE_ENV!=production → log.warn, no throw", async () => {
    const { api } = fakeTemplateResolver([]);
    const warns: string[] = [];
    await withEnv({ NODE_ENV: "development" }, async () => {
      await expect(
        runLegalPagesBootCheck({
          ...contextFor(api),
          obs: { log: { warn: (m) => warns.push(m) } },
        }),
      ).resolves.toBeUndefined();
      expect(warns).toHaveLength(1);
      expect(warns[0]).toContain("missing 2 required text-block(s)");
      expect(warns[0]).toContain("imprint/de");
      expect(warns[0]).toContain("privacy/de");
    });
  });

  test("ctx without templateResolver → InternalError with wiring hint", async () => {
    await expect(runLegalPagesBootCheck({ services: { extensions: {} } })).rejects.toThrow(
      /templateResolver missing.*extraContext/s,
    );
  });

  test("Block exists but content is null → counted as missing", async () => {
    const { api } = fakeTemplateResolver([block("imprint", "de", null), block("privacy", "de")]);
    const warns: string[] = [];
    await withEnv({ NODE_ENV: "development" }, async () => {
      await runLegalPagesBootCheck({
        ...contextFor(api),
        obs: { log: { warn: (m) => warns.push(m) } },
      });
      expect(warns[0]).toContain("missing 1 required text-block(s)");
      expect(warns[0]).toContain("imprint/de");
      expect(warns[0]).not.toContain("privacy/de");
    });
  });

  test("all lookups are performed against SYSTEM_TENANT_ID (never tenant-scoped)", async () => {
    const { api, calls } = fakeTemplateResolver(dachBlocks);
    await runLegalPagesBootCheck(contextFor(api));
    expect(calls.map((call) => call.tenantId)).toEqual([SYSTEM_TENANT_ID, SYSTEM_TENANT_ID]);
  });

  test("custom requiredBlock (es privacy) is missing → throws in production", async () => {
    const { api } = fakeTemplateResolver([block("imprint", "es")]);
    await withEnv({ NODE_ENV: "production" }, async () => {
      await expect(runLegalPagesBootCheck(contextFor(api), esRequired)).rejects.toThrow(
        /Boot-Validation failed.*privacy\/es/s,
      );
    });
  });

  test("custom requiredBlock (es privacy) present → no throw", async () => {
    const { api } = fakeTemplateResolver([block("imprint", "es"), block("privacy", "es")]);
    await withEnv({ NODE_ENV: "production" }, async () => {
      await expect(runLegalPagesBootCheck(contextFor(api), esRequired)).resolves.toBeUndefined();
    });
  });

  // Goes through the registered job: DE blocks exist, so a job still checking the hardcoded DE
  // default would resolve instead of rejecting on the missing es block.
  test("createLegalPagesFeature threads requiredBlocks into the boot-check job, not the DACH default", async () => {
    const { api } = fakeTemplateResolver(dachBlocks);
    const feature = createLegalPagesFeature({
      requiredBlocks: [{ slug: "privacy", lang: "es" }],
    });
    const job = feature.jobs["legal-pages-boot-check"];
    if (!job) throw new Error("legal-pages-boot-check job not registered");
    // @cast-boundary test-only — job.handler is typed against the full
    // JobContext; runLegalPagesBootCheck only reads templateResolver off it.
    const handler = job.handler as unknown as (
      payload: Record<string, unknown>,
      ctx: { services: { extensions: { templateResolver: TemplateResolverApi } } },
    ) => Promise<void>;
    await withEnv({ NODE_ENV: "production" }, async () => {
      await expect(handler({}, contextFor(api))).rejects.toThrow(/privacy\/es/);
    });
  });
});

describe("legal-pages :: trailing-slash redirect", () => {
  test.each(["GET", "HEAD"])(
    "%s on the slash form of a route redirects with 301, query string kept",
    async (method) => {
      const res = await stack.app.request("/legal/impressum/?utm=1", { method });
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe("/legal/impressum?utm=1");
    },
  );

  test("a path configured with a trailing slash is the target for the form without it", async () => {
    const routes = [{ path: "/legal/terms/", slug: "imprint", lang: "de", titleFallback: "Terms" }];
    await withLegalStack({ routes }, async ({ app }) => {
      const res = await app.request("/legal/terms?a=b");
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe("/legal/terms/?a=b");
    });
  });
});
