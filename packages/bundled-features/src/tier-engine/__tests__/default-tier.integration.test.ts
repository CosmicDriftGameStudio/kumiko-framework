import { expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_USER_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { subjectKeysForEachTest, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTierEngineFeature } from "../feature.ts";
import { createTierResolver } from "../tier-resolver.ts";
import { featureResolverOf, operator, tierStage } from "./tier-engine-stage.ts";

type Tier = "free" | "operator";
const tierMap = {
  free: { features: [], caps: { seats: 1 } },
  operator: { features: ["feat-operator"], caps: { seats: 99 } },
};
const options = { tierMap, defaultTier: "free" } as const;
const house = userOfNewTenant().tenantId;
const reservedForHouse = { operator: [house] };

const tierEngine = createTierEngineFeature(options);
const { stack, grant, grantOf } = tierStage(tierEngine);
const { stack: otherApp } = tierStage(tierEngine);
subjectKeysForEachTest();

test("every new tenant gets an assignment of the default tier from the system", async () => {
  for (const key of ["alpha", "beta"]) {
    const tenant = { key, name: `Tenant ${key}` };
    const { id } = await stack.http.writeOk<{ id: string }>(
      TenantHandlers.create,
      tenant,
      operator,
    );
    expect(await grantOf(id)).toMatchObject({
      tenantId: id,
      tier: "free",
      source: "default",
      insertedById: SYSTEM_USER_ID,
    });
  }
});

// Apps keep features in module singletons, so two stacks may share one instance and its cache.
test("a tier cached before the app starts does not survive the start", async () => {
  const { tenantId } = userOfNewTenant();
  await grant(tenantId, "operator");
  const features = (await featureResolverOf(tierEngine, otherApp))(tenantId);
  expect(features.has("tenant")).toBe(true);
  expect(features.has("feat-operator")).toBe(false);
});

test("a reserved tier stored for a foreign tenant earlier counts as the default tier", async () => {
  const foreign = userOfNewTenant().tenantId;
  await grant(house, "operator");
  await grant(foreign, "operator");

  const restricted = createTierEngineFeature({
    ...options,
    tierTenantRestrictions: reservedForHouse,
  });
  const featuresOf = await featureResolverOf(restricted, stack);
  expect(featuresOf(house).has("feat-operator")).toBe(true);
  expect(featuresOf(foreign).has("feat-operator")).toBe(false);

  const { resolveTierCaps } = createTierResolver({
    capsForTier: (tier: Tier) => tierMap[tier].caps,
    isTierName: (value): value is Tier => value in tierMap,
    defaultTier: "free",
    tierTenantRestrictions: reservedForHouse,
  });
  const capsOf = (tenantId: TenantId) =>
    resolveTierCaps(createTenantDb({ db: stack.db, tenantId }));
  expect(await capsOf(house)).toEqual({ seats: 99 });
  expect(await capsOf(foreign)).toEqual({ seats: 1 });
});
