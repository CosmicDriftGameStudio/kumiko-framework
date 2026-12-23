import { describe, expect, test } from "bun:test";
import {
  access,
  createRegistry,
  defineFeature,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { identityFeatures, tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import { createCapOverviewFeature } from "../../cap-overview/feature.ts";
import type { CapSpec } from "../../cap-overview/types.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createTierEngineFeature } from "../../tier-engine/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createAdminShellFeature } from "../feature.ts";
import {
  ADMIN_SHELL_FEATURE,
  DEFAULT_PLATFORM_WORKSPACE_ID,
  DEFAULT_TENANT_WORKSPACE_ID,
} from "../web/constants.ts";
import { ADMIN_SHELL_METRICS_FEATURES, ADMIN_SHELL_TEST_METRICS } from "./metrics-fixture.ts";

type ShellOptions = Omit<NonNullable<Parameters<typeof createAdminShellFeature>[0]>, "metrics">;
const shell = (options: ShellOptions = {}) =>
  createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS, ...options });
const withoutTierFeatures = [
  ...identityFeatures(),
  createAuditFeature(),
  createJobsFeature(),
  ...ADMIN_SHELL_METRICS_FEATURES,
];
const baseFeatures = [...withoutTierFeatures, createTierEngineFeature()];
const features = [...baseFeatures, shell()];

const workspaceId = (id: string) => `${ADMIN_SHELL_FEATURE}:workspace:${id}`;
const TENANT_WORKSPACE = workspaceId(DEFAULT_TENANT_WORKSPACE_ID);
const PLATFORM_WORKSPACE = workspaceId(DEFAULT_PLATFORM_WORKSPACE_ID);

const testCap: CapSpec = {
  id: "widgets",
  label: "test.cap.widgets",
  limit: () => 5,
  usage: async () => 0,
};

