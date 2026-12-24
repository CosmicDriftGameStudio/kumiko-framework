import { describe, expect, test } from "bun:test";
import { createTemplateResolverApi } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createLegalPagesFeature,
  type LegalPagesBootCheckCtx,
  runLegalPagesBootCheck,
} from "../feature.ts";
import { renderMarkdownToHtml, wrapInLayout } from "../markdown.ts";
import { type LegalPagesOptions, legalSuite } from "./legal-stage.ts";

const OTHER_TENANT = testTenantId(2);
const { stack, seed, page } = legalSuite();

const esRoute = (path: string, slug = "imprint", titleFallback = "Aviso") => ({
  path,
  slug,
  lang: "es",
  titleFallback,
});

describe("legal-pages :: default routes", () => {
  test.each([
    ["/legal/impressum", "imprint", "de", "Impressum"],
    ["/legal/datenschutz", "privacy", "de", "Datenschutzerklärung"],
    ["/legal/imprint", "imprint", "en", "Imprint"],
  ])("GET %s returns the rendered text", async (path, slug, locale, title) => {
    await seed(slug, locale, title, "## Angaben\n\n**Alex Morgan**\n\nMusterstadt");

    const { status, header, html } = await page(path);

    expect(status).toBe(200);
    expect(header("content-type")).toContain("text/html");
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(`lang="${locale}"`);
    expect(html).toContain("<h2>Angaben</h2>");
    expect(html).toContain("<strong>Alex Morgan</strong>");
    expect(html).toContain("Musterstadt");
  });

  // content=null is a legitimate stub; serving it as an empty page would falsely present a
  // GDPR-required page as existing.
  test("without a text, or with one that has no content, a page answers 404", async () => {
    const missing = await page("/legal/privacy");
    expect(missing.status).toBe(404);
    expect(missing.html).toContain("Privacy Policy");
    expect(missing.html).toContain("Tenant-Admin");

    await seed("privacy", "en", "Privacy Policy", null);
    expect(await page("/legal/privacy")).toMatchObject({ status: 404, html: missing.html });
  });

  // Untrusted tenant authors: raw HTML in the Markdown body is escaped as text.
  test("a <script> in the text is escaped", async () => {
    await seed("imprint", "de", "Impressum", "## XSS\n\n<script>window.x=1</script>\n\nDanach.");
    const { status, html } = await page("/legal/impressum");
    expect(status).toBe(200);
    expect(html).not.toContain("<script>window.x=1</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  test("a page is revalidated by etag, which changes with the text", async () => {
    await seed("imprint", "de", "Impressum", "Alt");
    const first = await page("/legal/impressum");
    const etag = first.header("etag") ?? "";
    expect(etag).not.toBe("");
    expect(first.header("cache-control")).toBe("public, max-age=60, must-revalidate");

    const head = await page("/legal/impressum", { method: "HEAD" });
    expect([head.status, head.html, head.header("etag")]).toEqual([200, "", etag]);
    const known = { headers: { "if-none-match": etag } };
    expect((await page("/legal/impressum", known)).status).toBe(304);

    await seed("imprint", "de", "Impressum", "Neu gefasst");
    const edited = await page("/legal/impressum", known);
    expect(edited.status).toBe(200);
    expect(edited.header("etag")).toBeTruthy();
    expect(edited.header("etag")).not.toBe(etag);
  });

  test("a page carries CSP and hardening headers", async () => {
    await seed("imprint", "de", "Impressum", "Text");
    const { header } = await page("/legal/impressum");
    for (const directive of ["script-src 'none'", "default-src 'none'", "form-action 'none'"]) {
      expect(header("content-security-policy")).toContain(directive);
    }
    expect(header("x-content-type-options")).toBe("nosniff");
    expect(header("x-frame-options")).toBe("SAMEORIGIN");
    expect(header("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  test.each(["GET", "HEAD"])(
    "%s on the slash form of a route redirects with 301, query string kept",
    async (method) => {
      const { status, header } = await page("/legal/impressum/?utm=1", { method });
      expect([status, header("location")]).toEqual([301, "/legal/impressum?utm=1"]);
    },
  );
});

describe("markdown render helpers", () => {
  test("renderMarkdownToHtml converts markdown to HTML", () => {
    const html = renderMarkdownToHtml("# Title\n\n**bold**");
    expect(html).toContain("<h1>");
    expect(html).toContain("<strong>bold</strong>");
  });

  test("wrapInLayout produces HTML5 with lang and an escaped title", () => {
    const html = wrapInLayout({ title: "<script>1</script>", bodyHtml: "<p>x</p>", lang: "de" });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain('lang="de"');
    expect(html).toContain("<title>&lt;script&gt;1&lt;/script&gt;</title>");
    expect(html).toContain("<p>x</p>");
  });
});

// publicstatus resolves the tenant from the host; legal-pages must still query SYSTEM_TENANT,
// otherwise tenant-x.example.com/legal/impressum hits tenant-x's empty block and returns 404.
describe("legal-pages :: SYSTEM_TENANT routing", () => {
  const hostScoped = legalSuite(
    {},
    {
      tenantResolver: () => OTHER_TENANT,
      // Host-derived tenant cannot be forged, so it is trusted over any client-supplied one.
      resolverTrust: "authoritative",
      tenantExists: async (id) => id === OTHER_TENANT || id === SYSTEM_TENANT_ID,
    },
  );

  test("the host of another tenant still serves the text of the system tenant", async () => {
    await hostScoped.seed("imprint", "de", "System-Impressum", "## Plattform\n\nAlex Morgan");
    await hostScoped.seed("imprint", "de", "Fremd", "Fremder Text", OTHER_TENANT);
    const { status, html } = await hostScoped.page("/legal/impressum");
    expect(status).toBe(200);
    expect(html).toContain("System-Impressum");
    expect(html).toContain("Alex Morgan");
  });
});

describe("legal-pages :: app options", () => {
  const heading = { slug: "terms", lang: "en", titleFallback: "Terms" };
  const custom = legalSuite({
    routes: [
      esRoute("/legal/aviso-legal", "imprint", "Aviso legal"),
      { ...heading, path: "/legal/with-heading", titleHeading: true },
      { ...heading, path: "/legal/without-heading" },
      { ...heading, path: "/legal/terms/" },
    ],
    requiredBlocks: [{ slug: "imprint", lang: "es" }],
  });
  const wrapLayout: LegalPagesOptions["wrapLayout"] = ({ slug, bodyHtml }) =>
    `<html data-slug="${slug}">${bodyHtml}</html>`;
  const ownLayout = legalSuite({ wrapLayout });

  test("custom routes replace the default ones", async () => {
    await custom.seed("imprint", "es", "Aviso legal", "## Datos del titular");
    await custom.seed("imprint", "de", "Impressum", "Text");
    const { status, html } = await custom.page("/legal/aviso-legal");
    expect(status).toBe(200);
    expect(html).toContain('lang="es"');
    expect(html).toContain("<title>Aviso legal</title>");
    expect(html).toContain("Datos del titular");
    expect((await custom.page("/legal/impressum")).status).toBe(404);
  });

  test("titleHeading prepends an escaped <h1>; default leaves the body unchanged", async () => {
    await custom.seed("terms", "en", "Terms <b>& Conditions</b>", "Body text");
    expect((await custom.page("/legal/with-heading")).html).toContain(
      "<h1>Terms &lt;b&gt;&amp; Conditions&lt;/b&gt;</h1><p>Body text</p>",
    );
    const { html } = await custom.page("/legal/without-heading");
    expect(html).not.toContain("<h1>");
    expect(html).toContain("<p>Body text</p>");
  });

  test("a path configured with a trailing slash is the target for the form without it", async () => {
    const { status, header } = await custom.page("/legal/terms?a=b");
    expect([status, header("location")]).toEqual([301, "/legal/terms/?a=b"]);
  });

  test("wrapLayout receives the slug of the route, not always imprint", async () => {
    await ownLayout.seed("imprint", "de", "Impressum", "Body");
    await ownLayout.seed("privacy", "de", "Datenschutzerklärung", "Body");
    const imprint = await ownLayout.page("/legal/impressum");
    const privacy = await ownLayout.page("/legal/datenschutz");
    expect([imprint.status, privacy.status]).toEqual([200, 200]);
    expect(imprint.html).toContain('data-slug="imprint"');
    expect(privacy.html).toContain('data-slug="privacy"');
  });

  const aviso = esRoute("/legal/aviso-legal");
  test.each([
    ["a duplicate path", [aviso, { ...aviso, slug: "privacy" }], /duplicate route path/],
    ["an empty path", [esRoute("")], /missing a required field/],
    ["a path not starting with /", [esRoute("legal/aviso-legal")], /must start with/],
    ["no route for a default required block", [aviso], /without `requiredBlocks`/],
  ])("%s is refused", (_case, routes, message) => {
    expect(() => createLegalPagesFeature({ routes })).toThrow(message);
  });

  test("own required blocks, one of the default blocks and an empty route list are allowed", () => {
    const requiredBlocks = [{ slug: "imprint", lang: "es" }];
    expect(() => createLegalPagesFeature({ routes: [aviso], requiredBlocks })).not.toThrow();
    const imprintOnly = { ...aviso, lang: "de" };
    expect(() => createLegalPagesFeature({ routes: [imprintOnly] })).not.toThrow();
    expect(() => createLegalPagesFeature({ routes: [] })).not.toThrow();
  });
});

describe("legal-pages :: boot check", () => {
  const requiredInSpanish = ["imprint", "privacy"].map((slug) => ({ slug, lang: "es" }));
  const resolverContext = () => {
    const templateResolver = createTemplateResolverApi(stack.db, stack.registry);
    return { services: { extensions: { templateResolver } } };
  };

  /** The logged lines, or the message the check aborts the boot with. */
  function bootCheck(nodeEnv: "production" | "development", required?: typeof requiredInSpanish) {
    const lines: string[] = [];
    const log: NonNullable<LegalPagesBootCheckCtx["obs"]>["log"] = {
      info: (message) => lines.push(`info ${message}`),
      warn: (message) => lines.push(`warn ${message}`),
    };
    return withEnv({ NODE_ENV: nodeEnv }, async () => {
      await runLegalPagesBootCheck({ ...resolverContext(), obs: { log } }, required);
      return lines;
    });
  }

  test("all required texts present → one info line", async () => {
    await seed("imprint", "de", "T", "x");
    await seed("privacy", "de", "T", "x");
    expect(await bootCheck("production")).toEqual([
      expect.stringMatching(/^info .*alle Pflicht-Blocks vorhanden/),
    ]);
  });

  test("texts of another tenant do not count: production aborts, development warns", async () => {
    await seed("imprint", "de", "T", "x", OTHER_TENANT);
    await seed("privacy", "de", "T", "x", OTHER_TENANT);
    await expect(bootCheck("production")).rejects.toThrow(
      /Boot-Validation failed.*imprint\/de.*privacy\/de/s,
    );
    expect(await bootCheck("development")).toEqual([
      expect.stringMatching(
        /^warn .*missing 2 required text-block\(s\).*imprint\/de.*privacy\/de/s,
      ),
    ]);
  });

  test("a text without content counts as missing", async () => {
    await seed("imprint", "de", "T", null);
    await seed("privacy", "de", "T", "x");
    const [warning, ...others] = await bootCheck("development");
    expect(others).toEqual([]);
    expect(warning).toContain("missing 1 required text-block(s)");
    expect(warning).toContain("imprint/de");
    expect(warning).not.toContain("privacy/de");
  });

  test("own required texts are checked instead of the German ones", async () => {
    await seed("imprint", "es", "T", "x");
    await expect(bootCheck("production", requiredInSpanish)).rejects.toThrow(
      /Boot-Validation failed.*privacy\/es/s,
    );
    await seed("privacy", "es", "T", "x");
    expect(await bootCheck("production", requiredInSpanish)).toHaveLength(1);
  });

  test("a missing templateResolver names the wiring", async () => {
    await expect(runLegalPagesBootCheck({ services: { extensions: {} } })).rejects.toThrow(
      /templateResolver missing.*extraContext/s,
    );
  });

  // The abort itself is proven by the framework's job-runner tests ("boot gates"); runOnBoot
  // would be fire-and-forget.
  test("the check is registered as a bootGate, not as runOnBoot", () => {
    const job = stack.registry.getJob("legal-pages:job:legal-pages-boot-check");
    expect(job).toBeDefined();
    expect(job?.bootGate).toBe(true);
    expect(job?.runOnBoot).toBeUndefined();
  });

  // The German texts exist, so a job still checking the default would not reject.
  test("requiredBlocks reach the registered job", async () => {
    await seed("imprint", "de", "T", "x");
    await seed("privacy", "de", "T", "x");
    const feature = createLegalPagesFeature({ requiredBlocks: [{ slug: "privacy", lang: "es" }] });
    const job = feature.jobs["legal-pages-boot-check"];
    if (!job) throw new Error("legal-pages-boot-check job not registered");
    // @cast-boundary test-only — job.handler is typed against the full
    // JobContext; runLegalPagesBootCheck only reads templateResolver off it.
    const handler = job.handler as unknown as (
      payload: Record<string, unknown>,
      ctx: LegalPagesBootCheckCtx,
    ) => Promise<void>;
    await withEnv({ NODE_ENV: "production" }, async () => {
      await expect(handler({}, resolverContext())).rejects.toThrow(/privacy\/es/);
    });
  });
});
