// createSubscriptionTierSync: the tier assignment follows the subscription. The webhook route has
// a fixed path, so every combination of options needs a stack of its own.

import { beforeAll, describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { testRunQueueNamePrefix, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { tierAssignmentEntity } from "../../tier-engine/entity.ts";
import { createTierEngineFeature } from "../../tier-engine/feature.ts";
import {
  TierAssignmentSources,
  TierEngineHandlers,
  TierEngineQueries,
} from "../../tier-engine/web/constants.ts";
import { createSubscriptionTierSync } from "../subscription-tier-sync.ts";
import type { SubscriptionEvent } from "../types.ts";
import { SubscriptionEventTypes, SubscriptionStatuses } from "../web/constants.ts";
import { billingSuite, stageProvider } from "./billing-stage.ts";

type Tier = "free" | "starter" | "pro" | "team";
const isTierName = (value: string): value is Tier =>
  ["free", "starter", "pro", "team"].includes(value);
const tierEngine = createTierEngineFeature({
  defaultTier: "free",
  tierMap: {
    free: { features: [], caps: { maxItems: 1 } },
    starter: { features: [], caps: { maxItems: 10 } },
    pro: { features: [], caps: { maxItems: 100 } },
    team: { features: [], caps: { maxItems: 1000 } },
  },
});
const { manual, billing } = TierAssignmentSources;
const updated = { type: SubscriptionEventTypes.updated };
const canceled = {
  type: SubscriptionEventTypes.canceled,
  status: SubscriptionStatuses.canceled,
};

type TierSync = ReturnType<typeof createSubscriptionTierSync<Tier>>;
type SuiteOptions = Parameters<typeof billingSuite>[0];

function tierSyncSuite(
  onSyncError: "log" | "fail-webhook" | undefined,
  options: (sync: TierSync) => SuiteOptions,
) {
  const sync = createSubscriptionTierSync<Tier>({ isTierName, defaultTier: "free", onSyncError });
  const route = sync.createWebhookRoute();
  const { stack, as } = billingSuite({ extraRoutes: [route], ...options(sync) });
  beforeAll(async () => {
    await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  });
  return {
    stack,
    buyer() {
      const actor = as();
      const { tenantId, systemWrite } = actor;
      const system = { ...actor.user, roles: ["SystemAdmin"] };
      return {
        ...actor,
        webhook: (change?: Partial<SubscriptionEvent>) => actor.webhook(change, route.path),
        setTier: (tier: Tier, source?: string) =>
          systemWrite(TierEngineHandlers.setTenantTier, { tenantId, tier, source }),
        assignments: async () => {
          const listed = await stack.http.queryOk<{ rows: readonly Record<string, unknown>[] }>(
            TierEngineQueries.list,
            {},
            system,
          );
          return listed.rows.map(({ tier, source }) => ({ tier, source }));
        },
      };
    },
  };
}

// Without tier-engine the sync finds no handler, as in an app that forgot to mount it.
describe("a sync that fails because tier-engine is missing", () => {
  const logging = tierSyncSuite(undefined, () => ({}));
  const failing = tierSyncSuite("fail-webhook", () => ({}));

  test("is only logged by default: the webhook succeeds", async () => {
    expect((await logging.buyer().webhook()).status).toBe(200);
  });

  test("fails the webhook with 'fail-webhook'", async () => {
    const response = await failing.buyer().webhook();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.code).toBe("subscription_webhook_processing_failed");
  });
});

describe("the tier assignment after a webhook", () => {
  const { buyer } = tierSyncSuite(undefined, () => ({ features: [tierEngine] }));

  test("follows the subscription and falls back to the default when it is canceled", async () => {
    const tenant = buyer();
    expect((await tenant.webhook({ tier: "pro" })).status).toBe(200);
    expect(await tenant.assignments()).toEqual([{ tier: "pro", source: billing }]);
    expect((await tenant.webhook({ ...canceled, tier: "pro" })).status).toBe(200);
    expect(await tenant.assignments()).toEqual([{ tier: "free", source: billing }]);
  });

  test("keeps a manual grant when a subscription is created and canceled", async () => {
    const tenant = buyer();
    await tenant.setTier("pro");
    expect((await tenant.webhook({ tier: "starter" })).status).toBe(200);
    expect(await tenant.assignments()).toEqual([{ tier: "pro", source: manual }]);
    expect((await tenant.webhook({ ...canceled, tier: "starter" })).status).toBe(200);
    expect(await tenant.assignments()).toEqual([{ tier: "pro", source: manual }]);
  });

  test("follows again once the grant is handed back to billing", async () => {
    const tenant = buyer();
    await tenant.setTier("pro");
    await tenant.webhook({ tier: "team" });
    expect(await tenant.assignments()).toEqual([{ tier: "pro", source: manual }]);

    await tenant.setTier("pro", billing);
    await tenant.webhook({ ...updated, tier: "team" });
    expect(await tenant.assignments()).toEqual([{ tier: "team", source: billing }]);
  });
});

describe("'fail-webhook' and the provider's retry", () => {
  const { stack, buyer } = tierSyncSuite("fail-webhook", () => ({ features: [tierEngine] }));

  test("the same event is a duplicate for billing and still repairs the tier", async () => {
    const tenant = buyer();
    const event = await tenant.ledgered({ tier: "pro" });
    await asRawClient(stack.db).unsafe("DROP TABLE read_tier_assignments");
    expect((await tenant.webhook(event)).status).toBe(500);

    await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
    const retry = await tenant.webhook(event);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ duplicate: true });
    expect(await tenant.assignments()).toEqual([{ tier: "pro", source: billing }]);
  });
});

describe("createFeature", () => {
  const provider = stageProvider("stripe", {
    retrieveSubscription: async (_ctx, providerSubscriptionId) => ({
      providerCustomerId: providerSubscriptionId.replace("sub_", "cus_"),
      providerSubscriptionId,
      status: SubscriptionStatuses.canceled,
      tier: "pro",
      currentPeriodEnd: "2026-06-01T00:00:00Z",
      cancelAt: null,
    }),
  });
  const { stack, buyer } = tierSyncSuite(undefined, (sync) => ({
    providers: [provider],
    features: [tierEngine, sync.createFeature()],
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("subscription-tier-sync"),
    },
  }));

  test("a cancellation no webhook reported moves the tier back to the default", async () => {
    const tenant = buyer();
    expect((await tenant.webhook({ tier: "pro" })).status).toBe(200);
    expect(await tenant.assignments()).toMatchObject([{ tier: "pro" }]);

    expect(await tenant.sync()).toEqual({ synced: true });
    await stack.drainJobs();
    expect(await tenant.assignments()).toEqual([{ tier: "free", source: billing }]);
  });
});