describe("admin-shell boot + workspace composition", () => {
  test("validateBoot with user, tenant, audit, jobs, tier-engine", () => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("validateBoot fails without user (platform-overview user-count requires it)", () => {
    const withoutUser = [
      createConfigFeature(),
      createTenantFeature(),
      createAuditFeature(),
      createJobsFeature(),
      ...ADMIN_SHELL_METRICS_FEATURES,
      createTierEngineFeature(),
      shell(),
    ];
    expect(() => validateBoot(withoutUser)).toThrow();
  });

  test("registers tenant + platform workspaces with qualified ids", () => {
    const registry = createRegistry(features);
    expect(registry.getWorkspace(TENANT_WORKSPACE)?.id).toBe(TENANT_WORKSPACE);
    expect(registry.getWorkspace(PLATFORM_WORKSPACE)?.id).toBe(PLATFORM_WORKSPACE);
  });

  test("tenant workspace collects the tenant-area navs of mounted features", () => {
    expect(createRegistry(features).getWorkspaceNavs(TENANT_WORKSPACE)).toEqual([
      "admin-shell:nav:tenant-overview",
      "tenant:nav:members",
      "audit:nav:audit-log",
      "audit:nav:token-access",
    ]);
  });

  test("platform workspace collects the platform-area navs sorted by order", () => {
    expect(createRegistry(features).getWorkspaceNavs(PLATFORM_WORKSPACE)).toEqual([
      "admin-shell:nav:platform-overview",
      "jobs:nav:job-runs",
      "admin-shell:nav:tenants",
      "jobs:nav:event-consumers",
      "admin-shell:nav:users",
      "admin-shell:nav:tier-admin",
      "audit:nav:audit-log-all-tenants",
    ]);
  });

  test("workspace access: tenant=access.admin, platform=systemAdmin", () => {
    const registry = createRegistry(features);
    const tenantWs = registry.getWorkspace(TENANT_WORKSPACE);
    expect(tenantWs?.access).toEqual({ roles: access.admin });
    expect(registry.getWorkspace(PLATFORM_WORKSPACE)?.access).toEqual({
      roles: access.systemAdmin,
    });
    expect(tenantWs?.default).toBe(true);
  });

  test("custom workspace ids via options", () => {
    const registry = createRegistry([
      ...withoutTierFeatures,
      shell({ workspaceIds: { tenant: "admin", platform: "sysadmin" }, includeTierAdmin: false }),
    ]);
    expect(registry.getWorkspace("admin-shell:workspace:admin")?.id).toBeDefined();
    expect(registry.getWorkspace("admin-shell:workspace:sysadmin")?.id).toBeDefined();
    expect(registry.getWorkspaceNavs("admin-shell:workspace:sysadmin")).toEqual([
      "admin-shell:nav:platform-overview",
      "jobs:nav:job-runs",
      "admin-shell:nav:tenants",
      "jobs:nav:event-consumers",
      "admin-shell:nav:users",
      "audit:nav:audit-log-all-tenants",
    ]);
  });

  test("registerWorkspaces:false registers overview screens only", () => {
    const registry = createRegistry([
      ...withoutTierFeatures,
      shell({ registerWorkspaces: false, includeTierAdmin: false }),
    ]);
    expect(registry.getWorkspace(TENANT_WORKSPACE)).toBeUndefined();
    expect(registry.getScreen("admin-shell:screen:tenant-overview")?.id).toBeDefined();
    expect(registry.getScreen("admin-shell:screen:platform-overview")?.id).toBeDefined();
  });

  test("admin-shell nav entries declare icons (sidebar standard)", () => {
    const { navs } = shell({ includeTierAdmin: true });
    for (const id of ["tenant-overview", "platform-overview", "tenants", "tier-admin"] as const) {
      expect(navs[id]?.icon, `admin-shell:nav:${id}`).toBeDefined();
    }
  });

  test("admin-shell registers server translations bundle", () => {
    const { translations } = shell();
    expect(translations?.["admin-shell:nav.tenantOverview"]?.["en"]).toBe("Overview");
    expect(translations?.["screen:tenant-overview.title"]?.["en"]).toBe("Overview");
  });

  test("includeCapOverview:true adds cap-overview nav to both workspaces", () => {
    const registry = createRegistry([
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      createAuditFeature(),
      createJobsFeature(),
      ...ADMIN_SHELL_METRICS_FEATURES,
      createTierEngineFeature(),
      createBillingFoundationFeature(),
      createCapOverviewFeature({ caps: [testCap] }),
      shell({ includeCapOverview: true }),
    ]);
    expect(registry.getWorkspaceNavs(TENANT_WORKSPACE)).toEqual([
      "admin-shell:nav:tenant-overview",
      "tenant:nav:members",
      "admin-shell:nav:my-caps",
      "audit:nav:audit-log",
      "audit:nav:token-access",
    ]);
    expect(registry.getWorkspaceNavs(PLATFORM_WORKSPACE)).toEqual([
      "admin-shell:nav:platform-overview",
      "jobs:nav:job-runs",
      "admin-shell:nav:tenants",
      "jobs:nav:event-consumers",
      "admin-shell:nav:users",
      "admin-shell:nav:tenant-caps",
      "admin-shell:nav:tier-admin",
      "audit:nav:audit-log-all-tenants",
    ]);
    expect(registry.getNav("admin-shell:nav:my-caps")?.screen).toBe("cap-overview:screen:my-caps");
    expect(registry.getNav("admin-shell:nav:tenant-caps")?.screen).toBe(
      "cap-overview:screen:tenant-cap-list",
    );
  });

  test("includeCapOverview default (false) adds no cap-overview nav entries", () => {
    const registry = createRegistry(features);
    expect(registry.getWorkspaceNavs(TENANT_WORKSPACE)).not.toContain("admin-shell:nav:my-caps");
    expect(registry.getWorkspaceNavs(PLATFORM_WORKSPACE)).not.toContain(
      "admin-shell:nav:tenant-caps",
    );
    expect(registry.getNav("admin-shell:nav:my-caps")).toBeUndefined();
    expect(registry.getNav("admin-shell:nav:tenant-caps")).toBeUndefined();
  });
});

// Stand-in for the document-designer package, which bundled-features must not depend on:
// its navs only carry the admin area the workspaces collect by.
const documentDesignerStandIn = defineFeature("document-designer", (r) => {
  r.nav({
    id: "templates",
    label: "test.nav.templates",
    screen: "document-designer:screen:templates",
    order: 15,
    adminArea: "tenant",
  });
  r.nav({
    id: "platform-templates",
    label: "test.nav.platformTemplates",
    screen: "document-designer:screen:platform-templates",
    order: 15,
    adminArea: "platform",
  });
});

describe("admin-shell document-designer navs are collected", () => {
  test("lists each template nav exactly once in its workspace", () => {
    const registry = createRegistry([...features, documentDesignerStandIn]);
    const tenantNavs = registry.getWorkspaceNavs(TENANT_WORKSPACE);
    const platformNavs = registry.getWorkspaceNavs(PLATFORM_WORKSPACE);
    expect(tenantNavs.filter((id) => id === "document-designer:nav:templates")).toHaveLength(1);
    expect(tenantNavs).not.toContain("document-designer:nav:platform-templates");
    expect(
      platformNavs.filter((id) => id === "document-designer:nav:platform-templates"),
    ).toHaveLength(1);
    expect(platformNavs).not.toContain("document-designer:nav:templates");
  });

  test("without document-designer no template navs", () => {
    const registry = createRegistry(features);
    expect(registry.getWorkspaceNavs(TENANT_WORKSPACE)).not.toContain(
      "document-designer:nav:templates",
    );
  });
});

describe("admin-shell with app-owned workspaces", () => {
  test("registerWorkspaces:false plus a collecting app workspace lists the same tenant navs", () => {
    const hostFeature = defineFeature("host", (r) => {
      r.workspace({ id: "host", label: "test.workspace.host", collectAdminArea: "tenant" });
    });
    const appRegistry = createRegistry([
      ...baseFeatures,
      shell({ registerWorkspaces: false }),
      hostFeature,
    ]);
    expect(appRegistry.getWorkspaceNavs("host:workspace:host")).toEqual(
      createRegistry(features).getWorkspaceNavs(TENANT_WORKSPACE),
    );
  });
});

describe("admin-shell includeTenantOverview", () => {
  test("default registers the tenant overview screen and nav", () => {
    const registry = createRegistry(features);
    expect(registry.getScreen("admin-shell:screen:tenant-overview")?.id).toBeDefined();
    expect(registry.getNav("admin-shell:nav:tenant-overview")).toBeDefined();
    expect(registry.getWorkspaceNavs(TENANT_WORKSPACE)).toContain(
      "admin-shell:nav:tenant-overview",
    );
  });

  test("false drops screen, nav and workspace entry and still boots", () => {
    const withoutOverview = [...baseFeatures, shell({ includeTenantOverview: false })];
    expect(() => validateBoot(withoutOverview)).not.toThrow();
    const registry = createRegistry(withoutOverview);
    expect(registry.getScreen("admin-shell:screen:tenant-overview")).toBeUndefined();
    expect(registry.getNav("admin-shell:nav:tenant-overview")).toBeUndefined();
    expect(registry.getWorkspaceNavs(TENANT_WORKSPACE)).toEqual([
      "tenant:nav:members",
      "audit:nav:audit-log",
      "audit:nav:token-access",
    ]);
    expect(registry.getScreen("admin-shell:screen:platform-overview")?.id).toBeDefined();
  });
});

describe("admin-shell overview wiring", () => {
  test("requires metrics and metrics-system", () => {
    const withoutMetrics = [
      ...identityFeatures(),
      createAuditFeature(),
      createJobsFeature(),
      createTierEngineFeature(),
      shell(),
    ];
    expect(() => validateBoot(withoutMetrics)).toThrow();
  });

  test("overview is the first entry of both workspaces, with a lower order than every sibling", () => {
    const registry = createRegistry(features);
    for (const [workspace, overview] of [
      [DEFAULT_TENANT_WORKSPACE_ID, "admin-shell:nav:tenant-overview"],
      [DEFAULT_PLATFORM_WORKSPACE_ID, "admin-shell:nav:platform-overview"],
    ] as const) {
      const navs = registry.getWorkspaceNavs(`${ADMIN_SHELL_FEATURE}:workspace:${workspace}`);
      expect(navs[0]).toBe(overview);
      const overviewOrder = registry.getNav(overview)?.order ?? Number.POSITIVE_INFINITY;
      for (const other of navs.slice(1)) {
        const order = registry.getNav(other)?.order ?? Number.POSITIVE_INFINITY;
        expect(overviewOrder, `${overview} before ${other}`).toBeLessThan(order);
      }
    }
  });
});

describe("admin-shell places the token navs", () => {
  const withTokens = [
    ...identityFeatures(),
    createAuthFoundationFeature(),
    createAuditFeature(),
    createPersonalAccessTokensFeature({ scopes: {} }),
    createJobsFeature(),
    ...ADMIN_SHELL_METRICS_FEATURES,
    createTierEngineFeature(),
    shell(),
  ];

  test("an app that assigns no nav to a workspace gets the token navs in the tenant workspace without an unreachable warning", () => {
    const { warnings } = validateBoot(withTokens);
    const unreachable = warnings.filter((warning) => warning.kind === "nav/screen-unreachable");
    expect(unreachable).toEqual([]);
    const registry = createRegistry(withTokens);
    const tenantNavs = registry.getWorkspaceNavs(TENANT_WORKSPACE);
    expect(tenantNavs).toContain("audit:nav:token-access");
    expect(tenantNavs).toContain("personal-access-tokens:nav:pat-admin");
  });
});
