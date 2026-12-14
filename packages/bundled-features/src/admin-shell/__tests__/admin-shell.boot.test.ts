import { describe, expect, test } from "bun:test";
import {
  access,
  createRegistry,
  defineFeature,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { createAuditFeature } from "../../audit/feature.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import { createCapOverviewFeature } from "../../cap-overview/feature.ts";
import type { CapSpec } from "../../cap-overview/types.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createTierEngineFeature } from "../../tier-engine/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createAdminShellFeature } from "../feature.ts";
import {
  ADMIN_SHELL_FEATURE,
  DEFAULT_PLATFORM_WORKSPACE_ID,
  DEFAULT_TENANT_WORKSPACE_ID,
} from "../web/constants.ts";
import { ADMIN_SHELL_METRICS_FEATURES, ADMIN_SHELL_TEST_METRICS } from "./metrics-fixture.ts";

const features = [
  createConfigFeature(),
  createUserFeature(),
  createTenantFeature(),
  createAuditFeature(),
  createJobsFeature(),
  ...ADMIN_SHELL_METRICS_FEATURES,
  createTierEngineFeature(),
  createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS }),
];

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
      createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS }),
    ];
    expect(() => validateBoot(withoutUser)).toThrow();
  });

  test("registers tenant + platform workspaces with qualified ids", () => {
    const registry = createRegistry(features);
    expect(
      registry.getWorkspace(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`)?.id,
    ).toBe(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`);
    expect(
      registry.getWorkspace(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`)
        ?.id,
    ).toBe(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`);
  });

  test("tenant workspace collects the tenant-area navs of mounted features", () => {
    const registry = createRegistry(features);
    const navs = registry.getWorkspaceNavs(
      `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`,
    );
    expect(navs).toEqual([
      "admin-shell:nav:tenant-overview",
      "tenant:nav:members",
      "audit:nav:audit-log",
      "audit:nav:token-access",
    ]);
  });

  test("platform workspace collects the platform-area navs sorted by order", () => {
    const registry = createRegistry(features);
    const navs = registry.getWorkspaceNavs(
      `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`,
    );
    expect(navs).toEqual([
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
    const tenantWs = registry.getWorkspace(
      `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`,
    );
    const platformWs = registry.getWorkspace(
      `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`,
    );
    expect(tenantWs?.access).toEqual({ roles: access.admin });
    expect(platformWs?.access).toEqual({ roles: access.systemAdmin });
    expect(tenantWs?.default).toBe(true);
  });

  test("custom workspace ids via options", () => {
    const custom = createAdminShellFeature({
      metrics: ADMIN_SHELL_TEST_METRICS,
      workspaceIds: { tenant: "admin", platform: "sysadmin" },
      includeTierAdmin: false,
    });
    const registry = createRegistry([
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuditFeature(),
      createJobsFeature(),
      ...ADMIN_SHELL_METRICS_FEATURES,
      custom,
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
    const shellOnly = createAdminShellFeature({
      metrics: ADMIN_SHELL_TEST_METRICS,
      registerWorkspaces: false,
      includeTierAdmin: false,
    });
    const registry = createRegistry([
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuditFeature(),
      createJobsFeature(),
      ...ADMIN_SHELL_METRICS_FEATURES,
      shellOnly,
    ]);
    expect(
      registry.getWorkspace(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`),
    ).toBeUndefined();
    expect(registry.getScreen("admin-shell:screen:tenant-overview")?.id).toBeDefined();
    expect(registry.getScreen("admin-shell:screen:platform-overview")?.id).toBeDefined();
  });

  test("admin-shell nav entries declare icons (sidebar standard)", () => {
    const shell = createAdminShellFeature({
      metrics: ADMIN_SHELL_TEST_METRICS,
      includeTierAdmin: true,
    });
    const navIds = ["tenant-overview", "platform-overview", "tenants", "tier-admin"] as const;
    for (const id of navIds) {
      expect(shell.navs[id]?.icon, `admin-shell:nav:${id}`).toBeDefined();
    }
  });

  test("admin-shell registers server translations bundle", () => {
    const shell = createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS });
    expect(shell.translations?.["admin-shell:nav.tenantOverview"]?.["en"]).toBe("Overview");
    expect(shell.translations?.["screen:tenant-overview.title"]?.["en"]).toBe("Overview");
  });

  test("includeCapOverview:true adds cap-overview nav to both workspaces", () => {
    const withCapOverview = createAdminShellFeature({
      metrics: ADMIN_SHELL_TEST_METRICS,
      includeCapOverview: true,
    });
    const registry = createRegistry([
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuditFeature(),
      createJobsFeature(),
      ...ADMIN_SHELL_METRICS_FEATURES,
      createTierEngineFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature(),
      createCapOverviewFeature({ caps: [testCap] }),
      withCapOverview,
    ]);
    expect(
      registry.getWorkspaceNavs(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`),
    ).toEqual([
      "admin-shell:nav:tenant-overview",
      "tenant:nav:members",
      "admin-shell:nav:my-caps",
      "audit:nav:audit-log",
      "audit:nav:token-access",
    ]);
    expect(
      registry.getWorkspaceNavs(
        `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`,
      ),
    ).toEqual([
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
    expect(
      registry.getWorkspaceNavs(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`),
    ).not.toContain("admin-shell:nav:my-caps");
    expect(
      registry.getWorkspaceNavs(
        `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`,
      ),
    ).not.toContain("admin-shell:nav:tenant-caps");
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
  const withDesigner = createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS });
  const baseFeatures = [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuditFeature(),
    createJobsFeature(),
    ...ADMIN_SHELL_METRICS_FEATURES,
    createTierEngineFeature(),
  ];

  test("lists each template nav exactly once in its workspace", () => {
    const registry = createRegistry([...baseFeatures, documentDesignerStandIn, withDesigner]);
    const tenantNavs = registry.getWorkspaceNavs(
      `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`,
    );
    const platformNavs = registry.getWorkspaceNavs(
      `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_PLATFORM_WORKSPACE_ID}`,
    );
    expect(tenantNavs.filter((id) => id === "document-designer:nav:templates")).toHaveLength(1);
    expect(tenantNavs).not.toContain("document-designer:nav:platform-templates");
    expect(
      platformNavs.filter((id) => id === "document-designer:nav:platform-templates"),
    ).toHaveLength(1);
    expect(platformNavs).not.toContain("document-designer:nav:templates");
  });

  test("without document-designer no template navs", () => {
    const registry = createRegistry(features);
    expect(
      registry.getWorkspaceNavs(`${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`),
    ).not.toContain("document-designer:nav:templates");
  });
});

describe("admin-shell with app-owned workspaces", () => {
  test("registerWorkspaces:false plus a collecting app workspace lists the same tenant navs", () => {
    const tenantWorkspace = `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`;
    const hostFeature = defineFeature("host", (r) => {
      r.workspace({ id: "host", label: "test.workspace.host", collectAdminArea: "tenant" });
    });
    const appFeatures = [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuditFeature(),
      createJobsFeature(),
      ...ADMIN_SHELL_METRICS_FEATURES,
      createTierEngineFeature(),
      createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS, registerWorkspaces: false }),
      hostFeature,
    ];
    const appRegistry = createRegistry(appFeatures);
    expect(appRegistry.getWorkspaceNavs("host:workspace:host")).toEqual(
      createRegistry(features).getWorkspaceNavs(tenantWorkspace),
    );
  });
});

describe("admin-shell includeTenantOverview", () => {
  const tenantWorkspace = `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`;
  const baseFeatures = [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuditFeature(),
    createJobsFeature(),
    ...ADMIN_SHELL_METRICS_FEATURES,
    createTierEngineFeature(),
  ];

  test("default registers the tenant overview screen and nav", () => {
    const registry = createRegistry(features);
    expect(registry.getScreen("admin-shell:screen:tenant-overview")?.id).toBeDefined();
    expect(registry.getNav("admin-shell:nav:tenant-overview")).toBeDefined();
    expect(registry.getWorkspaceNavs(tenantWorkspace)).toContain("admin-shell:nav:tenant-overview");
  });

  test("false drops screen, nav and workspace entry and still boots", () => {
    const withoutOverview = [
      ...baseFeatures,
      createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS, includeTenantOverview: false }),
    ];
    expect(() => validateBoot(withoutOverview)).not.toThrow();
    const registry = createRegistry(withoutOverview);
    expect(registry.getScreen("admin-shell:screen:tenant-overview")).toBeUndefined();
    expect(registry.getNav("admin-shell:nav:tenant-overview")).toBeUndefined();
    expect(registry.getWorkspaceNavs(tenantWorkspace)).toEqual([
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
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuditFeature(),
      createJobsFeature(),
      createTierEngineFeature(),
      createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS }),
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
  const tenantWorkspace = `${ADMIN_SHELL_FEATURE}:workspace:${DEFAULT_TENANT_WORKSPACE_ID}`;
  const withTokens = [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthFoundationFeature(),
    createAuditFeature(),
    createPersonalAccessTokensFeature({ scopes: {} }),
    createJobsFeature(),
    ...ADMIN_SHELL_METRICS_FEATURES,
    createTierEngineFeature(),
    createAdminShellFeature({ metrics: ADMIN_SHELL_TEST_METRICS }),
  ];

  test("an app that assigns no nav to a workspace gets the token navs in the tenant workspace without an unreachable warning", () => {
    const { warnings } = validateBoot(withTokens);
    const unreachable = warnings.filter((warning) => warning.kind === "nav/screen-unreachable");
    expect(unreachable).toEqual([]);
    const registry = createRegistry(withTokens);
    const tenantNavs = registry.getWorkspaceNavs(tenantWorkspace);
    expect(tenantNavs).toContain("audit:nav:token-access");
    expect(tenantNavs).toContain("personal-access-tokens:nav:pat-admin");
  });
});
