import { describe, expect, test } from "bun:test";
import { access, type FeatureDefinition, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createTierEngineFeature } from "../../tier-engine/index.ts";
import { DEFAULT_CAP_USAGE_ROLES } from "../access.ts";
import { createCapOverviewFeature } from "../feature.ts";
import type { CapSpec } from "../types.ts";
import {
  MY_CAPS_SCREEN_ID,
  PLATFORM_TENANT_CAPS_SCREEN_ID,
  TENANT_CAP_LIST_SCREEN_ID,
} from "../web/constants.ts";

const testCap: CapSpec = {
  id: "widgets",
  label: "test.cap.widgets",
  limit: () => 5,
  usage: async () => 0,
};

describe("cap-overview boot", () => {
  test("boots cleanly with a minimal cap set", () => {
    const features = [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTierEngineFeature(),
      createBillingFoundationFeature(),
      createCapOverviewFeature({ caps: [testCap] }),
    ];
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("boots cleanly with the tier facet enabled (facets + filters schema wiring)", () => {
    const features = [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTierEngineFeature(),
      createBillingFoundationFeature(),
      createCapOverviewFeature({ caps: [testCap], tiers: ["free", "pro"] }),
    ];
    expect(() => validateBoot(features)).not.toThrow();
  });

  describe("tier binding", () => {
    const house = testTenantId(9001);
    const restrictions = { operator: [house] };
    const tierMap = {
      free: { features: [], caps: {} },
      operator: { features: [], caps: {} },
    };
    const featuresWith = (capOverview: FeatureDefinition) => [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTierEngineFeature({
        tierMap,
        defaultTier: "free",
        tierTenantRestrictions: restrictions,
      }),
      createBillingFoundationFeature(),
      capOverview,
    ];

    test("a tier-engine with restrictions and no tierBinding fails boot", () => {
      expect(() =>
        validateBoot(featuresWith(createCapOverviewFeature({ caps: [testCap] }))),
      ).toThrow(/\[cap-overview\/tier-binding-missing\]/);
    });

    test("passing the tierBinding boots", () => {
      const capOverview = createCapOverviewFeature({
        caps: [testCap],
        tierBinding: { restrictions, defaultTier: "free" },
      });
      expect(() => validateBoot(featuresWith(capOverview))).not.toThrow();
    });
  });

  test("registers all three queries and three screens", () => {
    const feature = createCapOverviewFeature({ caps: [testCap] });
    expect(feature.queryHandlers["tenant-caps:list"]).toBeDefined();
    expect(feature.queryHandlers["caps:usage"]).toBeDefined();
    expect(feature.queryHandlers["tenant-options"]).toBeDefined();
    expect(feature.screens[TENANT_CAP_LIST_SCREEN_ID]?.type).toBe("projectionList");
    expect(feature.screens[MY_CAPS_SCREEN_ID]?.type).toBe("dashboard");
    expect(feature.screens[PLATFORM_TENANT_CAPS_SCREEN_ID]?.type).toBe("dashboard");
  });

  test("caps:usage is live for the tier assignment and for what the caps say they read", () => {
    const feature = createCapOverviewFeature({
      caps: [{ ...testCap, liveIfMounted: ["invoice", "app-record"] }, testCap],
    });
    const usage = feature.queryHandlers["caps:usage"];
    expect(usage?.liveEntities).toEqual(["tier-assignment"]);
    expect(usage?.liveIfMounted).toEqual(["invoice", "app-record"]);
  });

  test("default usage visibility is exactly the admin roles", () => {
    expect([...DEFAULT_CAP_USAGE_ROLES]).toEqual([...access.admin]);
    expect(DEFAULT_CAP_USAGE_ROLES).not.toContain("User");
  });

  test("my-caps screen and the query filling its cards carry the SAME rule, default and opted-in", () => {
    const byDefault = createCapOverviewFeature({ caps: [testCap] });
    expect(rolesOf(byDefault.screens[MY_CAPS_SCREEN_ID]?.access)).toEqual([
      ...DEFAULT_CAP_USAGE_ROLES,
    ]);
    expect(rolesOf(byDefault.queryHandlers["caps:usage"]?.access)).toEqual([
      ...DEFAULT_CAP_USAGE_ROLES,
    ]);

    const usageVisibleTo = ["User", "Editor", ...access.admin];
    const widened = createCapOverviewFeature({ caps: [testCap], usageVisibleTo });
    expect(rolesOf(widened.screens[MY_CAPS_SCREEN_ID]?.access)).toEqual(usageVisibleTo);
    expect(rolesOf(widened.queryHandlers["caps:usage"]?.access)).toEqual(usageVisibleTo);
  });

  test("usageVisibleTo rejects unknown and empty role lists", () => {
    expect(() => createCapOverviewFeature({ caps: [testCap], usageVisibleTo: ["Admn"] })).toThrow(
      /unknown role\(s\) "Admn"/,
    );
    expect(() => createCapOverviewFeature({ caps: [testCap], usageVisibleTo: [] })).toThrow(
      /must not be empty/,
    );
  });

  test("the platform-wide screens and their queries stay SystemAdmin-only", () => {
    const feature = createCapOverviewFeature({ caps: [testCap] });
    expect(rolesOf(feature.screens[TENANT_CAP_LIST_SCREEN_ID]?.access)).toEqual(["SystemAdmin"]);
    expect(rolesOf(feature.screens[PLATFORM_TENANT_CAPS_SCREEN_ID]?.access)).toEqual([
      "SystemAdmin",
    ]);
    expect(rolesOf(feature.queryHandlers["tenant-caps:list"]?.access)).toEqual(["SystemAdmin"]);
    expect(rolesOf(feature.queryHandlers["tenant-options"]?.access)).toEqual(["SystemAdmin"]);
  });

  test("tenant-cap-list facet field is a declared column and the list handler schema accepts filters", () => {
    const feature = createCapOverviewFeature({ caps: [testCap], tiers: ["free", "pro"] });
    const screen = feature.screens[TENANT_CAP_LIST_SCREEN_ID];
    if (screen?.type !== "projectionList") throw new Error("expected projectionList screen");
    const facetField = screen.facets?.[0]?.field;
    const columnFields = screen.columns.map((column) =>
      typeof column === "string" ? column : column.field,
    );
    expect(facetField).toBe("tier");
    expect(columnFields).toContain("tier");
    expect(columnFields).toContain(`cap_${testCap.id}`);
  });

  test("no tier facet when `tiers` is omitted", () => {
    const feature = createCapOverviewFeature({ caps: [testCap] });
    const screen = feature.screens[TENANT_CAP_LIST_SCREEN_ID];
    if (screen?.type !== "projectionList") throw new Error("expected projectionList screen");
    expect(screen.facets ?? []).toHaveLength(0);
  });

  // Deep-link: clicking a row on tenant-cap-list must land on THAT tenant's
  // dashboard, not an empty one — the boot validator now lets a navigate
  // rowAction's params through onto a dashboard target when its extractor
  // produces the target's own `filter.id`.
  test("row-click deep-links into platform-tenant-caps with a params extractor matching its filter id", () => {
    const features = [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTierEngineFeature(),
      createBillingFoundationFeature(),
      createCapOverviewFeature({ caps: [testCap] }),
    ];
    expect(() => validateBoot(features)).not.toThrow();

    const feature = createCapOverviewFeature({ caps: [testCap] });
    const listScreen = feature.screens[TENANT_CAP_LIST_SCREEN_ID];
    if (listScreen?.type !== "projectionList") throw new Error("expected projectionList screen");
    const rowAction = listScreen.rowActions?.[0];
    if (rowAction?.kind !== "navigate") throw new Error("expected a navigate rowAction");
    expect(rowAction.rowClick).toBe(true);
    expect(rowAction.screen).toBe(PLATFORM_TENANT_CAPS_SCREEN_ID);
    expect(rowAction.params).toEqual({ map: { tenantId: "tenantId" } });

    const dashboardScreen = feature.screens[PLATFORM_TENANT_CAPS_SCREEN_ID];
    if (dashboardScreen?.type !== "dashboard") throw new Error("expected dashboard screen");
    expect(dashboardScreen.filter?.id).toBe("tenantId");
  });

  test("throws at construction when listCaps references an unknown cap id", () => {
    expect(() =>
      createCapOverviewFeature({ caps: [testCap], listCaps: ["does-not-exist"] }),
    ).toThrow(/unknown cap id "does-not-exist"/);
  });

  test("throws when caps is empty", () => {
    expect(() => createCapOverviewFeature({ caps: [] })).toThrow(/must not be empty/);
  });
});
