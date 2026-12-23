// Integration-test for the sync-subscription write-handler (the
// sync-subscriptions job's backfill target) — real HTTP dispatch through
// setupTestStack, never createTestDispatcher. Provider-specific
// retrieveSubscription mapping (Stripe) is covered in subscription-stripe's
// own plugin-methods.test.ts; this only proves the foundation's own
// no-live-subscription/provider_cannot_retrieve/not_found/unchanged/synced
// branching and that a synced drift lands as a real subscription.updated
// event on the aggregate stream.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectSuccess,
  resetPiiSubjectKmsForTests,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { subscriptionAggregateId } from "../aggregate-id.ts";
import { CHECKOUT_OPENED_EVENT_QN } from "../events.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type { ProviderSubscriptionSnapshot, SubscriptionProviderPlugin } from "../types.ts";
import {
  SubscriptionFoundationHandlers,
  SubscriptionFoundationQueries,
  SubscriptionStatuses,
} from "../web/constants.ts";
import { openSubscriptionCheckout, priceIdForTier } from "./ledgered-subscription.ts";

let retrieveSnapshot: ProviderSubscriptionSnapshot | null = null;
// Keyed by providerSubscriptionId — the job-path test fans the same
// dispatch out to multiple tenants concurrently, each needing its own
// snapshot; the single `retrieveSnapshot` above only serves the
// sequential single-tenant tests.
const retrieveSnapshotsById = new Map<string, ProviderSubscriptionSnapshot>();
const retrieveCalls: string[] = [];

const PRICE_TO_TIER: Readonly<Record<string, string>> = { price_sync_pro: "pro" };

const mockSyncProviderFeature = defineFeature("test-mock-sync-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: PRICE_TO_TIER,
    retrieveSubscription: async (_ctx, providerSubscriptionId) => {
      retrieveCalls.push(providerSubscriptionId);
      return retrieveSnapshotsById.get(providerSubscriptionId) ?? retrieveSnapshot;
    },
  };
  r.applyExtension({ name: "subscriptionProvider", entity: "mock-sync-provider", ...plugin });
});

// No `retrieveSubscription` — exercises the "provider_cannot_retrieve" branch.
const mockNoRetrieveProviderFeature = defineFeature("test-mock-no-retrieve-provider", (r) => {
  r.requires({ features: ["billing-foundation"] });
  const plugin: SubscriptionProviderPlugin = {
    verifyAndParseWebhook: async () => null,
    priceToTier: PRICE_TO_TIER,
  };
  r.applyExtension({
    name: "subscriptionProvider",
    entity: "mock-no-retrieve-provider",
    ...plugin,
  });
});

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      ...tenantLifecycleFeatures(),
      createBillingFoundationFeature({ baseUrl: "https://example.com" }),
      mockSyncProviderFeature,
      mockNoRetrieveProviderFeature,
    ],
    // Only the job-path describe-block below needs a real worker — every
    // other test dispatches syncSubscription directly. `getActiveTenantIds`
    // is omitted: the tenant feature is mounted, so the framework resolves
    // active tenants via tenant:query:active-tenant-ids itself, same as prod.
    jobs: { consumerLane: "worker" },
  });
  db = stack.db;
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  retrieveSnapshot = null;
  retrieveSnapshotsById.clear();
  retrieveCalls.length = 0;
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

type Admin = ReturnType<typeof adminFor>;

/** Creates a subscription `sub_<key>` of customer `cus_<key>` for the tenant. */
async function createSubscription(
  tenantId: string,
  key: number,
  overrides: Partial<{ providerName: string; status: string }> = {},
) {
  const admin = createTestUser({ id: 0, tenantId, roles: ["TenantAdmin", "SystemAdmin"] });
  const providerName = overrides.providerName ?? "mock-sync-provider";
  const providerSubscriptionId = `sub_${key}`;
  const providerCheckoutId = await openSubscriptionCheckout(
    (handler, payload) => stack.http.writeOk(handler, payload, admin),
    { providerName, providerSubscriptionId, priceId: priceIdForTier(PRICE_TO_TIER, "pro") },
  );
  return stack.http.writeOk(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerEventId: `evt_${tenantId}_create`,
      providerName,
      type: "subscription.created",
      providerCheckoutId,
      providerCustomerId: `cus_${key}`,
      providerSubscriptionId,
      status: overrides.status ?? SubscriptionStatuses.active,
      tier: "pro",
      currentPeriodEndIso: "2026-06-01T00:00:00Z",
    },
    admin,
  );
}

function snapshot(
  key: number,
  overrides: Partial<ProviderSubscriptionSnapshot> = {},
): ProviderSubscriptionSnapshot {
  return {
    providerCustomerId: `cus_${key}`,
    providerSubscriptionId: `sub_${key}`,
    status: SubscriptionStatuses.active,
    tier: "pro",
    currentPeriodEnd: "2026-06-01T00:00:00Z",
    cancelAt: null,
    ...overrides,
  };
}

