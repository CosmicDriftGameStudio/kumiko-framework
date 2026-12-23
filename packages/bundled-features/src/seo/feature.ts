// kumiko-lint-ignore app-feature-structure feature.ts is over 300 lines and not yet split
import { computeRevisionEtag } from "@cosmicdrift/kumiko-framework/api";
import {
  defineFeature,
  type FeatureDefinition,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { RateLimitError } from "@cosmicdrift/kumiko-framework/errors";
import { LEGAL_ROUTES } from "../legal-pages/index.ts";
import type { ApexTenantResolver } from "../managed-pages/index.ts";
import { cachedSecurePageResponse } from "../page-render/index.ts";
import { rateLimitedTextResponse, type SystemQueryFn } from "../shared/index.ts";
import { SEO_CONFIG_KEYS, SEO_DEFAULT_PATHS } from "./constants.ts";
import { seoConfigQuery } from "./handlers/seo-config.query.ts";
import { buildLlmsTxt } from "./llms-txt.ts";
import { buildRobotsTxt, type RobotsPolicy } from "./robots-txt.ts";
import { buildSitemapXml, type SitemapEntry } from "./sitemap.ts";

// 300s-shared-cache: sitemap/llms.txt change rarely (new page publish, not
// per-request), longer than legal-pages/managed-pages' 60s content cache.
const SEO_CACHE = { kind: "revalidate", maxAgeSeconds: 300 } as const;

const MANAGED_PAGES_BY_TENANT_PUBLISHED_QN = "managed-pages:query:by-tenant-published";
const SEO_CONFIG_QUERY_QN = "seo:query:config";

export type ManagedPagesDiscoveryOptions = {
  /** Same resolver as createManagedPagesFeature; omit it when managed-pages
   *  uses the server's host resolution. */
  readonly resolveApexTenant?: ApexTenantResolver;
  /** Must match the basePath passed to createManagedPagesFeature. Default "/p". */
  readonly basePath?: string;
};

export type SeoOptions = {
  /** Primary page inventory for sitemap.xml/llms.txt. App-authored, trusted
   *  (same trust boundary as ApexCta.href) — return fully-qualified absolute
   *  URLs. Called once per request with the resolved request Host. */
  readonly sitemapEntries: (
    host: string,
  ) => Promise<readonly SitemapEntry[]> | readonly SitemapEntry[];
  /** Merge legal-pages' 4 fixed routes into sitemap.xml/llms.txt. Set true
   *  only when the app ALSO mounts createLegalPagesFeature() — this does not
   *  detect it automatically (no such feature-presence hook exists at the
   *  httpRoute layer). Default false. */
  readonly includeLegalPages?: boolean;
  /** Merge managed-pages' published slugs (via its anonymous
   *  by-tenant-published query) into sitemap.xml/llms.txt. Omit if the app
   *  doesn't mount managed-pages, or already includes those URLs in
   *  `sitemapEntries` itself. */
  readonly managedPages?: ManagedPagesDiscoveryOptions;
  /** Serves GET /robots.txt with per-host policy. Default: no route — the
   *  static `public/robots.txt` dev-server already ships covers the common
   *  case (no per-host logic needed). Only opt in for staging/preview hosts
   *  that need a different (e.g. Disallow: /) policy at runtime. */
  readonly robotsPolicy?: (host: string) => Promise<RobotsPolicy> | RobotsPolicy;
  /** Override the 3 mount paths. Default: /sitemap.xml, /llms.txt, /robots.txt. */
  readonly basePaths?: Partial<typeof SEO_DEFAULT_PATHS>;
};

type SeoConfigValues = {
  readonly organizationName: string;
  readonly organizationLogoUrl: string;
  readonly twitterSite: string;
  readonly llmsSummary: string;
  readonly defaultOgImage: string;
};

const EMPTY_SEO_CONFIG: SeoConfigValues = {
  organizationName: "",
  organizationLogoUrl: "",
  twitterSite: "",
  llmsSummary: "",
  defaultOgImage: "",
};

// Config is decoration, not a hard dependency — a failed/unreachable read
// degrades to empty strings (same posture as managed-pages' branding read via branding:query:tokens).
// systemQuery forces tenantId in-process — no internal X-Tenant self-fetch,
// which a host-based anonymousAccess resolver in "authoritative" mode would
// reject as a forged client override.
async function readSeoConfig(
  systemQuery: SystemQueryFn,
  tenantId: string,
): Promise<SeoConfigValues> {
  try {
    const data = (await systemQuery(SEO_CONFIG_QUERY_QN, {}, tenantId)) as Partial<SeoConfigValues>;
    return { ...EMPTY_SEO_CONFIG, ...data };
  } catch {
    return EMPTY_SEO_CONFIG;
  }
}

type DiscoveryRequest = {
  readonly systemQuery: SystemQueryFn;
  readonly hostTenantId: () => Promise<TenantId | null>;
  readonly origin: string;
  readonly host: string;
};

async function managedPagesTenant(
  managedPages: ManagedPagesDiscoveryOptions,
  { host, hostTenantId }: Pick<DiscoveryRequest, "host" | "hostTenantId">,
): Promise<TenantId | null> {
  return managedPages.resolveApexTenant
    ? await managedPages.resolveApexTenant(host, { hostTenantId })
    : await hostTenantId();
}

// Needs a live query (per-tenant published slugs), merged via systemQuery, same
// cross-feature decoupling as legal-pages' own text-content calls; a
// failed/unreachable read degrades to "no managed-pages entries" rather than
// failing the whole route.
async function managedPagesEntries(
  managedPages: ManagedPagesDiscoveryOptions,
  request: DiscoveryRequest,
): Promise<readonly SitemapEntry[]> {
  const tenantId = await managedPagesTenant(managedPages, request);
  if (!tenantId) return [];
  const entries: SitemapEntry[] = [];
  try {
    const data = (await request.systemQuery(
      MANAGED_PAGES_BY_TENANT_PUBLISHED_QN,
      {},
      tenantId,
    )) as {
      pages?: readonly { slug: string; title: string; updatedAt: string }[];
    };
    const basePath = managedPages.basePath ?? "/p";
    for (const page of data.pages ?? []) {
      entries.push({
        loc: `${request.origin}${basePath}/${page.slug}`,
        title: page.title,
        lastmod: page.updatedAt,
      });
    }
  } catch (error) {
    // A rate limit must not look like "pages removed" to a crawler.
    if (error instanceof RateLimitError) throw error;
    // managed-pages unreachable/not mounted — degrade to callback-only entries.
  }
  return entries;
}

// Merges the app callback with the optional legal-pages/managed-pages sources.
// legal-pages routes are static (no per-tenant data), so they come directly from
// the public LEGAL_ROUTES constant.
async function gatherEntries(opts: SeoOptions, request: DiscoveryRequest): Promise<SitemapEntry[]> {
  const appEntries = await opts.sitemapEntries(request.host);
  const legalEntries = opts.includeLegalPages
    ? LEGAL_ROUTES.map((route) => ({ loc: `${request.origin}${route.path}` }))
    : [];
  const managedEntries = opts.managedPages
    ? await managedPagesEntries(opts.managedPages, request)
    : [];
  return [...appEntries, ...legalEntries, ...managedEntries];
}

// Every discovery document differs per host, so the host is part of the ETag and of Vary.
function discoveryResponse(
  request: Request,
  document: { readonly host: string; readonly body: string; readonly contentType: string },
): Response {
  const { host, body, contentType } = document;
  return cachedSecurePageResponse(request, {
    body,
    etag: computeRevisionEtag([host, body]),
    cache: SEO_CACHE,
    extra: { "content-type": `${contentType}; charset=utf-8`, vary: "Host" },
  });
}

// TLS-terminating reverse proxies (ingress-nginx et al.) forward the
// original request over plain HTTP internally, so `c.req.url`'s scheme
// reflects the proxy hop, not what the client actually used — trusting it
// downgraded every legal-pages/managed-pages URL in sitemap.xml/llms.txt to
// http:// in production. `x-forwarded-proto` carries the real scheme;
// fall back to the raw URL only when the header is absent (plain local dev).
function requestHost(c: { req: { header: (name: string) => string | undefined; url: string } }): {
  origin: string;
  host: string;
} {
  const url = new URL(c.req.url);
  const host = c.req.header("host") ?? url.host;
  const forwardedProto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : url.protocol.replace(":", "");
  return { origin: `${protocol}://${host}`, host };
}

// seo — site-discovery routes (sitemap.xml/llms.txt/robots.txt) plus the
// wrapInLayout OG/JSON-LD extension (page-render/layout.ts's `seo` opt) and
// the organizationSchema/webPageSchema/faqPageSchema JSON-LD builders
// (schema-builders.ts, imported directly by apps — not wired into this
// feature's own routes). Complements the apex ApexHead/renderApexPage
// renderer, which already ships full OG/JSON-LD/canonical head handling —
// this feature only fills the site-discovery + CMS-page-head gaps.
export function createSeoFeature(opts: SeoOptions): FeatureDefinition {
  const paths = { ...SEO_DEFAULT_PATHS, ...opts.basePaths };

  return defineFeature("seo", (r) => {
    r.describe(
      `Site-discovery + SEO/AEO/GEO surface for apex/content pages. Serves GET ${paths.sitemap} and GET ${paths.llmsTxt} (both anonymous, revalidate-cached), merging the app-supplied sitemapEntries() callback with legal-pages' fixed routes (includeLegalPages) and/or managed-pages' published slugs (managedPages.resolveApexTenant) when opted in. Serves GET ${paths.robots} only when robotsPolicy is supplied (default off — the static public/robots.txt already covers the common case). Tenant-scoped config keys (seo:config:seo-organization-{name,logo-url}, seo:config:seo-twitter-site, seo:config:seo-llms-summary, seo:config:seo-default-og-image) feed the Organization JSON-LD helper + llms.txt summary. Also exports pure schema.org JSON-LD builders (organizationSchema/webPageSchema/faqPageSchema) for apps to pass into ApexHead.schemaJson or wrapInLayout({ seo: { schemaJson } }) directly — this feature does not inject JSON-LD on its own routes.`,
    );
    r.uiHints({
      displayLabel: "SEO / Site Discovery",
      category: "content",
      recommended: false,
    });
    // config keys need the config feature's write/read machinery to actually
    // function (same hard dependency managed-pages has) — only legal-pages/
    // managed-pages are genuinely optional (merged only when opted in).
    r.requires({ features: ["config"] });
    r.optionalRequires({ features: ["legal-pages", "managed-pages"] });

    r.config({ keys: SEO_CONFIG_KEYS });
    r.queryHandler(seoConfigQuery);

    r.httpRoute({
      method: "GET",
      path: paths.sitemap,
      anonymous: true,
      handler: async (c, { systemQuery, hostTenantId }) => {
        const { origin, host } = requestHost(c);
        let entries: SitemapEntry[];
        try {
          entries = await gatherEntries(opts, { systemQuery, hostTenantId, origin, host });
        } catch (error) {
          if (error instanceof RateLimitError) return rateLimitedTextResponse(error);
          throw error;
        }
        const body = buildSitemapXml(entries);
        return discoveryResponse(c.req.raw, { host, body, contentType: "application/xml" });
      },
    });

    r.httpRoute({
      method: "GET",
      path: paths.llmsTxt,
      anonymous: true,
      handler: async (c, { systemQuery, hostTenantId }) => {
        const { origin, host } = requestHost(c);
        const resolvedTenantId = opts.managedPages
          ? await managedPagesTenant(opts.managedPages, { host, hostTenantId })
          : null;
        const tenantId = resolvedTenantId ?? SYSTEM_TENANT_ID;
        let entries: SitemapEntry[];
        let seoConfig: SeoConfigValues;
        try {
          [entries, seoConfig] = await Promise.all([
            gatherEntries(opts, { systemQuery, hostTenantId, origin, host }),
            readSeoConfig(systemQuery, tenantId),
          ]);
        } catch (error) {
          if (error instanceof RateLimitError) return rateLimitedTextResponse(error);
          throw error;
        }
        const sections =
          entries.length > 0
            ? [
                {
                  heading: "Pages",
                  links: entries.map((e) => ({ title: e.title ?? e.loc, url: e.loc })),
                },
              ]
            : [];
        const text = buildLlmsTxt({
          title: seoConfig.organizationName || host,
          summary: seoConfig.llmsSummary,
          sections,
        });
        return discoveryResponse(c.req.raw, { host, body: text, contentType: "text/plain" });
      },
    });

    if (opts.robotsPolicy) {
      const robotsPolicy = opts.robotsPolicy;
      r.httpRoute({
        method: "GET",
        path: paths.robots,
        anonymous: true,
        handler: async (c) => {
          const { host } = requestHost(c);
          const policy = await robotsPolicy(host);
          const body = buildRobotsTxt(policy);
          return discoveryResponse(c.req.raw, { host, body, contentType: "text/plain" });
        },
      });
    }

    // Boot-check body extracted as a named function—directly unit-testable,
    // following the same "thin job-shell calls testable function" pattern as
    // legal-pages' runLegalPagesBootCheck.
    r.job({
      name: "seo-boot-check",
      trigger: { manual: true },
      runOnBoot: true,
      runIn: "api",
      handler: async (_payload, ctx) =>
        runSeoBootCheck({
          sitemapEntries: opts.sitemapEntries,
          includeLegalPages: opts.includeLegalPages ?? false,
          hasManagedPages: opts.managedPages !== undefined,
          log: ctx.obs.log,
        }),
    });

    return {};
  });
}

export type SeoBootCheckCtx = {
  readonly sitemapEntries: (
    host: string,
  ) => Promise<readonly SitemapEntry[]> | readonly SitemapEntry[];
  readonly includeLegalPages: boolean;
  /** managedPages entries are only resolvable per-request (need a live
   *  tenant + query) — the boot-check can't probe them, so their mere
   *  presence counts as "has a source" rather than sampling actual rows. */
  readonly hasManagedPages: boolean;
  readonly log?: {
    readonly info?: (msg: string) => void;
    readonly warn?: (msg: string) => void;
  };
};

// Exported for direct tests. Throws in NODE_ENV=production when NONE of the
// three entry sources (sitemapEntries() probe, includeLegalPages,
// managedPages) can supply anything — the routes would otherwise serve a
// permanently empty document. Otherwise log.warn. Logs log.info when at
// least one source is present.
export async function runSeoBootCheck(ctx: SeoBootCheckCtx): Promise<void> {
  const sample = await ctx.sitemapEntries("boot-check.invalid");
  const hasSource = sample.length > 0 || ctx.includeLegalPages || ctx.hasManagedPages;

  if (hasSource) {
    ctx.log?.info?.("seo boot-check: sitemap/llms.txt have at least one entry source");
    // skip: at least one entry source exists, nothing to report.
    return;
  }
  const message =
    "seo: sitemapEntries() returned no entries and neither includeLegalPages " +
    "nor managedPages is set — sitemap.xml/llms.txt will serve an empty " +
    "document. Wire real entries, set includeLegalPages:true, or pass managedPages.";
  if (process.env["NODE_ENV"] === "production") {
    throw new Error(`Boot-Validation failed: ${message}`);
  }
  ctx.log?.warn?.(message);
}
