import { expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createTierEngineFeature } from "../feature.ts";
import { tierStage } from "./tier-engine-stage.ts";

const house = userOfNewTenant().tenantId;
const tierMap = { free: { features: [], caps: {} }, operator: { features: [], caps: {} } };
const options = {
  tierMap,
  defaultTier: "free",
  tierTenantRestrictions: { operator: [house] },
};
const { create, createRefusal, updateRefusal, grant, grantRefusal, grantOf, activeTier } =
  tierStage(createTierEngineFeature(options));

const NOT_ALLOWED = {
  httpStatus: 422,
  details: { reason: "tier_not_allowed_for_tenant", tier: "operator" },
};

test("only the named tenant is granted the reserved tier, an open one goes to anyone", async () => {
  const { tenantId } = userOfNewTenant();
  expect(await grantRefusal(tenantId, "operator")).toMatchObject(NOT_ALLOWED);
  expect(await grantOf(tenantId)).toBeNull();

  await grant(tenantId, "free");
  expect(await grantOf(tenantId)).toMatchObject({ tier: "free" });
  await grant(house, "operator");
  expect(await grantOf(house)).toMatchObject({ tier: "operator" });
});

test("another tenant's assignment is neither created with nor changed to it", async () => {
  const admin = userOfNewTenant(["SystemAdmin"]);
  expect(await createRefusal(admin, "operator")).toMatchObject(NOT_ALLOWED);
  const { data } = await create(admin, "free");
  expect(await updateRefusal(admin, data.id, "operator")).toMatchObject(NOT_ALLOWED);
  expect(await activeTier(admin)).toBe("free");
});

test.each<[string, Parameters<typeof createTierEngineFeature>[0], RegExp]>([
  [
    "a tier outside the tier map",
    { tierTenantRestrictions: { ghost: [house] } },
    /"ghost".*not in tierMap/,
  ],
  [
    "the default tier",
    { tierTenantRestrictions: { free: [house] } },
    /defaultTier "free" cannot be restricted/,
  ],
  [
    "the tier of the trial",
    { trial: { tier: "operator", durationHours: 24 } },
    /trial.tier "operator" cannot be restricted/,
  ],
])("the app does not start with %s reserved", (_name, override, message) => {
  expect(() => createTierEngineFeature({ ...options, ...override })).toThrow(message);
});
