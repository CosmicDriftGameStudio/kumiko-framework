import { describe, expect, test } from "bun:test";
import { defineProductCatalog } from "../../catalog.ts";
import { createStorePurchases, type PurchaseOutcome } from "../store-purchases.ts";
import { androidPlan, iosPlan, owned, setup } from "./fake-openiap.ts";

describe("createOpenIapStoreDevice", () => {
  test("picks the free offer and buys exactly that one", async () => {
    const { device, connect, requests } = setup([androidPlan]);
    await connect();
    expect(await device.loadProducts(["plan", "unlisted"])).toEqual([
      {
        productId: "plan",
        displayPrice: "5.00",
        offerToken: "trial-token",
        introOffer: { price: "", free: true, unit: "week", count: 1 },
      },
    ]);
    await device.requestPurchase({ productId: "plan", accountId: "player-1" });
    expect(requests).toEqual([
      {
        type: "subs",
        request: {
          apple: { sku: "plan", appAccountToken: "player-1" },
          google: {
            skus: ["plan"],
            obfuscatedAccountId: "player-1",
            subscriptionOffers: [{ sku: "plan", offerToken: "trial-token" }],
          },
        },
      },
    ]);
  });

  test.each([
    [
      "an eligible user",
      async () => true,
      { price: "1.00", free: false, unit: "month" as const, count: 1 },
    ],
    ["an ineligible user", async () => false, null],
    [
      "a failed check",
      async () => {
        throw new Error("offline");
      },
      null,
    ],
  ])("shows the App Store intro offer to %s only when certain", async (_name, check, expected) => {
    const { device, connect } = setup([iosPlan], check);
    await connect();
    const [product] = await device.loadProducts(["plan"]);
    expect(product?.introOffer).toEqual(expected);
    expect(product?.offerToken).toBeNull();
  });

  test("says which catalog products it sells", () => {
    expect(setup([]).device.productType).toBe("subs");
  });

  test("maps purchases, asks for redelivery and stops listening", async () => {
    const { device, connect, listening, dedupe, finished } = setup([]);
    expect(device.errorCodes.cancelled).toEqual([]);
    await connect();
    expect(device.errorCodes.pending).toEqual(["pending", "deferred"]);
    expect(dedupe).toEqual([false]);
    const [purchase] = await device.availablePurchases();
    expect(purchase).toEqual({
      productId: "plan",
      token: "token-1",
      state: "purchased",
      isAcknowledged: true,
      raw: owned,
    });
    if (purchase) await device.finishTransaction(purchase, { isConsumable: false });
    expect(finished).toEqual([owned]);
    await device.disconnect?.();
    expect([...listening]).toEqual([]);
  });

  test.each([
    ["an owned product finished long ago", "durable", false, 0],
    ["a subscription first booked at this start", "subscription", true, 1],
    ["a consumable left over from a closed app", "consumable", true, 1],
  ] as const)("announces %s as often as it was completed", async (_name, kind, isOpen, times) => {
    const shelf = { listed: [owned], unfinished: new Set(isOpen ? [owned.id] : []) };
    const sells = kind === "subscription" ? "subs" : "in-app";
    const { device, finished } = setup([], undefined, undefined, shelf, sells);
    let confirmed = 0;
    const heard: PurchaseOutcome[] = [];
    const store = createStorePurchases({
      device,
      catalog: defineProductCatalog({ plan: { kind } }),
      confirm: async () => {
        confirmed += 1;
        return { status: "credited" };
      },
      onUnattendedPurchase: (outcome) => heard.push(outcome),
    });
    await store.connect("player-1");
    await store.connect("player-1");
    expect(heard).toEqual(Array(times).fill({ status: "credited" }));
    expect(finished).toHaveLength(times);
    // a consumed product leaves the list, an owned one is shown to the server again
    expect(confirmed).toBe(kind === "consumable" ? 1 : 2);
  });

  test("books an open purchase although the unfinished queue cannot be read", async () => {
    const queueError = new Error("no queue");
    const shelf = { listed: [owned], unfinished: new Set([owned.id]), queueError };
    const logged: unknown[] = [];
    const log = (_message: string, error: unknown) => logged.push(error);
    const { device, finished } = setup([], undefined, log, shelf);
    const heard: PurchaseOutcome[] = [];
    const store = createStorePurchases({
      device,
      catalog: defineProductCatalog({ plan: { kind: "subscription" } }),
      confirm: async () => ({ status: "credited" }),
      onUnattendedPurchase: (outcome) => heard.push(outcome),
    });
    await store.connect("player-1");
    expect(heard).toEqual([{ status: "credited" }]);
    expect(finished).toEqual([owned]);
    expect(logged).toEqual([queueError]);
  });

  test("says when the introductory offer cannot be checked", async () => {
    const logged: unknown[] = [];
    const failure = new Error("no store");
    const { device, connect } = setup(
      [iosPlan],
      async () => {
        throw failure;
      },
      (_message, error) => logged.push(error),
    );
    await connect();
    const [product] = await device.loadProducts(["plan"]);
    expect(product?.introOffer).toBeNull();
    expect(logged).toEqual([failure]);
  });
});
