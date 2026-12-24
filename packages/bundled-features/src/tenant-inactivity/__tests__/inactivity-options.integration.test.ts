import { beforeEach, describe, expect, test } from "bun:test";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import {
  daysBefore,
  FIRST_WARNING_AT,
  inactivitySuite,
  KEEP_URL,
  monthsAfter,
  RULE,
  START,
  TENANT,
} from "./inactivity-stage.ts";

const OTHER_TENANT = testTenantId(77);

let tier: "free" | "paid";
let externalActivity: Temporal.Instant | null;
let failingTenant: string | undefined;
const sourceDbs = new Map<string, TenantDb>();

const app = inactivitySuite({
  resolveTier: async () => tier,
  rulesByTier: { free: RULE, paid: null },
  keepAccountUrl: KEEP_URL,
  activitySources: [
    async ({ db, tenantId }) => {
      if (tenantId === failingTenant) throw new Error("remote app unreachable");
      sourceDbs.set(tenantId, db);
      return externalActivity;
    },
  ],
});

beforeEach(() => {
  tier = "free";
  externalActivity = null;
  failingTenant = undefined;
  sourceDbs.clear();
});

async function checkUntilFirstWarning(): Promise<void> {
  await app.checkTenants();
  await app.checkTenantsAt(FIRST_WARNING_AT);
}

describe("tiers", () => {
  const TWO_YEARS_IN = monthsAfter(START, 24);
  beforeEach(async () => {
    tier = "paid";
    await app.addTenant();
    await app.checkTenants();
    await app.checkTenantsAt(TWO_YEARS_IN);
  });

  test("a tier without a rule is never warned and shows as exempt", async () => {
    expect(app.sent).toHaveLength(0);
    expect(await app.statusOf()).toBe("active");
    expect(await app.outlook()).toMatchObject({ exempt: true, nextStep: null });
  });

  test("after a downgrade to free the period starts at the change", async () => {
    tier = "free";
    const firstWarning = daysBefore(monthsAfter(TWO_YEARS_IN, 12), 30);
    await app.checkTenantsAt(firstWarning.subtract({ hours: 1 }));
    expect(app.sent).toHaveLength(0);
    await app.checkTenantsAt(firstWarning);
    expect(app.sent).toHaveLength(1);
  });
});

test("without app name and token secret the mail says Account and links to the plain page", async () => {
  await app.addTenant();
  await checkUntilFirstWarning();
  expect(app.sent[0]?.subject).toStartWith("Account: ");
  expect(app.sent[0]?.html).toContain("Hi,");
  expect(app.sent[0]?.html).toContain(KEEP_URL);
  expect(app.sent[0]?.html).not.toContain("#token");
});

describe("activity sources", () => {
  const TWO_HOURS_EARLIER = FIRST_WARNING_AT.subtract({ hours: 2 });

  test.each([
    ["past activity counts from then", TWO_HOURS_EARLIER, TWO_HOURS_EARLIER],
    [
      "future activity counts as now, not as a postponement",
      monthsAfter(FIRST_WARNING_AT, 60),
      FIRST_WARNING_AT,
    ],
  ])("%s and replaces the warning", async (_label, reported, counted) => {
    await app.addTenant();
    externalActivity = reported;
    await checkUntilFirstWarning();
    expect(app.sent).toHaveLength(0);
    expect(await app.outlook()).toMatchObject({
      lastActivityAt: counted.toString(),
      nextStepAt: daysBefore(monthsAfter(counted, 12), 30).toString(),
    });
  });

  test("each source call receives the db of its own tenant", async () => {
    await app.addTenant(TENANT, { "first@inactivity.test": "TenantAdmin" });
    await app.addTenant(OTHER_TENANT, { "second@inactivity.test": "TenantAdmin" });
    await checkUntilFirstWarning();

    expect([...sourceDbs.keys()].sort()).toEqual([TENANT, OTHER_TENANT].sort());
    for (const [tenantId, db] of sourceDbs) {
      const memberships = await db.selectMany<{ tenantId: string }>(tenantMembershipsTable, {});
      expect(memberships.map((membership) => membership.tenantId)).toEqual([tenantId]);
    }
  });

  test("a failing source holds back only its own tenant", async () => {
    failingTenant = OTHER_TENANT;
    await app.addTenant(TENANT, { "ok@inactivity.test": "TenantAdmin" });
    await app.addTenant(OTHER_TENANT, { "stuck@inactivity.test": "TenantAdmin" });
    // The job of the failing tenant is reported as failed, the other tenant's job still ran.
    await expect(checkUntilFirstWarning()).rejects.toThrow("remote app unreachable");
    expect(app.recipients()).toEqual(["ok@inactivity.test"]);
    expect(await app.statusOf(TENANT)).toBe("active");
    expect(await app.statusOf(OTHER_TENANT)).toBe("active");
  });
});

describe("recipients", () => {
  test("every Admin gets the warning, once per user", async () => {
    await app.addTenant(TENANT, {
      "admin@inactivity.test": "Admin",
      "plain@inactivity.test": "User",
      "onlyadmin@inactivity.test": "Admin",
    });
    await checkUntilFirstWarning();
    expect(app.recipients()).toEqual(["admin@inactivity.test", "onlyadmin@inactivity.test"]);
  });

  test("each tenant's warning goes only to its own members", async () => {
    await app.addTenant(TENANT, {
      "owner-a@inactivity.test": "TenantAdmin",
      "plain-a@inactivity.test": "User",
    });
    await app.addTenant(OTHER_TENANT, {
      "admin-b@inactivity.test": "TenantAdmin",
      "plain-b@inactivity.test": "User",
    });
    await checkUntilFirstWarning();
    expect(app.recipients()).toEqual(["admin-b@inactivity.test", "owner-a@inactivity.test"]);
  });
});
