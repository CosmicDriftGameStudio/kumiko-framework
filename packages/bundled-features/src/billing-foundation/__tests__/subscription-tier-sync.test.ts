// Unit-test for effectiveTierFromSubscription. The DB-touching half
// (syncTierFromSubscription, the wired route) is exercised via the app-level
// test suites of its two current consumers (show-pony, publicstatus) — those
// migrate onto this factory in a follow-up PR, carrying their
// existing integration coverage with them.

import { describe, expect, test } from "bun:test";
import {
  TierAssignmentSources,
  TierEngineQueries,
  tierAssignmentAggregateId,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import type { TenantId, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { tierRestrictionFailure } from "../../tier-engine/tier-tenant-restrictions.ts";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import {
  createSubscriptionTierSync,
  effectiveTierFromSubscription,
  TIER_SYNC_MANUAL_GRANT_SKIPPED,
  TIER_SYNC_TIER_RESTRICTED,
} from "../subscription-tier-sync.ts";
import type { SubscriptionEvent } from "../types.ts";
import {
  BillingEventKinds,
  SubscriptionEventTypes,
  SubscriptionFoundationQueries,
  SubscriptionStatuses,
} from "../web/constants.ts";

type TestTier = "free" | "starter" | "pro";
const isTierName = (v: string): v is TestTier => v === "free" || v === "starter" || v === "pro";

function subscriptionRows(tenantId: TenantId, tier: TestTier) {
  const id = subscriptionAggregateId(tenantId);
  return { rows: [{ id, status: SubscriptionStatuses.active, tier }] };
}

function fakeRouteDeps(
  tenantId: TenantId,
  subscribedTier: TestTier,
  grantedTier: TestTier,
  source: string,
) {
  const writes: string[] = [];
  return {
    writes,
    deps: {
      dispatchSystemQuery: async ({ handlerQn }: { handlerQn: string }) => {
        if (handlerQn === SubscriptionFoundationQueries.listSubscriptions) {
          return subscriptionRows(tenantId, subscribedTier);
        }
        expect(handlerQn).toBe(TierEngineQueries.list);
        const id = tierAssignmentAggregateId(tenantId);
        return { rows: [{ id, version: 1, tenantId, tier: grantedTier, source }] };
      },
      dispatchSystemWrite: async ({ handlerQn }: { handlerQn: string }): Promise<WriteResult> => {
        writes.push(handlerQn);
        return { isSuccess: true, data: {} };
      },
    },
  };
}

const createSync = (afterSync?: Parameters<typeof createSubscriptionTierSync>[0]["afterSync"]) =>
  createSubscriptionTierSync({ isTierName, defaultTier: "free", ...(afterSync && { afterSync }) });

describe("effectiveTierFromSubscription", () => {
  const effective = (status: string | undefined, tier: string) =>
    effectiveTierFromSubscription(status, tier, isTierName, "free");

  test("active subscription with a known tier → that tier", () => {
    expect(effective(SubscriptionStatuses.active, "pro")).toBe("pro");
  });

  test("trialing counts as usable", () => {
    expect(effective(SubscriptionStatuses.trialing, "starter")).toBe("starter");
  });

  test("canceled/past_due/unknown status → default tier", () => {
    expect(effective("canceled", "pro")).toBe("free");
    expect(effective(undefined, "pro")).toBe("free");
  });

  test("unrecognized tier name → default tier", () => {
    expect(effective(SubscriptionStatuses.active, "enterprise")).toBe("free");
  });
});

describe("syncTierFromSubscription with a manual grant", () => {
  const tenantId = "00000000-0000-4000-8000-000000000042" as TenantId;
  const { syncTierFromSubscription } = createSync();
  const manual = TierAssignmentSources.manual;

  test("a manual grant that differs from the subscription is kept and reported with its own code", async () => {
    const { deps, writes } = fakeRouteDeps(tenantId, "starter", "pro", manual);
    const outcome = await syncTierFromSubscription(tenantId, deps);
    expect(outcome?.code).toBe(TIER_SYNC_MANUAL_GRANT_SKIPPED);
    expect(writes).toEqual([]);
  });

  test("a manual grant equal to the subscription's tier needs no report", async () => {
    const { deps, writes } = fakeRouteDeps(tenantId, "pro", "pro", manual);
    expect(await syncTierFromSubscription(tenantId, deps)).toBeNull();
    expect(writes).toEqual([]);
  });
});

describe("syncTierFromSubscription with a tier bound to other tenants", () => {
  const tenantId = "00000000-0000-4000-8000-000000000044" as TenantId;
  const { syncTierFromSubscription } = createSync();

  test("a refused write because of the binding is skipped, not a failed sync", async () => {
    let writes = 0;
    const outcome = await syncTierFromSubscription(tenantId, {
      dispatchSystemQuery: async ({ handlerQn }: { handlerQn: string }) =>
        handlerQn === SubscriptionFoundationQueries.listSubscriptions
          ? subscriptionRows(tenantId, "pro")
          : { rows: [] },
      dispatchSystemWrite: async (): Promise<WriteResult> => {
        writes += 1;
        const refused = tierRestrictionFailure({ pro: [] }, tenantId, "pro");
        if (refused === null) throw new Error("tier pro must be reserved for no tenant");
        return refused;
      },
    });
    expect(outcome?.code).toBe(TIER_SYNC_TIER_RESTRICTED);
    expect(writes).toBe(1);
  });
});

describe("afterSync hook", () => {
  const tenantId = "00000000-0000-4000-8000-000000000043" as TenantId;
  const event: SubscriptionEvent = {
    kind: BillingEventKinds.subscription,
    providerEventId: "evt_1",
    providerName: "stripe",
    type: SubscriptionEventTypes.updated,
    tenantId,
    providerCustomerId: "cus_1",
    providerSubscriptionId: "sub_1",
    status: SubscriptionStatuses.active,
    tier: "pro",
    currentPeriodEnd: "2030-01-01T00:00:00.000Z",
  };
  const routeDeps = (assignedTier: TestTier) =>
    fakeRouteDeps(tenantId, "pro", assignedTier, TierAssignmentSources.billing);

  test.each([
    ["an unchanged tier still calls the hook with changed: false", "pro", false, 0],
    ["a tier change calls the hook with changed: true", "free", true, 1],
  ] as const)("%s", async (_, assignedTier, changed, writeCount) => {
    const calls: Array<{ tier: string; changed: boolean }> = [];
    const { syncAndNotify } = createSync(async (result) => {
      calls.push({ tier: result.tier, changed: result.changed });
    });
    const { deps, writes } = routeDeps(assignedTier);

    expect(await syncAndNotify(tenantId, event, deps)).toBeNull();
    expect(calls).toEqual([{ tier: "pro", changed }]);
    expect(writes).toHaveLength(writeCount);
  });

  test("a throwing hook is reported as a sync error without its text", async () => {
    const { syncAndNotify } = createSync(async () => {
      throw new Error("Max Mustermann +49 170 1234567");
    });

    const error = await syncAndNotify(tenantId, event, routeDeps("pro").deps);
    expect(error).toEqual({
      code: "tier_sync_after_hook_failed",
      message: "afterSync threw Error",
    });
    expect(JSON.stringify(error)).not.toContain("Mustermann");
    expect(JSON.stringify(error)).not.toContain("1234567");
  });

  test("a throwing dispatch is reported with its error class and code, not its text", async () => {
    const { syncTierFromSubscription } = createSync();
    const adapterError = Object.assign(new TypeError("Max Mustermann +49 170 1234567"), {
      code: "ECONNRESET",
    });

    const error = await syncTierFromSubscription(tenantId, {
      dispatchSystemQuery: async () => {
        throw adapterError;
      },
      dispatchSystemWrite: async (): Promise<WriteResult> => ({ isSuccess: true, data: {} }),
    });

    expect(error).toEqual({
      code: "tier_sync_failed",
      message: "tier sync threw TypeError (ECONNRESET)",
    });
  });
});
