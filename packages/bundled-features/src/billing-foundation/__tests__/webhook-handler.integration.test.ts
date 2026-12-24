// The webhook route over HTTP: what the provider is told, and that late, early or foreign events
// leave the tenant's subscription as it is.

import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { SubscriptionEvent } from "../types.ts";
import { SubscriptionEventTypes, SubscriptionStatuses } from "../web/constants.ts";
import { createSubscriptionWebhookRoute } from "../webhook-handler.ts";
import { billingSuite, stageProvider } from "./billing-stage.ts";

const { created, updated, canceled } = SubscriptionEventTypes;
const { active, incomplete, pastDue } = SubscriptionStatuses;
const AFTER_DISPATCH_PATH = "/api/test/after-dispatch/:providerName";
const followedUp: string[] = [];

const { as, postWebhook } = billingSuite({
  providers: [
    stageProvider(),
    stageProvider("paypal"),
    stageProvider("redelivering", {
      shouldRedeliverIgnoredEvent: async ({ event }) =>
        event.providerEventId.startsWith("redeliver"),
    }),
  ],
  extraRoutes: [
    createSubscriptionWebhookRoute(),
    createSubscriptionWebhookRoute({
      path: AFTER_DISPATCH_PATH,
      afterDispatch: async (dispatched, _tenantId, _deps, event) => {
        followedUp.push(event.providerEventId);
        return dispatched;
      },
    }),
  ],
});

describe("the answer to the provider", () => {
  test.each(["stripe", "paypal"])("a verified %s event is processed", async (providerName) => {
    const buyer = as();
    const response = await buyer.webhook({ providerName });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: true, duplicate: false });
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ providerName })]);
  });

  test("an event the plugin does not know is ignored", async () => {
    const response = await postWebhook("stripe", "null");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ignored: true });
  });

  test("an unknown provider is answered with 404 and its name", async () => {
    const response = await postWebhook("ghost-provider", as().event());
    expect(response.status).toBe(404);
    const code = "subscription_provider_not_registered";
    const message = expect.stringMatching(/ghost-provider/);
    expect((await response.json()).error).toEqual(expect.objectContaining({ code, message }));
  });

  test("a body the plugin cannot verify is answered with 401", async () => {
    const response = await postWebhook("stripe", "no json, so verify() throws");
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "extra_route_signature_invalid" },
    });
  });

  test("a rejected write is a 500 that names no detail", async () => {
    const event = await as().ledgered();
    const response = await postWebhook("stripe", { ...event, status: "not-a-real-status" });
    expect(response.status).toBe(500);
    expect((await response.json()).error).toEqual({
      code: "subscription_webhook_processing_failed",
      message: "Internal error processing subscription event",
    });
  });
});

describe("events of a superseded subscription", () => {
  // Every event names a checkout in the ledger, so nothing is turned away before its age counts.
  async function buyerWithNewSubscription() {
    const buyer = as();
    const deliver = async (change: Partial<SubscriptionEvent>) => {
      const response = await postWebhook("stripe", await buyer.ledgered(change));
      expect(response.status).toBe(200);
      return response.json();
    };
    const old = { providerSubscriptionId: "sub_old" };
    await deliver({ ...old, type: created, status: incomplete });
    await deliver({ ...old, type: canceled, status: SubscriptionStatuses.canceled });
    await deliver({ type: created, providerSubscriptionId: "sub_new" });
    return { ...buyer, deliver };
  }

  test("neither a late cancellation nor a late creation replaces the live one", async () => {
    const { deliver, subscriptions } = await buyerWithNewSubscription();
    const lateCancel = {
      type: updated,
      providerSubscriptionId: "sub_old",
      status: SubscriptionStatuses.canceled,
    };
    expect(await deliver(lateCancel)).toMatchObject({ stale: true });
    const live = { providerSubscriptionId: "sub_new" };
    expect(await subscriptions()).toEqual([expect.objectContaining({ ...live, status: active })]);

    const update = await deliver({ ...live, type: updated, status: pastDue });
    expect(update.stale).toBeUndefined();
    expect(await subscriptions()).toEqual([expect.objectContaining({ ...live, status: pastDue })]);

    const third = { type: created, providerSubscriptionId: "sub_third", status: incomplete };
    expect(await deliver(third)).toMatchObject({ stale: true });
    expect(await subscriptions()).toEqual([expect.objectContaining({ ...live, status: pastDue })]);
  });

  test("once the live one is canceled, an event of another subscription applies", async () => {
    const { deliver, subscriptions } = await buyerWithNewSubscription();
    await deliver({
      type: canceled,
      providerSubscriptionId: "sub_new",
      status: SubscriptionStatuses.canceled,
    });
    const next = await deliver({ type: updated, providerSubscriptionId: "sub_fourth" });
    expect(next.stale).toBeUndefined();
    expect(await subscriptions()).toEqual([
      expect.objectContaining({ providerSubscriptionId: "sub_fourth" }),
    ]);
  });
});

describe("events without a checkout in the ledger", () => {
  test("a forged checkout is ignored, stores nothing and has no follow-up", async () => {
    const buyer = as();
    const forged = { providerEventId: "evt_forged", providerCheckoutId: "cs_forged" };
    for (const path of [undefined, AFTER_DISPATCH_PATH]) {
      const response = await buyer.webhook(forged, path);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ignored: true });
    }
    expect(await buyer.subscriptions()).toEqual([]);

    const processed = await buyer.webhook({ providerEventId: "evt_real" }, AFTER_DISPATCH_PATH);
    expect(processed.status).toBe(200);
    expect(await processed.json()).toMatchObject({ processed: true });
    expect(followedUp).toEqual(["evt_real"]);
  });

  test("the provider plugin decides whether an ignored event is delivered again", async () => {
    const early = { providerName: "redelivering", providerCheckoutId: "cs_not_yet_ledgered" };
    const asked = await as().webhook({ ...early, providerEventId: "redeliver_1" });
    expect(asked.status).toBe(503);
    const declined = await as().webhook({ ...early, providerEventId: "other_1" });
    expect(declined.status).toBe(200);
    expect(await declined.json()).toMatchObject({ ignored: true });
  });
});

describe("an update without its subscription", () => {
  test("before the creation it is asked for again, then applied", async () => {
    const buyer = as();
    const early = buyer.event({ type: updated, status: pastDue });
    const refused = await postWebhook("stripe", early);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).not.toBeNull();
    expect(await refused.json()).toMatchObject({
      error: { code: "subscription_event_redeliver", reason: "subscription_not_yet_created" },
    });

    expect((await buyer.webhook()).status).toBe(200);
    const redelivered = await postWebhook("stripe", early);
    expect(redelivered.status).toBe(200);
    expect(await redelivered.json()).toMatchObject({ processed: true });
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ status: pastDue })]);
  });

  test("it is asked for again only while it is young", async () => {
    const aged = (minutes: number) =>
      as().webhook({
        type: updated,
        providerEventAt: Temporal.Now.instant().subtract({ minutes }).toString(),
      });
    const old = await aged(120);
    expect(old.status).toBe(200);
    expect(await old.json()).toMatchObject({ ignored: true });
    expect((await aged(5)).status).toBe(503);
  });

  test("next to another held subscription it is ignored for good", async () => {
    const buyer = as();
    await buyer.send();
    const response = await buyer.webhook({ type: updated, providerSubscriptionId: "sub_other" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ignored: true });
  });
});
