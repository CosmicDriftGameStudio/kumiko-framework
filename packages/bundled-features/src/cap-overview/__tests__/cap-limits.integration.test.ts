// Where a shown limit comes from: runtime config, rows of the target tenant or the tier it is
// allowed to hold; and that a hidden limit is still enforced.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemConfig,
  createSystemUser,
  createTenantConfig,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf, outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createCapCounterFeature } from "../../cap-counter/feature.ts";
import { withCapEnforcement } from "../../cap-counter/with-cap-enforcement.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createTierEngineFeature, TierEngineHandlers } from "../../tier-engine/index.ts";
import type { CapSpec } from "../types.ts";
import { capFieldName } from "../web/constants.ts";
import { capOverviewStage, type ListRow, operatorIn } from "./cap-overview-stage.ts";

const BUDGET_KEY = "limits-probe:config:budget";
const SEATS_KEY = "limits-probe:config:seats";
const READ_SEATS_OF = "limits-probe:query:read-seats-of";
const USE_HIDDEN = "limits-probe:write:use-hidden";
// Distinctive on purpose: the test asserts this number never appears as a limit in the response.
const HIDDEN_LIMIT = 7;

let hiddenRuns = 0;

const limitsProbe = defineFeature("limits-probe", (r) => {
  r.requires({ features: ["config"] });
  const systemAdminOnly = { write: access.systemAdmin, read: access.systemAdmin };
  r.config({
    keys: {
      budget: createSystemConfig("number", { default: 10, ...systemAdminOnly }),
      seats: createTenantConfig("number", { default: 10, ...systemAdminOnly }),
    },
  });
  r.queryHandler({
    name: "read-seats-of",
    schema: z.object({ tenantId: z.string() }),
    handler: async (query, ctx) => {
      const configFor = ctx.tenants.config;
      if (!configFor) throw new Error("ctx.configFor missing");
      return { value: await configFor(query.payload.tenantId as TenantId)(SEATS_KEY) }; // @cast-boundary test payload
    },
    access: { openToAll: { reason: "probe exercises the configFor gate itself" } },
  });
  r.writeHandler(
    withCapEnforcement(
      {
        name: "use-hidden",
        schema: z.object({}),
        access: { roles: ["TenantAdmin"] },
        handler: async () => {
          hiddenRuns += 1;
          return { isSuccess: true as const, data: {} };
        },
      },
      () => ({
        capName: "hidden",
        periodStartIso: "2026-09-01T00:00:00Z",
        limit: HIDDEN_LIMIT,
        profile: "hardSlot",
        notify: () => {},
      }),
    ),
  );
});

const limitFromConfig =
  (key: string): CapSpec["limit"] =>
  async (_tier, { config }) => {
    const value = await config?.(key);
    return typeof value === "number" ? value : null;
  };

const caps: CapSpec[] = [
  {
    id: "budget",
    label: "test.cap.budget",
    limit: limitFromConfig(BUDGET_KEY),
    usage: async () => 4,
  },
  {
    id: "seats",
    label: "test.cap.seats",
    limit: limitFromConfig(SEATS_KEY),
    usage: async () => 4,
  },
  {
    // Stands in for an app-owned add-on booking: the limit reads the target tenant's own row
    // through the db it is handed.
    id: "apps",
    label: "test.cap.apps",
    limit: async (_tier, { db, tenantId }) => {
      const [tenant] = await selectMany<{ key: string }>(db, tenantTable, { id: tenantId });
      return tenant?.key === "booked-extra-apps" ? 10 : 1;
    },
    usage: async () => 3,
  },
  {
    id: "hidden",
    label: "test.cap.hidden",
    showLimit: false,
    limit: () => HIDDEN_LIMIT,
    usage: async () => hiddenRuns,
  },
];

const cellOf = (row: ListRow | undefined, capId: string) => row?.[capFieldName(capId)];

