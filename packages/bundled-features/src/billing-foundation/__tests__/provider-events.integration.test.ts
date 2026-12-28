// What a verified provider event does to the tenant's subscription and payments: booked exactly
// once, only for a checkout the server opened itself, provider ids encrypted at rest.

import { describe, expect, test } from "bun:test";
import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { SUBSCRIPTION_CREATED_EVENT_QN, SUBSCRIPTION_UPDATED_EVENT_QN } from "../events.ts";
import { SubscriptionEventTypes, SubscriptionStatuses } from "../web/constants.ts";
import { billingSuite, TOPUP_PRICE } from "./billing-stage.ts";

const { updated, canceled } = SubscriptionEventTypes;
const NOT_IN_LEDGER = { ignored: true, reason: "checkout_not_in_ledger" };

const { stack, as, postWebhook } = billingSuite();

describe("subscription events", () => {
  test("the first one creates the tenant's subscription and is kept as an event", async () => {
    const buyer = as();
    expect(await buyer.send({ providerEventId: "evt_first" })).toMatchObject({
      duplicate: false,
      subscriptionAggregateId: subscriptionAggregateId(buyer.tenantId),
    });

    const providerCustomerId = `cus_${buyer.tenantId}`;
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ tier: "pro", providerCustomerId }),
    ]);
    expect(await buyer.subscriptionEvents()).toEqual([
      expect.objectContaining({
        type: SUBSCRIPTION_CREATED_EVENT_QN,
        headers: expect.objectContaining({ providerEventId: "evt_first" }),
      }),
    ]);
  });

  test("an update of the held subscription changes its row, both events stay", async () => {
    const buyer = as();
    await buyer.send();
    await buyer.send({ type: updated, tier: "team" });
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ tier: "team" })]);
    expect((await buyer.subscriptionEvents()).map(({ type }) => type)).toEqual([
      SUBSCRIPTION_CREATED_EVENT_QN,
      SUBSCRIPTION_UPDATED_EVENT_QN,
    ]);
  });

  test("a repeated event id is a duplicate and overwrites nothing", async () => {
    const buyer = as();
    const providerEventId = "evt_retry";
    expect((await buyer.send({ providerEventId }))["duplicate"]).toBe(false);
    // With a checkout of its own, so only the event id can make it a duplicate.
    expect((await buyer.send({ providerEventId, tier: "team" }))["duplicate"]).toBe(true);
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ tier: "pro" })]);
    expect(await buyer.subscriptionEvents()).toHaveLength(1);
  });

  // Provider event ids are unique per account, and an app may run several accounts.
  test("the same event id at two tenants is no duplicate, each sees only its own row", async () => {
    const [buyer, other] = [as(), as()];
    const providerEventId = "evt_shared";
    expect((await buyer.send({ providerEventId }))["duplicate"]).toBe(false);
    expect((await other.send({ providerEventId, tier: "team" }))["duplicate"]).toBe(false);
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ tier: "pro" })]);
    expect(await other.subscriptions()).toEqual([expect.objectContaining({ tier: "team" })]);
  });

  test("the same event id of another provider is no duplicate", async () => {
    const buyer = as();
    const providerEventId = "evt_both_providers";
    await buyer.send({ providerEventId });
    const switched = await buyer.send({ providerEventId, providerName: "paypal", tier: "team" });
    expect(switched["duplicate"]).toBe(false);
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ providerName: "paypal", tier: "team" }),
    ]);
  });

  test("a new provider replaces the row's provider data, the history keeps both", async () => {
    const buyer = as();
    await buyer.send();
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ providerName: "stripe" }),
    ]);

    const paypal = {
      providerName: "paypal",
      providerCustomerId: "PP-CUST-001",
      providerSubscriptionId: "I-PAYPAL-NEW",
    };
    await buyer.send(paypal);
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining(paypal)]);
    const events = await buyer.subscriptionEvents();
    expect(events.map(({ headers }) => headers?.["providerName"])).toStrictEqual([
      "stripe",
      "paypal",
    ]);
  });

  test("a cancellation keeps the row as canceled", async () => {
    const buyer = as();
    await buyer.send();
    await buyer.send({ type: canceled, status: SubscriptionStatuses.canceled, tier: "free" });
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ status: SubscriptionStatuses.canceled, tier: "free" }),
    ]);
  });

  test("an event without cancelAt keeps the stored date, an explicit null clears it", async () => {
    const buyer = as();
    const cancelAt = "2026-07-01T00:00:00Z";
    await buyer.send({ cancelAt });
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ cancelAt })]);
    await buyer.send({ type: updated, tier: "team" });
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ tier: "team", cancelAt }),
    ]);
    await buyer.send({ type: updated, tier: "team", cancelAt: null });
    expect(await buyer.subscriptions()).toEqual([expect.objectContaining({ cancelAt: null })]);
  });
});

