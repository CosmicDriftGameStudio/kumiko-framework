// caps:usage: who may read a tenant's usage, what the cap callbacks can see while it is computed
// and what a usage row carries.

import { describe, expect, test } from "bun:test";
import { AccessDeniedError } from "@cosmicdrift/kumiko-framework/errors";
import { colleagueOf, outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import { tierAssignmentTable } from "../../tier-engine/index.ts";
import type { CapSpec } from "../types.ts";
import { CapOverviewQueries } from "../web/constants.ts";
import { capOverviewStage } from "./cap-overview-stage.ts";

const { capsUsage } = CapOverviewQueries;
const widgetsUsed = new Map<string, number>();

const widgets: CapSpec = {
  id: "widgets",
  label: "test.cap.widgets",
  unit: "tokens",
  limit: () => 10,
  usage: async (_db, tenantId) => widgetsUsed.get(tenantId) ?? 0,
  subLabel: "test.cap.plan",
  tierLabels: { pro: "Professional" },
};

const unmeasured: CapSpec = {
  id: "unmeasured",
  label: "test.cap.unmeasured",
  limit: () => 10,
  usage: async () => null,
  subLabel: "test.cap.plan",
  tierLabels: { other: "Other" },
};

// Deliberately no tenantId filter: only the db handed to the callbacks may keep other tenants out.
const unfiltered: CapSpec = {
  id: "unfiltered",
  label: "test.cap.unfiltered",
  limit: async (_tier, { db }) => 10 + (await db.count(tierAssignmentTable)),
  usage: (db) => db.count(tierAssignmentTable),
};

const rawAccess: CapSpec = {
  id: "raw-access",
  label: "test.cap.rawAccess",
  limit: () => 10,
  usage: async (db) => {
    try {
      db.unsafeRawAllTenants();
      return 1;
    } catch (error) {
      return error instanceof AccessDeniedError ? 0 : 2;
    }
  },
};

describe("caps:usage opened to members", () => {
  const { stack, tenantOn, usageOf } = capOverviewStage({
    caps: [widgets, unmeasured, unfiltered, rawAccess],
    usageVisibleTo: ["User", "Editor", "TenantAdmin", "SystemAdmin"],
  });

  async function twoTenants() {
    const own = await tenantOn("pro");
    const other = await tenantOn("pro");
    widgetsUsed.set(own.tenantId, 3).set(other.tenantId, 7);
    return { own, other };
  }

  test.each(["User", "Editor", "TenantAdmin"])(
    "a %s reads the numbers of its own tenant and no other's",
    async (role) => {
      const { own, other } = await twoTenants();

      const rows = await usageOf(colleagueOf(own, [role]));
      expect(Object.keys(rows)).toHaveLength(4);
      expect(rows["widgets"]).toMatchObject({ used: 3, limit: 10, percent: 30, unit: "tokens" });

      const payload = { tenantId: other.tenantId };
      const foreign = await stack.http.query(capsUsage, payload, colleagueOf(own, [role]));
      expect(await outcomeOf(foreign)).toBe("403 tenant_override_requires_system_admin");
    },
  );

  test("a SystemAdmin reads the numbers of the tenant it asks for", async () => {
    const { own, other } = await twoTenants();
    const rows = await usageOf(colleagueOf(own, ["SystemAdmin"]), other.tenantId);
    expect(rows["widgets"]).toMatchObject({ used: 7 });
  });

  test.each(["Admin", "Viewer"])("the role %s is not on the list and is refused", async (role) => {
    const { own } = await twoTenants();
    const response = await stack.http.query(capsUsage, {}, colleagueOf(own, [role]));
    expect(await outcomeOf(response)).toBe("403 access_denied");
  });

  test("a cap nobody measured yet reads as unknown, not as zero", async () => {
    const rows = await usageOf(await tenantOn("pro"));
    expect(rows["unmeasured"]).toMatchObject({ used: null, percent: null });
  });

  test("a callback without a tenant filter still counts only the target tenant's rows", async () => {
    const { own, other } = await twoTenants();
    const targetOnly = { used: 1, limit: 11 };
    expect((await usageOf(own))["unfiltered"]).toMatchObject(targetOnly);

    const operator = colleagueOf(own, ["SystemAdmin"]);
    expect((await usageOf(operator, other.tenantId))["unfiltered"]).toMatchObject(targetOnly);
  });

  test("a callback is denied the raw database of all tenants", async () => {
    const rows = await usageOf(await tenantOn("pro"));
    expect(rows["raw-access"]).toMatchObject({ used: 0 });
  });

  test("the line under a card names the tier by its label, without one by its code", async () => {
    const rows = await usageOf(await tenantOn("pro"));
    const labelled = { tier: "pro", tierLabel: "Professional" };
    expect(rows["widgets"]?.subLabelParams).toEqual(labelled);
    expect(rows["unmeasured"]?.subLabelParams).toEqual({ tier: "pro", tierLabel: "pro" });
  });
});

describe("caps:usage without usageVisibleTo", () => {
  const { stack, tenantOn, usageOf } = capOverviewStage({ caps: [widgets] });

  test("is open to the TenantAdmin and closed to a regular User", async () => {
    const admin = await tenantOn("pro");
    expect(await usageOf(admin)).toHaveProperty("widgets");

    const response = await stack.http.query(capsUsage, {}, colleagueOf(admin, ["User"]));
    expect(await outcomeOf(response)).toBe("403 access_denied");
  });
});
