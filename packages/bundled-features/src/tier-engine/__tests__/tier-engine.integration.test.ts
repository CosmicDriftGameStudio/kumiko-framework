import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { colleagueOf, outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { TierEngineQueries } from "../web/constants.ts";
import { operator, tierStage } from "./tier-engine-stage.ts";

const {
  stack,
  create,
  createRefusal,
  update,
  updateRefusal,
  grant,
  grantRefusal,
  grantOf,
  activeTier,
  listedTiers,
} = tierStage();

const ACCESS_DENIED = { code: "access_denied" };
const newSystemAdmin = () => userOfNewTenant(["SystemAdmin"]);
const eventTypesOf = async (tenantId: string) =>
  (await selectMany<{ type: string }>(stack.db, eventsTable, { tenantId })).map(({ type }) => type);

test("a system admin assigns a tier to its tenant and changes it", async () => {
  const admin = newSystemAdmin();
  expect(await activeTier(admin)).toBeNull();

  const created = await create(admin, "pro");
  expect(created).toMatchObject({ isNew: true, data: { tier: "pro" } });
  expect(await activeTier(admin)).toBe("pro");

  const updated = await update(admin, created.data.id, "business");
  expect(updated).toMatchObject({ isNew: false, data: { tier: "business" } });
  expect(await activeTier(admin)).toBe("business");
  expect(await listedTiers(admin)).toEqual(["business"]);
});

test("two tenants see only their own tier", async () => {
  const [first, second] = [newSystemAdmin(), newSystemAdmin()];
  await create(first, "pro");
  await create(second, "business");
  expect([await activeTier(first), await listedTiers(first)]).toEqual(["pro", ["pro"]]);
  expect([await activeTier(second), await listedTiers(second)]).toEqual(["business", ["business"]]);
});

// A tenant admin who could write a tier would grant itself a free upgrade.
test.each([
  ["TenantAdmin", "200"],
  ["User", "403 access_denied"],
])("a %s changes no tier; reading its own ends in %s", async (role, readOutcome) => {
  const user = userOfNewTenant([role]);
  expect(await createRefusal(user, "pro")).toMatchObject(ACCESS_DENIED);
  expect(await grantRefusal(user.tenantId, "pro", user)).toMatchObject(ACCESS_DENIED);
  expect(await grantOf(user.tenantId)).toBeNull();

  const systemAdmin = colleagueOf(user, ["SystemAdmin"]);
  const { data } = await create(systemAdmin, "free");
  expect(await updateRefusal(user, data.id, "agency")).toMatchObject(ACCESS_DENIED);
  expect(await activeTier(systemAdmin)).toBe("free");

  const { getActiveTier, list, getTenantTier } = TierEngineQueries;
  const read = async (query: string, payload: object = {}) =>
    outcomeOf(await stack.http.query(query, payload, user));
  expect(await read(getActiveTier)).toBe(readOutcome);
  expect(await read(list)).toBe(readOutcome);
  expect(await read(getTenantTier, { tenantId: user.tenantId })).toBe("403 access_denied");
});

describe("granting a tier to another tenant", () => {
  test("writes to that tenant, marked as granted by hand", async () => {
    const target = userOfNewTenant();
    const { tenantId } = target;
    expect(await grant(tenantId, "pro")).toEqual({ tenantId, tier: "pro", isNew: true });
    expect(await activeTier(target)).toBe("pro");
    expect(await grantOf(tenantId)).toMatchObject({ tier: "pro", source: "manual" });
    expect(await eventTypesOf(tenantId)).toEqual(["tier-assignment.created"]);

    expect(await activeTier(operator)).toBeNull();
    expect(await eventTypesOf(operator.tenantId)).toEqual([]);
  });

  test("a second time changes the same assignment", async () => {
    const target = userOfNewTenant();
    await grant(target.tenantId, "pro");
    const again = await grant(target.tenantId, "business");
    expect(again).toMatchObject({ isNew: false, tier: "business" });
    expect(await grantOf(target.tenantId)).toMatchObject({ tier: "business" });
    expect(await listedTiers(target)).toEqual(["business"]);
  });

  test("cannot pass itself off as the default of a new tenant", async () => {
    const { tenantId } = userOfNewTenant();
    const refusal = await grantRefusal(tenantId, "pro", operator, "default");
    expect(refusal).toMatchObject({ code: "validation_error" });
    expect(await grantOf(tenantId)).toBeNull();
  });
});
