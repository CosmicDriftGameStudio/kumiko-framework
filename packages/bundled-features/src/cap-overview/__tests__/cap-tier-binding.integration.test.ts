import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  createTierEngineFeature,
  TierEngineHandlers,
  tierAssignmentEntity,
} from "../../tier-engine/index.ts";
import { createCapOverviewFeature } from "../feature.ts";
import type { CapSpec } from "../types.ts";
import { CapOverviewQueries, capFieldName } from "../web/constants.ts";

const HOUSE_TENANT = testTenantId(9401);
const FOREIGN_TENANT = testTenantId(9402);
const LIMIT_BY_TIER: Readonly<Record<string, number>> = { free: 5, operator: 100 };

const seatsCap: CapSpec = {
  id: "seats",
  label: "test.cap.seats",
  limit: (tier) => LIMIT_BY_TIER[tier] ?? 0,
  usage: () => Promise.resolve(1),
  subLabel: "test.cap.plan",
};

type UsageResult = {
  rows: readonly {
    id: string;
    limit: number | null;
    subLabelParams?: Readonly<Record<string, string>>;
  }[];
};
type ListResult = {
  rows: readonly { tenantId: string; tier: string; [capField: string]: unknown }[];
};

let stack: TestStack;
const systemAdmin = (id: number, tenantId: typeof HOUSE_TENANT) =>
  createTestUser({ id, tenantId, roles: ["SystemAdmin"] });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature(),
      // Unrestricted on purpose: the stored operator tier of the foreign tenant stands for a row
      // written before the restriction existed, which only the cap-overview binding must hide.
      createTierEngineFeature({
        tierMap: {
          free: { features: [], caps: {} },
          operator: { features: [], caps: {} },
        },
        defaultTier: "free",
      }),
      createCapOverviewFeature({
        caps: [seatsCap],
        tierBinding: { restrictions: { operator: [HOUSE_TENANT] }, defaultTier: "free" },
      }),
    ],
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  configurePiiSubjectKms(new InMemoryKmsAdapter());

  await seedTenant(stack.db, { id: HOUSE_TENANT, key: "cap-binding-house", name: "House" });
  await seedTenant(stack.db, { id: FOREIGN_TENANT, key: "cap-binding-foreign", name: "Foreign" });
  for (const [id, tenantId] of [
    [94011, HOUSE_TENANT],
    [94021, FOREIGN_TENANT],
  ] as const) {
    await stack.http.writeOk(
      TierEngineHandlers.setTenantTier,
      { tenantId, tier: "operator" },
      systemAdmin(id, tenantId),
    );
  }
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

describe("cap-overview tierBinding", () => {
  test("caps:usage limits a foreign tenant as the default tier, the house tenant keeps its tier", async () => {
    const admin = systemAdmin(94012, HOUSE_TENANT);
    const house = await stack.http.queryOk<UsageResult>(CapOverviewQueries.capsUsage, {}, admin);
    expect(house.rows[0]?.limit).toBe(LIMIT_BY_TIER["operator"]);
    expect(house.rows[0]?.subLabelParams?.["tier"]).toBe("operator");

    const foreign = await stack.http.queryOk<UsageResult>(
      CapOverviewQueries.capsUsage,
      { tenantId: FOREIGN_TENANT },
      admin,
    );
    expect(foreign.rows[0]?.limit).toBe(LIMIT_BY_TIER["free"]);
    expect(foreign.rows[0]?.subLabelParams?.["tier"]).toBe("free");
  });

  test("tenant-caps:list shows and filters by the bound tier and limits by it", async () => {
    const admin = systemAdmin(94013, HOUSE_TENANT);
    const all = await stack.http.queryOk<ListResult>(
      CapOverviewQueries.tenantCapsList,
      { limit: 50 },
      admin,
    );
    expect(all.rows.find((row) => row.tenantId === FOREIGN_TENANT)?.tier).toBe("free");
    expect(all.rows.find((row) => row.tenantId === HOUSE_TENANT)?.tier).toBe("operator");

    const free = await stack.http.queryOk<ListResult>(
      CapOverviewQueries.tenantCapsList,
      { limit: 50, filters: [{ field: "tier", op: "eq", value: "free" }] },
      admin,
    );
    expect(free.rows.map((row) => row.tenantId)).toEqual([FOREIGN_TENANT]);

    const foreignRow = all.rows.find((row) => row.tenantId === FOREIGN_TENANT);
    const cell = foreignRow?.[capFieldName("seats")];
    expect(cell).toMatchObject({ limit: LIMIT_BY_TIER["free"] });
  });
});