function sync(admin: Admin) {
  return stack.http.writeOk<{ synced: boolean; reason?: string }>(
    SubscriptionFoundationHandlers.syncSubscription,
    {},
    admin,
  );
}

function sendUpdatedWebhook(
  admin: Admin,
  key: number,
  event: { providerEventId: string; tier: string; providerEventAtIso: string },
) {
  return stack.http.writeOk<{ stale?: boolean; duplicate: boolean }>(
    SubscriptionFoundationHandlers.processEvent,
    {
      providerName: "mock-sync-provider",
      type: "subscription.updated",
      providerCustomerId: `cus_${key}`,
      providerSubscriptionId: `sub_${key}`,
      status: SubscriptionStatuses.active,
      currentPeriodEndIso: "2026-06-01T00:00:00Z",
      ...event,
    },
    admin,
  );
}

async function firstRow(admin: Admin): Promise<Record<string, unknown> | undefined> {
  const subs = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
    SubscriptionFoundationQueries.listSubscriptions,
    {},
    admin,
  );
  return subs.rows[0];
}

async function stateEvents(tenantId: string) {
  const events = await loadAggregate(db, subscriptionAggregateId(tenantId), tenantId);
  return events.filter((event) => event.type !== CHECKOUT_OPENED_EVENT_QN);
}

describe("sync-subscription", () => {
  test("no subscription for the tenant → no_live_subscription, provider never called", async () => {
    expect(await sync(adminFor(6001))).toEqual({ synced: false, reason: "no_live_subscription" });
    expect(retrieveCalls).toHaveLength(0);
  });

  test("provider drift (cancel_at) → synced with a sync: event, then unchanged", async () => {
    const admin = adminFor(6002);
    await createSubscription(admin.tenantId, 6002);
    retrieveSnapshot = snapshot(6002, { cancelAt: "2026-05-01T00:00:00Z" });

    expect(await sync(admin)).toEqual({ synced: true });
    expect(retrieveCalls).toEqual(["sub_6002"]);
    expect(String((await firstRow(admin))?.["cancelAt"])).toBe(
      Temporal.Instant.from("2026-05-01T00:00:00Z").toString(),
    );
    const esEvents = await stateEvents(admin.tenantId);
    expect(esEvents).toHaveLength(2); // create + sync-update
    expect(esEvents[1]?.type).toBe("billing-foundation:event:subscription-updated");
    expect(esEvents[1]?.metadata.headers?.["providerEventId"]).toMatch(/^sync:/);

    // Against the same provider state, now read back from the DB, the instants must compare equal.
    expect(await sync(admin)).toEqual({ synced: false, reason: "unchanged" });
    expect(await stateEvents(admin.tenantId)).toHaveLength(2);
  });

  test("a webhook emitted before a synced cancellation does not reactivate it", async () => {
    const admin = adminFor(6030);
    await createSubscription(admin.tenantId, 6030);
    retrieveSnapshot = snapshot(6030, { status: SubscriptionStatuses.canceled });
    expect(await sync(admin)).toEqual({ synced: true });

    // The provider emitted this update before the dashboard cancellation the sync picked up.
    await sendUpdatedWebhook(admin, 6030, {
      providerEventId: "evt_6030_late_updated",
      tier: "pro",
      providerEventAtIso: "2026-01-01T00:00:00Z",
    });

    expect((await firstRow(admin))?.["status"]).toBe(SubscriptionStatuses.canceled);
  });

  test("a webhook emitted right after a sync (same whole second) is not stale", async () => {
    const admin = adminFor(6031);
    await createSubscription(admin.tenantId, 6031);
    retrieveSnapshot = snapshot(6031, { cancelAt: "2026-05-01T00:00:00Z" });
    const syncStartedAt = Temporal.Now.instant();
    expect(await sync(admin)).toEqual({ synced: true });

    const webhook = await sendUpdatedWebhook(admin, 6031, {
      providerEventId: "evt_6031_after_sync",
      tier: "team",
      providerEventAtIso: syncStartedAt
        .round({ smallestUnit: "second", roundingMode: "floor" })
        .toString(),
    });

    expect(webhook.stale).toBeFalsy();
    expect((await firstRow(admin))?.["tier"]).toBe("team");
  });

  test("cancel, reactivate, cancel again: each sync appends, no duplicate-hash skip", async () => {
    const admin = adminFor(6007);
    await createSubscription(admin.tenantId, 6007);
    const cancelSnapshot = snapshot(6007, { cancelAt: "2026-05-01T00:00:00Z" });

    retrieveSnapshot = cancelSnapshot;
    expect(await sync(admin)).toEqual({ synced: true });
    retrieveSnapshot = snapshot(6007);
    expect(await sync(admin)).toEqual({ synced: true });
    retrieveSnapshot = cancelSnapshot; // same content as the FIRST sync's snapshot
    expect(await sync(admin)).toEqual({ synced: true });

    // create + 3 syncs
    expect(await stateEvents(admin.tenantId)).toHaveLength(4);
  });

  test("the job's SYSTEM_ROLE-only actor (no SystemAdmin) can dispatch the sync", async () => {
    const tenantId = testTenantId(6008);
    await createSubscription(tenantId, 6008);
    retrieveSnapshot = snapshot(6008, { cancelAt: "2026-05-01T00:00:00Z" });

    // createSystemUser without extraRoles is what the job's JobContext.write dispatches as.
    const result = await stack.dispatcher.write(
      SubscriptionFoundationHandlers.syncSubscription,
      {},
      createSystemUser(tenantId),
    );
    expectSuccess(result);
    expect(result.data).toEqual({ synced: true });
  });

  test("a provider plugin without retrieveSubscription → provider_cannot_retrieve", async () => {
    const admin = adminFor(6004);
    await createSubscription(admin.tenantId, 6004, { providerName: "mock-no-retrieve-provider" });
    expect(await sync(admin)).toEqual({ synced: false, reason: "provider_cannot_retrieve" });
  });

  test("the provider no longer knows the subscription → not_found", async () => {
    const admin = adminFor(6005);
    await createSubscription(admin.tenantId, 6005);
    retrieveSnapshot = null;
    expect(await sync(admin)).toEqual({ synced: false, reason: "not_found" });
  });

  test("a snapshot gone terminal (canceled) appends a canceled event, not updated", async () => {
    const admin = adminFor(6009);
    await createSubscription(admin.tenantId, 6009);
    retrieveSnapshot = snapshot(6009, {
      status: SubscriptionStatuses.canceled,
      cancelAt: "2026-05-01T00:00:00Z",
    });

    expect(await sync(admin)).toEqual({ synced: true });
    const esEvents = await stateEvents(admin.tenantId);
    expect(esEvents).toHaveLength(2); // create + sync-cancel
    expect(esEvents[1]?.type).toBe("billing-foundation:event:subscription-canceled");
    expect((await firstRow(admin))?.["status"]).toBe(SubscriptionStatuses.canceled);
  });

  test("a canceled subscription → no_live_subscription, provider never called", async () => {
    const admin = adminFor(6006);
    await createSubscription(admin.tenantId, 6006, { status: SubscriptionStatuses.canceled });
    expect(await sync(admin)).toEqual({ synced: false, reason: "no_live_subscription" });
    expect(retrieveCalls).toHaveLength(0);
  });
});

