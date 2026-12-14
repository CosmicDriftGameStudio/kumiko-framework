import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { tierAssignmentEntity } from "../entity.ts";
import { createTierEngineFeature } from "../feature.ts";
import { TierEngineHandlers } from "../web/constants.ts";

const HOUSE_TENANT = testTenantId(7001);
const OTHER_TENANT = testTenantId(7002);
const tierMap = {
  free: { features: [], caps: {} },
  operator: { features: [], caps: {} },
};

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createTierEngineFeature({
        tierMap,
        defaultTier: "free",
        tierTenantRestrictions: { operator: [HOUSE_TENANT] },
      }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
});

function adminFor(tenantId: typeof HOUSE_TENANT, id: number) {
  return createTestUser({ id, tenantId, roles: ["TenantAdmin", "SystemAdmin"] });
}

describe("tierTenantRestrictions", () => {
  test("set-tenant-tier refuses a reserved tier for another tenant with a typed error", async () => {
    const error = await stack.http.writeErr(
      TierEngineHandlers.setTenantTier,
      { tenantId: OTHER_TENANT, tier: "operator" },
      adminFor(OTHER_TENANT, 7002),
    );
    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({
      reason: "tier_not_allowed_for_tenant",
      tier: "operator",
    });
  });

  test("set-tenant-tier accepts the reserved tier for the named tenant and open tiers for anyone", async () => {
    await stack.http.writeOk(
      TierEngineHandlers.setTenantTier,
      { tenantId: HOUSE_TENANT, tier: "operator" },
      adminFor(HOUSE_TENANT, 7001),
    );
    await stack.http.writeOk(
      TierEngineHandlers.setTenantTier,
      { tenantId: OTHER_TENANT, tier: "free" },
      adminFor(OTHER_TENANT, 7002),
    );
  });

  test("tier-assignment create and update refuse the reserved tier for another tenant", async () => {
    const admin = adminFor(testTenantId(7003), 7003);
    const createError = await stack.http.writeErr(
      TierEngineHandlers.create,
      { tier: "operator" },
      admin,
    );
    expect(createError.details).toMatchObject({ reason: "tier_not_allowed_for_tenant" });

    const created = await stack.http.writeOk(TierEngineHandlers.create, { tier: "free" }, admin);
    const id = (created!["data"] as Record<string, unknown>)["id"] as string;
    const updateError = await stack.http.writeErr(
      TierEngineHandlers.update,
      { id, version: 1, changes: { tier: "operator" } },
      admin,
    );
    expect(updateError.details).toMatchObject({ reason: "tier_not_allowed_for_tenant" });
  });
});

describe("tierTenantRestrictions config checks", () => {
  test("a restriction on a tier outside tierMap fails at boot", () => {
    expect(() =>
      createTierEngineFeature({ tierMap, tierTenantRestrictions: { ghost: [HOUSE_TENANT] } }),
    ).toThrow(/"ghost".*not in tierMap/);
  });

  test("restricting the defaultTier fails at boot", () => {
    expect(() =>
      createTierEngineFeature({
        tierMap,
        defaultTier: "free",
        tierTenantRestrictions: { free: [HOUSE_TENANT] },
      }),
    ).toThrow(/defaultTier "free" cannot be restricted/);
  });

  test("a trial on a restricted tier fails at boot", () => {
    expect(() =>
      createTierEngineFeature({
        tierMap,
        defaultTier: "free",
        trial: { tier: "operator", durationHours: 24 },
        tierTenantRestrictions: { operator: [HOUSE_TENANT] },
      }),
    ).toThrow(/trial.tier "operator" cannot be restricted/);
  });
});
