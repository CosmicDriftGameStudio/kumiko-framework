import { beforeEach } from "bun:test";
import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { FeatureDefinition, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import {
  BRANDING_TOKENS_QUERY_QN,
  type BrandingTokens,
  createBrandingFeature,
} from "../../branding/index.ts";
import { configStackForSuite } from "../../config/__tests__/config-stage.ts";
import { createManagedPagesFeature, type ManagedPagesWrapLayout } from "../feature.ts";
import { type SeedPageOptions, seedPage } from "../seeding.ts";
import { type PageRow, pagesTable } from "../table.ts";

type Owner = Pick<SessionUser, "tenantId">;
type PagesOptions = Omit<TestStackOptions, "features" | "extraContext"> & {
  readonly branding?: FeatureDefinition;
  readonly extraFeatures?: readonly FeatureDefinition[];
  readonly wrapLayout?: ManagedPagesWrapLayout;
};

/** Every tenant is served under its own id as subdomain, `nobody.` belongs to no tenant. */
export const tenantOfHost = (host: string): string | null => {
  const [subdomain = "nobody"] = host.split(".");
  return subdomain === "nobody" ? null : subdomain;
};
export const everyTenantExists = async () => true;

export function pagesForSuite({
  branding = createBrandingFeature(),
  extraFeatures = [],
  wrapLayout,
  ...options
}: PagesOptions = {}) {
  const pages = createManagedPagesFeature({
    resolveApexTenant: tenantOfHost,
    ...(wrapLayout && { wrapLayout }),
  });
  const config = configStackForSuite([branding, pages, ...extraFeatures], {
    // A default tenant would switch to single-tenant mode and refuse every other X-Tenant.
    anonymousAccess: { tenantExists: everyTenantExists },
    ...options,
  });
  const { stack } = config;

  // All visits come from one address, which may read 60 pages per window.
  beforeEach(() => stack.redis.flushNamespace());

  return {
    ...config,
    visit: async (host: string, slug: string, init?: RequestInit) => {
      const response = await stack.app.request(`http://${host}.example.com/p/${slug}`, init);
      return { status: response.status, headers: response.headers, html: await response.text() };
    },
    seed: ({ tenantId }: Owner, slug: string, page: Partial<SeedPageOptions> = {}) => {
      const defaults = { title: slug, body: "A page.", published: true };
      return seedPage(stack.db, { tenantId, slug, lang: "en", ...defaults, ...page });
    },
    storedPage: async ({ tenantId }: Owner, slug: string): Promise<PageRow> => {
      const page = await fetchOne<PageRow>(stack.db, pagesTable, { tenantId, slug, lang: "en" });
      if (!page) throw new Error(`no page ${slug} is stored`);
      return page;
    },
    pageCount: async ({ tenantId }: Owner) =>
      (await selectMany(stack.db, pagesTable, { tenantId })).length,
    write: (handler: string, payload: Record<string, unknown>, user: SessionUser) =>
      stack.http.writeOk<{ isNew: boolean }>(`managed-pages:write:${handler}`, payload, user),
    refusal: (handler: string, payload: Record<string, unknown>, user: SessionUser) =>
      stack.http.writeErr(`managed-pages:write:${handler}`, payload, user),
    tokens: (user: SessionUser) =>
      stack.http.queryOk<BrandingTokens>(BRANDING_TOKENS_QUERY_QN, {}, user),
  };
}