// The handler tests above never go through the job; this covers its perTenant fan-out on a real
// BullMQ worker.
describe("sync-subscriptions job (perTenant fan-out)", () => {
  async function createTenant(admin: Admin, name: string): Promise<void> {
    await stack.http.writeOk(
      TenantHandlers.create,
      { id: admin.tenantId, key: `t-${admin.tenantId}`, name },
      admin,
    );
  }

  test("the job syncs every active tenant's own live subscription independently", async () => {
    if (!stack.jobRunner) {
      throw new Error("stack.jobRunner not wired — setupTestStack's `jobs` option is required");
    }
    const admin1 = adminFor(6020);
    const admin2 = adminFor(6021);
    // The fan-out source (active-tenant-ids) only returns rows that exist in tenantTable.
    await createTenant(admin1, "Job-Fanout Tenant A");
    await createTenant(admin2, "Job-Fanout Tenant B");
    await createSubscription(admin1.tenantId, 6020);
    await createSubscription(admin2.tenantId, 6021);
    retrieveSnapshotsById.set("sub_6020", snapshot(6020, { cancelAt: "2026-05-01T00:00:00Z" }));
    retrieveSnapshotsById.set("sub_6021", snapshot(6021, { cancelAt: "2026-04-15T00:00:00Z" }));

    await stack.jobRunner.dispatch("billing-foundation:job:sync-subscriptions", {});

    const cancelAtFor = async (admin: Admin) => (await firstRow(admin))?.["cancelAt"];
    await waitFor(async () => {
      expect(await cancelAtFor(admin1)).not.toBeNull();
      expect(await cancelAtFor(admin2)).not.toBeNull();
    });
    expect(await cancelAtFor(admin1)).toBe(
      Temporal.Instant.from("2026-05-01T00:00:00Z").toString(),
    );
    expect(await cancelAtFor(admin2)).toBe(
      Temporal.Instant.from("2026-04-15T00:00:00Z").toString(),
    );
  });
});
