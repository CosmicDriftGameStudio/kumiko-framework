// Asking the provider for its state instead of waiting for a webhook: sync-subscription, the daily
// jobs around it and the clean-up of provider payloads. How Stripe maps a subscription to a
// snapshot is covered in subscription-stripe's plugin-methods.test.ts.

import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { runJob, userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { storedTenant } from "../../__tests__/account-stage.ts";
import {
  INVOICE_PAID_EVENT_QN,
  INVOICE_PAYMENT_FAILED_EVENT_QN,
  SUBSCRIPTION_CANCELED_EVENT_QN,
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
} from "../events.ts";
import type { ProviderSubscriptionSnapshot, SubscriptionEvent } from "../types.ts";
import {
  SubscriptionEventTypes,
  SubscriptionFoundationHandlers,
  SubscriptionStatuses,
} from "../web/constants.ts";
import { billingSuite, stageProvider } from "./billing-stage.ts";

const { syncSubscription, reconcileQuantities } = SubscriptionFoundationHandlers;
const SYNC_JOB = "billing-foundation:job:sync-subscriptions";
const RECONCILE_JOB = "billing-foundation:job:reconcile-subscription-quantities";
const SCRUB_JOB = "billing-foundation:job:scrub-raw-payload-headers";
const MAY_1 = "2026-05-01T00:00:00Z";
const updated = SubscriptionEventTypes.updated;
const canceled = SubscriptionStatuses.canceled;

describe("sync with the provider's state", () => {
  const snapshots = new Map<string, ProviderSubscriptionSnapshot>();
  const retrieved: string[] = [];
  const quantityCalls: string[] = [];
  const stripe = stageProvider("stripe", {
    quantityPriceIds: ["price_seat"],
    setQuantities: async (_ctx, { providerSubscriptionId }) => {
      quantityCalls.push(providerSubscriptionId);
    },
    retrieveSubscription: async (_ctx, providerSubscriptionId) => {
      retrieved.push(providerSubscriptionId);
      return snapshots.get(providerSubscriptionId) ?? null;
    },
  });
  // The second provider has no retrieveSubscription.
  const suite = billingSuite({
    providers: [stripe, stageProvider("paypal")],
    jobs: { consumerLane: "worker" },
  });
  const { stack } = suite;
  beforeEach(() => {
    retrieved.length = 0;
  });

  function customer(user = userOfNewTenant()) {
    const actor = suite.as(user);
    return {
      ...actor,
      providerNowHas(change: Partial<ProviderSubscriptionSnapshot>) {
        const { providerCustomerId, providerSubscriptionId, status, tier, currentPeriodEnd } =
          actor.event();
        const state = { providerCustomerId, providerSubscriptionId, status, tier };
        const snapshot = { ...state, currentPeriodEnd, cancelAt: null, ...change };
        snapshots.set(providerSubscriptionId, snapshot);
      },
    };
  }

  test.each<[string, Partial<SubscriptionEvent> | undefined, string, number]>([
    ["no subscription", undefined, "no_live_subscription", 0],
    ["a canceled subscription", { status: canceled }, "no_live_subscription", 0],
    ["no way to ask", { providerName: "paypal" }, "provider_cannot_retrieve", 0],
    ["a subscription the provider lost", {}, "not_found", 1],
  ])("%s syncs nothing and says why", async (_name, created, reason, asked) => {
    const buyer = customer();
    if (created) await buyer.send(created);
    expect(await buyer.sync()).toEqual({ synced: false, reason });
    expect(retrieved).toHaveLength(asked);
  });

  test("a planned cancellation is stored once; the same state again is unchanged", async () => {
    const buyer = customer();
    await buyer.send();
    buyer.providerNowHas({ cancelAt: MAY_1 });

    expect(await buyer.sync()).toEqual({ synced: true });
    expect(retrieved).toEqual([`sub_${buyer.tenantId}`]);
    expect(await buyer.subscriptions()).toMatchObject([{ cancelAt: MAY_1 }]);
    const expected = [
      expect.objectContaining({ type: SUBSCRIPTION_CREATED_EVENT_QN }),
      expect.objectContaining({
        type: "billing-foundation:event:subscription-updated",
        headers: expect.objectContaining({ providerEventId: expect.stringMatching(/^sync:/) }),
      }),
    ];
    expect(await buyer.subscriptionEvents()).toEqual(expected);

    // The stored instants now come from the database and must compare equal to the provider's.
    expect(await buyer.sync()).toEqual({ synced: false, reason: "unchanged" });
    expect(await buyer.subscriptionEvents()).toEqual(expected);
  });

  test("a synced cancellation is a canceled event that an older webhook cannot undo", async () => {
    const buyer = customer();
    await buyer.send();
    buyer.providerNowHas({ status: canceled, cancelAt: MAY_1 });

    expect(await buyer.sync()).toEqual({ synced: true });
    const types = (await buyer.subscriptionEvents()).map(({ type }) => type);
    expect(types).toEqual([
      SUBSCRIPTION_CREATED_EVENT_QN,
      "billing-foundation:event:subscription-canceled",
    ]);
    expect(await buyer.subscriptions()).toMatchObject([{ status: canceled }]);

    await buyer.send({ type: updated, providerEventAt: "2026-01-01T00:00:00Z" });
    expect(await buyer.subscriptions()).toMatchObject([{ status: canceled }]);
  });

  test("a webhook of the same whole second as the sync is not stale", async () => {
    const buyer = customer();
    await buyer.send();
    buyer.providerNowHas({ cancelAt: MAY_1 });
    const syncStartedAt = Temporal.Now.instant();
    expect(await buyer.sync()).toEqual({ synced: true });

    const wholeSecond = syncStartedAt.round({ smallestUnit: "second", roundingMode: "floor" });
    const providerEventAt = wholeSecond.toString();
    const result = await buyer.send({ type: updated, tier: "team", providerEventAt });
    expect(result["stale"]).toBeFalsy();
    expect(await buyer.subscriptions()).toMatchObject([{ tier: "team" }]);
  });

  test("cancel, reactivate, cancel: the repeated state is not taken for a duplicate", async () => {
    const buyer = customer();
    await buyer.send();
    for (const cancelAt of [MAY_1, null, MAY_1]) {
      buyer.providerNowHas({ cancelAt });
      expect(await buyer.sync()).toEqual({ synced: true });
    }
    expect(await buyer.subscriptionEvents()).toHaveLength(4);
  });

  test("the job's actor, a system user without SystemAdmin, may sync", async () => {
    const buyer = customer();
    await buyer.send();
    buyer.providerNowHas({ cancelAt: MAY_1 });
    const actor = createSystemUser(buyer.tenantId);
    const result = await stack.dispatcher.write(syncSubscription, {}, actor);
    expect(result).toMatchObject({ isSuccess: true, data: { synced: true } });
  });

  test("the daily job gives each tenant its own state and sets no quantities unasked", async () => {
    // The job runs for the tenants that have a row.
    const newCustomer = async () =>
      customer({ ...userOfNewTenant(), tenantId: await storedTenant(stack) });
    const [first, second] = [await newCustomer(), await newCustomer()];
    const plan = { priceId: "price_pro", quantity: 1 };
    const items = [plan, { priceId: "price_seat", quantity: 7 }];
    const april = "2026-04-15T00:00:00Z";
    await first.send({ items: [plan] });
    await second.send({ items: [plan] });
    first.providerNowHas({ cancelAt: MAY_1, items });
    second.providerNowHas({ cancelAt: april, items });

    await runJob(stack, SYNC_JOB);

    expect(await first.subscriptions()).toMatchObject([{ cancelAt: MAY_1 }]);
    expect(await second.subscriptions()).toMatchObject([{ cancelAt: april }]);
    expect(retrieved.sort()).toEqual([`sub_${first.tenantId}`, `sub_${second.tenantId}`].sort());
    expect(quantityCalls).toEqual([]);
  });

  test("without desiredQuantities nothing that sets quantities is registered", () => {
    const { registry } = stack;
    expect(registry.getJob(SYNC_JOB)).toBeDefined();
    expect(registry.getJob("billing-foundation:job:set-desired-quantities")).toBeUndefined();
    expect(registry.getJob(RECONCILE_JOB)).toBeUndefined();
    expect(registry.getWriteHandler(reconcileQuantities)).toBeUndefined();
  });

  // Events written before the provider payload was dropped carry it as a plaintext header.
  test("the boot job strips rawPayload from billing events only, a rerun nothing", async () => {
    const legacyEvent = async (type: string, headers: Record<string, string>) => {
      const aggregateId = crypto.randomUUID();
      await append(stack.db, {
        aggregateId,
        aggregateType: "subscription",
        tenantId: userOfNewTenant().tenantId,
        expectedVersion: 0,
        type,
        payload: { status: "active" },
        metadata: { userId: "1", headers },
      });
      return { aggregateId, type, headers };
    };
    const rawPayload = '{"data":{"customer":{"email":"ada@example.com"}}}';
    const kept = { providerEventId: "evt_1", providerName: "stripe" };
    const billing = await Promise.all(
      [
        SUBSCRIPTION_CREATED_EVENT_QN,
        SUBSCRIPTION_UPDATED_EVENT_QN,
        SUBSCRIPTION_CANCELED_EVENT_QN,
        INVOICE_PAID_EVENT_QN,
        INVOICE_PAYMENT_FAILED_EVENT_QN,
      ].map((type) => legacyEvent(type, { ...kept, rawPayload })),
    );
    const untouched = [
      await legacyEvent("probe:event:unrelated", { rawPayload: "kept" }),
      await legacyEvent(SUBSCRIPTION_UPDATED_EVENT_QN, { providerEventId: "evt_clean" }),
    ];
    const expected = [...billing.map((event) => ({ ...event, headers: kept })), ...untouched];

    const storedHeaders = (aggregateId: string) =>
      selectMany<{ metadata: { headers: unknown } }>(stack.db, eventsTable, { aggregateId });
    for (const _run of ["first run", "rerun"]) {
      await runJob(stack, SCRUB_JOB);
      for (const { aggregateId, headers } of expected) {
        const stored = await storedHeaders(aggregateId);
        expect(stored.map(({ metadata }) => metadata.headers)).toEqual([headers]);
      }
    }
  });
});

describe("quantities at a provider that cannot set them", () => {
  const hookCalls: string[] = [];
  const { stack, as } = billingSuite({
    billing: {
      desiredQuantities: async ({ user }) => {
        hookCalls.push(user.tenantId);
        return [{ priceId: "price_seat", quantity: 4 }];
      },
    },
    jobs: { consumerLane: "worker" },
  });

  // A permanent condition: the run ends green so the job's retries are not spent on it.
  test("the handler answers applied false and the daily job asks for no quantities", async () => {
    const buyer = as({ ...userOfNewTenant(), tenantId: await storedTenant(stack) });
    await buyer.send();
    const actor = createSystemUser(buyer.tenantId);
    const result = await stack.dispatcher.write(reconcileQuantities, { source: "daily" }, actor);
    expect(result).toMatchObject({
      isSuccess: true,
      data: { applied: false, reason: "provider_unsupported" },
    });

    await runJob(stack, RECONCILE_JOB);
    expect(hookCalls).toEqual([]);
  });
});

describe("a slow provider", () => {
  const POOL_MAX = 2;
  const { promise: gate, resolve: answer } = Promise.withResolvers<void>();
  const waiting: string[] = [];
  const slow = stageProvider("stripe", {
    retrieveSubscription: async (_ctx, providerSubscriptionId) => {
      waiting.push(providerSubscriptionId);
      await gate;
      return {
        providerCustomerId: `cus_${providerSubscriptionId}`,
        providerSubscriptionId,
        status: canceled,
        tier: "pro",
        currentPeriodEnd: "2026-06-01T00:00:00Z",
        cancelAt: null,
      };
    },
  });
  const { as } = billingSuite({ providers: [slow], dbPoolMax: POOL_MAX });

  // If a sync held a connection while waiting, only POOL_MAX of them would reach the provider.
  test("holds no connection: more syncs than the pool reach it, other writes too", async () => {
    const buyers = [as(), as(), as()];
    expect(buyers.length).toBeGreaterThan(POOL_MAX);
    for (const buyer of buyers) await buyer.send();
    const syncs = buyers.map((buyer) => buyer.sync());
    try {
      await waitFor(() => waiting.length === buyers.length);
      await as().send();
    } finally {
      answer();
    }
    expect(await Promise.all(syncs)).toEqual(buyers.map(() => ({ synced: true })));
    for (const buyer of buyers) {
      expect((await buyer.subscriptionEvents()).at(-1)?.type).toBe(SUBSCRIPTION_CANCELED_EVENT_QN);
    }
  });
});
