import { beforeAll, describe, expect, test } from "bun:test";
import { fetchOne, table as pgTable, text, uuid } from "@cosmicdrift/kumiko-framework/db";
import {
  createAnonymousUser,
  defineFeature,
  type FeatureDefinition,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { outcomeOf, seedRow, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import {
  createAuthFoundationFeature,
  resolveAnonymousAccessFromRegistry,
} from "../../auth-foundation/index.ts";
import { createBrandingFeature } from "../../branding/index.ts";
import { createConfigAccessorFactory, createConfigResolver } from "../../config/index.ts";
import { createManagedPagesFeature } from "../../managed-pages/index.ts";
import { seedPage } from "../../managed-pages/seeding.ts";
import { TenantHandlers } from "../../tenant/index.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createHostDispatch } from "../dispatch.ts";
import { createHostRoutingFeature } from "../feature.ts";
import type { HostRoutingOptions, HostTenantResolver } from "../options.ts";

const APEX = "host-routing.test";
const WHOAMI = "hostprobe:query:whoami";
const ALLOWED_QUERY = "hostprobe:query:allowed";

const tenant = (digit: number, name: string) => ({
  id: `00000000-0000-4000-8000-0000000000a${digit}` as TenantId,
  key: name.toLowerCase(),
  name,
});
const ACME = tenant(1, "Acme");
const GLOBEX = tenant(2, "Globex");
const INITECH = tenant(3, "Initech");
const DISABLED = tenant(4, "Umbrella");

const APEX_PAGE = { kind: "html", file: "index.html" } as const;
const TENANT_PAGE = { kind: "html", file: "tenant.html" } as const;
const UNKNOWN_TENANT_PAGE = { kind: "not-found", file: "unknown-tenant.html" } as const;

// Both echo the tenant the anonymous pipeline resolved for the request.
const probeFeature = defineFeature("hostprobe", (r) => {
  for (const name of ["whoami", "allowed"]) {
    r.queryHandler({
      name,
      schema: z.object({}),
      access: { roles: ["anonymous"] },
      handler: async (query) => ({ tenantId: query.user.tenantId }),
    });
  }
});

function hostSuite(options: HostRoutingOptions, features: readonly FeatureDefinition[] = []) {
  const configResolver = createConfigResolver();
  const stack = setupTestStackForSuite(() => ({
    features: [
      ...identityFeatures(),
      createAuthFoundationFeature(),
      createHostRoutingFeature(options),
      probeFeature,
      ...features,
    ],
    anonymousAccess: {},
    enrichAnonymousAccess: (base, deps) => resolveAnonymousAccessFromRegistry(base, deps),
    extraContext: ({ registry }) => ({
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
    }),
  }));
  beforeAll(async () => {
    for (const each of [ACME, GLOBEX, INITECH, DISABLED]) await seedTenant(stack.db, each);
    await stack.http.writeOk(TenantHandlers.disable, { id: DISABLED.id }, TestUsers.systemAdmin);
  });

  type Call = { readonly type?: string; readonly xTenant?: TenantId; readonly path?: string };
  const dispatch = createHostDispatch(options);
  return {
    stack,

    /** The tenant an anonymous call on `host` runs as, or how it was refused. */
    async tenantOn(host: string, { type = WHOAMI, xTenant, path = "/api/query" }: Call = {}) {
      const headers = { Host: host, ...(xTenant && { "X-Tenant": xTenant }) };
      const response = await stack.http.raw("POST", path, { type, payload: {} }, headers);
      if (!response.ok) return outcomeOf(response);
      const { data } = (await response.json()) as { data: { tenantId: string } };
      return data.tenantId;
    },

    /** What the page dispatch serves, resolving tenants through the real queries. */
    pageAt: (host: string, path = "/", search = "") =>
      dispatch(
        { host, path, search },
        {
          systemQuery: (type, payload, tenantId) =>
            stack.dispatcher.query(type, payload, createAnonymousUser(tenantId)),
        },
      ),
  };
}

const byHost: HostRoutingOptions = {
  tenantBy: "host",
  baseDomain: APEX,
  apex: { file: "index.html" },
  tenant: { file: "tenant.html" },
  unknownTenant: { file: "unknown-tenant.html" },
  locales: { default: "de", prefixed: ["en"] },
};

describe("tenant by host", () => {
  const { tenantOn, pageAt } = hostSuite(byHost);

  test.each([ACME, GLOBEX, INITECH])("the host of $name is its tenant", async ({ id, key }) => {
    expect(await tenantOn(`${key}.${APEX}`)).toBe(id);
    expect(await pageAt(`${key}.${APEX}`)).toEqual(TENANT_PAGE);
  });

  test("X-Tenant naming another real tenant is rejected, not obeyed", async () => {
    expect(await tenantOn(`acme.${APEX}`, { xTenant: GLOBEX.id })).toBe("400 tenant_mismatch");
  });

  test.each([
    ["unknown subdomain", `nope.${APEX}`],
    ["disabled tenant", `${DISABLED.key}.${APEX}`],
    ["apex", APEX],
    ["foreign host", "evil.test"],
  ])("%s has no anonymous tenant, even with X-Tenant", async (_label, host) => {
    expect(await tenantOn(host, { xTenant: ACME.id })).toBe("400 tenant_required");
  });

  test.each(["nope", DISABLED.key])(
    "the page of %s is the one for unknown tenants",
    async (key) => {
      expect(await pageAt(`${key}.${APEX}`)).toEqual(UNKNOWN_TENANT_PAGE);
    },
  );

  test("a default-locale path on the apex redirects to the unprefixed path", async () => {
    const redirect = { kind: "redirect", to: "/pricing", status: 301 } as const;
    expect(await pageAt(APEX, "/de/pricing")).toEqual(redirect);
  });
});

describe("tenant by host with a tenant for the apex", () => {
  const { tenantOn } = hostSuite({ ...byHost, apexAnonymousTenantId: SYSTEM_TENANT_ID });

  test("the apex answers as the configured tenant and rejects a foreign X-Tenant", async () => {
    expect(await tenantOn(APEX)).toBe(SYSTEM_TENANT_ID);
    expect(await tenantOn(APEX, { xTenant: ACME.id })).toBe("400 tenant_mismatch");
    expect(await tenantOn(`acme.${APEX}`)).toBe(ACME.id);
  });
});

describe("tenant by path with a tenant for the apex", () => {
  const { tenantOn } = hostSuite({
    tenantBy: "path",
    tenantPathPrefix: "/t",
    baseDomain: APEX,
    apex: { file: "index.html" },
    tenant: { file: "tenant.html" },
    apexAnonymousTenantId: SYSTEM_TENANT_ID,
  });

  test("the apex default fills in only when the client names no tenant", async () => {
    expect(await tenantOn(APEX)).toBe(SYSTEM_TENANT_ID);
    expect(await tenantOn(APEX, { xTenant: ACME.id })).toBe(ACME.id);
  });
});

describe("tenant by a resolver of the app", () => {
  const SHOP = `shop.${APEX}`;
  const CUSTOM_DOMAIN = "status.globex.example";
  const OLD = `old.${APEX}`;

  const profileTable = pgTable("tenant_profile_fixture", {
    tenantId: uuid("tenant_id").primaryKey(),
    subdomain: text("subdomain"),
    customDomain: text("custom_domain"),
  });

  // Subdomain label and custom domain live in the app's profile table, not in tenant.key.
  const resolveFromProfile: HostTenantResolver = async (host, db) => {
    const suffix = `.${APEX}`;
    const where = host.endsWith(suffix)
      ? { subdomain: host.slice(0, -suffix.length) }
      : { customDomain: host };
    const row = await fetchOne<{ readonly tenantId: TenantId }>(db, profileTable, where);
    return row?.tenantId ?? null;
  };

  const { stack, tenantOn, pageAt } = hostSuite(
    {
      tenantBy: resolveFromProfile,
      tenantPathPrefix: "/a",
      baseDomain: APEX,
      apex: { file: "index.html" },
      tenant: { file: "tenant.html" },
      unknownTenant: { file: "unknown-tenant.html" },
      apexAnonymousTenantId: SYSTEM_TENANT_ID,
      apexAnonymousQueryAllowlist: { [APEX]: [ALLOWED_QUERY] },
      redirects: [{ from: "/legacy", to: "/a", host: APEX }],
    },
    [createBrandingFeature(), createManagedPagesFeature({})],
  );

  beforeAll(async () => {
    await unsafePushTables(stack.db, { profileTable });
    const profiles = [
      { tenantId: ACME.id, subdomain: "shop" },
      { tenantId: GLOBEX.id, customDomain: CUSTOM_DOMAIN },
      { tenantId: DISABLED.id, subdomain: "old" },
    ];
    for (const profile of profiles) await seedRow(stack.db, profileTable, profile);
    for (const { id: tenantId, name } of [ACME, GLOBEX]) {
      await seedPage(stack.db, {
        tenantId,
        slug: "about",
        lang: "en",
        title: `About ${name}`,
        body: `Hello from ${name}`,
        published: true,
      });
    }
  });

  test("subdomain and custom domain from the profile table resolve to their tenant", async () => {
    expect(await tenantOn(SHOP)).toBe(ACME.id);
    expect(await tenantOn(CUSTOM_DOMAIN)).toBe(GLOBEX.id);
  });

  test("the resolver result wins over X-Tenant", async () => {
    expect(await tenantOn(SHOP, { xTenant: GLOBEX.id })).toBe("400 tenant_mismatch");
  });

  test.each([
    ["unknown subdomain", `nope.${APEX}`],
    ["disabled tenant", OLD],
    ["unknown foreign host", "evil.test"],
  ])("%s has no tenant, even with X-Tenant", async (_label, host) => {
    expect(await tenantOn(host, { xTenant: ACME.id })).toBe("400 tenant_required");
  });

  test.each([
    ["a known subdomain", SHOP, "/", TENANT_PAGE],
    ["a known custom domain", CUSTOM_DOMAIN, "/", TENANT_PAGE],
    ["a disabled tenant", OLD, "/", UNKNOWN_TENANT_PAGE],
    ["a foreign host", "evil.test", "/", { kind: "not-found" } as const],
    ["a path tenant on the apex", APEX, `/a/${ACME.key}/dashboard`, TENANT_PAGE],
    ["an unknown path tenant on the apex", APEX, "/a/ghost", UNKNOWN_TENANT_PAGE],
    ["any other path on the apex", APEX, "/pricing", APEX_PAGE],
  ])("page for %s", async (_label, host, path, page) => {
    expect(await pageAt(host, path)).toEqual(page);
  });

  test("a configured redirect answers 301 to its fixed target", async () => {
    const redirect = { kind: "redirect", to: "/a/acme?x=1", status: 301 } as const;
    expect(await pageAt(APEX, "/legacy/acme", "?x=1")).toEqual(redirect);
  });

  // www shares the apex entry of the allowlist instead of keeping the anchor tenant.
  test.each([APEX, `www.${APEX}`])("only allowlisted queries get a tenant on %s", async (host) => {
    expect(await tenantOn(host, { type: ALLOWED_QUERY })).toBe(SYSTEM_TENANT_ID);
    expect(await tenantOn(host)).toBe("400 tenant_required");
  });

  test.each([
    ["/api/stream", "/api/stream"],
    ["percent-encoded /api/query", "/api/%71uery"],
    ["percent-encoded /api/stream", "/api/%73tream"],
    ["a trailing slash", "/api/query/"],
  ])("%s is no way around the allowlist", async (_label, path) => {
    expect(await tenantOn(APEX, { path })).toBe("400 tenant_required");
  });

  test("managed-pages takes the page tenant from the host resolution", async () => {
    const about = (host: string, headers: Record<string, string> = {}) =>
      stack.http.raw("GET", "/p/about", undefined, { Host: host, ...headers });
    const aboutText = async (host: string) => {
      const response = await about(host);
      expect(response.status).toBe(200);
      return response.text();
    };

    expect(await aboutText(SHOP)).toContain("About Acme");
    expect(await aboutText(CUSTOM_DOMAIN)).toContain("About Globex");
    expect((await about(OLD)).status).toBe(404);
    expect((await about(OLD, { "X-Tenant": ACME.id })).status).toBe(404);
    expect((await about(APEX)).status).toBe(404);
  });
});