// No backfill on purpose: rows were never written without a key store. Whoever needs one has to
// widen backfillEventPiiEncryption first, it does not match billing's event names.
describe("provider ids at rest", () => {
  test("event and row hold ciphertext, only the query answers plaintext", async () => {
    const buyer = as();
    await buyer.send();
    const [event] = await buyer.subscriptionEvents();
    const [row] = await buyer.storedSubscriptions();
    const plain = [`cus_${buyer.tenantId}`, `sub_${buyer.tenantId}`];
    for (const stored of [event?.payload, row]) {
      const ids = [stored?.["providerCustomerId"], stored?.["providerSubscriptionId"]];
      expect(ids.map(isPiiCiphertext)).toEqual([true, true]);
      expect(ids).not.toContain(plain[0]);
      expect(ids).not.toContain(plain[1]);
    }
    const [providerCustomerId, providerSubscriptionId] = plain;
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ providerCustomerId, providerSubscriptionId }),
    ]);
  });

  // The key is erased as tenant-lifecycle does it; the event itself is never deleted, so this is
  // what makes it unreadable for good.
  test("without the tenant's key the stored event can no longer be read", async () => {
    const buyer = as();
    await buyer.send();
    const [event] = await buyer.subscriptionEvents();
    const kms = configuredPiiSubjectKms();
    if (!kms) throw new Error("expected a configured subject key store");
    const read = () =>
      decryptPiiFieldValues({ ...event?.payload }, ["providerCustomerId"], kms, {
        requestId: "test:crypto-shred",
      });
    expect(await read()).toMatchObject({ providerCustomerId: `cus_${buyer.tenantId}` });

    await kms.eraseKey(
      { kind: "tenant", tenantId: buyer.tenantId },
      { requestId: "test:crypto-shred", eraseReason: "test" },
    );
    expect(await read()).toMatchObject({ providerCustomerId: PII_ERASED_SENTINEL });
  });
});

describe("one-off payments", () => {
  test("a payment is booked on the tenant's own payment stream", async () => {
    const buyer = as();
    const payment = await buyer.ledgeredPayment();
    expect(await buyer.sendPayment(payment)).toMatchObject({
      duplicate: false,
      paymentAggregateId: paymentAggregateId(buyer.tenantId),
    });
    expect(await buyer.payments()).toEqual([
      expect.objectContaining({ priceId: TOPUP_PRICE, providerName: "stripe" }),
    ]);
    const { providerCheckoutId } = payment;
    expect(await buyer.paymentEvents()).toEqual([
      expect.objectContaining({ headers: expect.objectContaining({ providerCheckoutId }) }),
    ]);
  });

  test("a repeated event id books nothing, even with another price", async () => {
    const buyer = as();
    const providerEventId = "evt_paid_retry";
    const first = await buyer.ledgeredPayment({ providerEventId });
    const retry = await buyer.ledgeredPayment({ providerEventId, priceId: "price_other" });
    expect((await buyer.sendPayment(first))["duplicate"]).toBe(false);
    expect((await buyer.sendPayment(retry))["duplicate"]).toBe(true);
    expect(await buyer.payments()).toEqual([expect.objectContaining({ priceId: TOPUP_PRICE })]);
    expect(await buyer.paymentEvents()).toHaveLength(1);
  });

  test("a second payment is a second row", async () => {
    const buyer = as();
    await buyer.sendPayment(await buyer.ledgeredPayment());
    await buyer.sendPayment(await buyer.ledgeredPayment());
    expect(await buyer.payments()).toHaveLength(2);
  });

  // Without the tenant in the row id the second insert would silently do nothing.
  test("the same event id at two tenants books one payment each", async () => {
    for (const buyer of [as(), as()]) {
      const payment = await buyer.ledgeredPayment({ providerEventId: "evt_paid_shared" });
      expect((await buyer.sendPayment(payment))["duplicate"]).toBe(false);
      expect(await buyer.payments()).toHaveLength(1);
    }
  });

  test("a webhook delivered twice books once", async () => {
    const buyer = as();
    const payment = await buyer.ledgeredPayment();
    for (const duplicate of [false, true]) {
      const response = await postWebhook("stripe", payment);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ processed: true, duplicate });
    }
    expect(await buyer.payments()).toHaveLength(1);
  });
});

describe("an event counts only for a checkout the server opened", () => {
  test("a created event of an unknown checkout writes nothing", async () => {
    const buyer = as();
    const answer = await buyer.send({ providerCheckoutId: "cs_never_opened" });
    expect(answer).toMatchObject(NOT_IN_LEDGER);
    const stream = subscriptionAggregateId(buyer.tenantId);
    expect(await loadAggregate(stack.db, stream, buyer.tenantId)).toEqual([]);
  });

  test("a created event of a checkout for another tier's price is ignored", async () => {
    const buyer = as();
    const { providerCheckoutId } = await buyer.ledgered({ tier: "pro" });
    const answer = await buyer.send({ providerCheckoutId, tier: "team" });
    expect(answer).toMatchObject(NOT_IN_LEDGER);
    expect(await buyer.subscriptionEvents()).toEqual([]);
  });

  test("an update of a subscription the tenant does not hold is ignored", async () => {
    const buyer = as();
    await buyer.send();
    // An id is only unique within its provider.
    for (const foreign of [
      { providerSubscriptionId: "sub_someone_else" },
      { providerName: "paypal" },
    ]) {
      const answer = await buyer.send({ type: updated, tier: "team", ...foreign });
      expect(answer).toMatchObject({ ignored: true, reason: "foreign_subscription" });
    }
    const providerSubscriptionId = `sub_${buyer.tenantId}`;
    expect(await buyer.subscriptions()).toEqual([
      expect.objectContaining({ tier: "pro", providerSubscriptionId }),
    ]);
  });

  test("a payment of an unknown checkout or of another price is not booked", async () => {
    const buyer = as();
    const { providerCheckoutId } = await buyer.ledgeredPayment();
    const dearer = buyer.paymentEvent({ providerCheckoutId, priceId: "price_expensive" });
    for (const payment of [buyer.paymentEvent(), dearer]) {
      expect(await buyer.sendPayment(payment)).toMatchObject({ ignored: true });
    }
    expect(await buyer.payments()).toEqual([]);
    expect(await buyer.paymentEvents()).toEqual([]);
  });

  test("the webhook of an unknown payment is answered as ignored", async () => {
    const buyer = as();
    const response = await postWebhook("stripe", buyer.paymentEvent());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: true });
    expect(await buyer.payments()).toEqual([]);
  });
});