describe("limits from config and from the target tenant's rows", () => {
  const TOKEN = "kpat_cap-limits-admin";
  let tokenSession: SessionUser | null = null;
  const { stack, tenantOn, usageOf, listRowOf } = capOverviewStage(
    { caps },
    {
      features: [createCapCounterFeature(), limitsProbe],
      authConfig: {
        membershipQuery: "limits-probe:query:nonexistent",
        tokenVerifier: async (raw) => (raw === TOKEN ? tokenSession : null),
      },
    },
  );

  const setSeats = (admin: SessionUser, value: number) => {
    const payload = { key: SEATS_KEY, value, scope: "tenant" };
    return stack.http.writeOk(ConfigHandlers.set, payload, operatorIn(admin));
  };

  test("own usage and the operator's list follow a changed config value", async () => {
    const admin = await tenantOn("public");
    expect((await usageOf(admin))["budget"]?.limit).toBe(10);
    const before = { used: 4, limit: 10, fraction: 0.4 };
    expect(cellOf(await listRowOf(admin), "budget")).toEqual(before);

    const payload = { key: BUDGET_KEY, value: 200, scope: "system" };
    await stack.http.writeOk(ConfigHandlers.set, payload, TestUsers.systemAdmin);

    expect((await usageOf(admin))["budget"]?.limit).toBe(200);
    const after = { used: 4, limit: 200, fraction: 0.02 };
    expect(cellOf(await listRowOf(admin), "budget")).toEqual(after);
  });

  test("an operator sees every tenant's own limit, never that of its own tenant", async () => {
    const own = await tenantOn("pro");
    const booked = await tenantOn("pro", "Booked", "booked-extra-apps");
    const untouched = await tenantOn("pro");
    await setSeats(own, 111);
    await setSeats(booked, 222);
    const operator = operatorIn(own);

    for (const [tenant, seats, apps] of [
      [own, 111, 1],
      [booked, 222, 10],
      [untouched, 10, 1],
    ] as const) {
      const usage = await usageOf(operator, tenant.tenantId);
      expect(usage).toMatchObject({ seats: { limit: seats }, apps: { limit: apps } });
      const row = await listRowOf(tenant, operator);
      expect(cellOf(row, "seats")).toMatchObject({ limit: seats });
      expect(cellOf(row, "apps")).toMatchObject({ limit: apps });
    }
    const withoutTarget = await usageOf(operator);
    expect(withoutTarget).toMatchObject({ seats: { limit: 111 }, apps: { limit: 1 } });
  });

  test("showLimit:false keeps the limit out of the response, cap-counter still enforces it", async () => {
    const admin = await tenantOn("public");
    for (let use = 0; use < HIDDEN_LIMIT; use++) await stack.http.writeOk(USE_HIDDEN, {}, admin);
    expect(hiddenRuns).toBe(HIDDEN_LIMIT);

    expect((await stack.http.writeErr(USE_HIDDEN, {}, admin)).code).toBe("cap_exceeded");
    expect(hiddenRuns).toBe(HIDDEN_LIMIT);

    const { hidden, apps } = await usageOf(admin);
    const countOnly = { used: HIDDEN_LIMIT, limit: null, percent: null, tone: "default" };
    expect(hidden).toMatchObject(countOnly);
    expect(JSON.stringify(hidden)).not.toMatch(new RegExp(`"limit":${HIDDEN_LIMIT}\\b`));
    expect(apps).toMatchObject({ used: 3, limit: 1 });
  });

  describe("reading the config of a given tenant", () => {
    async function twoTenants() {
      const own = userOfNewTenant();
      const other = userOfNewTenant();
      await setSeats(own, 111);
      await setSeats(other, 222);
      return { own, other };
    }

    test("a tenant's admin may read its own, not another tenant's", async () => {
      const { own, other } = await twoTenants();
      const mine = await stack.http.queryOk(READ_SEATS_OF, { tenantId: own.tenantId }, own);
      expect(mine).toEqual({ value: 111 });

      const foreign = await stack.http.query(READ_SEATS_OF, { tenantId: other.tenantId }, own);
      expect(await outcomeOf(foreign)).toBe("403 config_for_requires_system_admin");
    });

    test("a SystemAdmin and the system identity may read another tenant's", async () => {
      const { own, other } = await twoTenants();
      const target = { tenantId: other.tenantId };
      const seen = await stack.http.queryOk(READ_SEATS_OF, target, operatorIn(own));
      expect(seen).toEqual({ value: 222 });

      const system = createSystemUser(own.tenantId);
      expect(await stack.dispatcher.query(READ_SEATS_OF, target, system)).toEqual({ value: 222 });
    });

    test("a token session stays in its own tenant, even with the SystemAdmin role", async () => {
      const { own, other } = await twoTenants();
      const tokenId = "00000000-0000-4000-8000-0000000093a1";
      const pat = { tokenId, scopes: [], allowedQns: [READ_SEATS_OF] };
      tokenSession = { ...operatorIn(own), pat };
      const readSeatsOf = ({ tenantId }: SessionUser) =>
        stack.app.request("/api/query", {
          method: "POST",
          headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ type: READ_SEATS_OF, payload: { tenantId } }),
        });

      const mine = await readSeatsOf(own);
      expect(mine.status).toBe(200);
      expect(await mine.json()).toMatchObject({ data: { value: 111 } });
      expect(await outcomeOf(await readSeatsOf(other))).toBe("403 token_session_tenant_bound");
    });
  });
});

describe("limits by the tier a tenant is allowed to hold", () => {
  const HOUSE = testTenantId(9401);
  const limitByTier: Readonly<Record<string, number>> = { free: 5, operator: 100 };
  const seats: CapSpec = {
    id: "seats",
    label: "test.cap.seats",
    limit: (tier) => limitByTier[tier] ?? 0,
    usage: async () => 1,
    subLabel: "test.cap.plan",
  };
  const nothingIncluded = { features: [], caps: {} };
  const { stack, usageOf, listed, listRowOf } = capOverviewStage(
    {
      caps: [seats],
      tierBinding: { restrictions: { operator: [HOUSE] }, defaultTier: "free" },
    },
    {
      // Unrestricted on purpose: the stored operator tier of the foreign tenant stands for a row
      // written before the restriction existed, which only the cap-overview binding must hide.
      tierEngine: createTierEngineFeature({
        tierMap: { free: nothingIncluded, operator: nothingIncluded },
        defaultTier: "free",
      }),
    },
  );

  test("a restricted tier counts as the default one outside the tenants it is bound to", async () => {
    const foreign = colleagueOf(userOfNewTenant(), ["SystemAdmin"]);
    const house = { ...foreign, tenantId: HOUSE };
    for (const { tenantId } of [house, foreign]) {
      await seedTenant(stack.db, { id: tenantId, key: `bound-${tenantId}`, name: "Bound" });
      const payload = { tenantId, tier: "operator" };
      await stack.http.writeOk(TierEngineHandlers.setTenantTier, payload, house);
    }

    for (const [tenant, tier, limit] of [
      [house, "operator", 100],
      [foreign, "free", 5],
    ] as const) {
      const usage = await usageOf(house, tenant.tenantId);
      expect(usage).toMatchObject({ seats: { limit, subLabelParams: { tier } } });
      const row = await listRowOf(tenant);
      expect(row?.tier).toBe(tier);
      expect(cellOf(row, "seats")).toMatchObject({ limit });

      const { rows } = await listed({ filters: [{ field: "tier", op: "eq", value: tier }] });
      expect(rows.map((hit) => hit.tenantId)).toEqual([tenant.tenantId]);
    }
  });
});
