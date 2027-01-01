import { describe, expect, test } from "bun:test";
import {
  APIError,
  APIException,
  NotificationTypeV2,
  Status,
  VerificationStatus,
} from "@apple/app-store-server-library";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createStoreEngine,
  type RedeemedPurchase,
  type RedeemRequest,
  type SentPurchase,
  type StoreClients,
  type StoreEngine,
} from "../payments.ts";
import type { StoreSettings } from "../settings.ts";
import {
  ACCOUNT_ID,
  appleVerifier,
  CATALOG,
  googleApi,
  NOW_MS,
  rejectingVerifier,
  SETTINGS,
  subscriptionStatusApi,
  TRANSACTION,
} from "./fakes.ts";

const ios = { platform: "ios", token: "signed", productId: "coins_100" } as const;
const android = { platform: "android", token: "token-1", productId: "coins_100" } as const;

type LogLine = { readonly level: "warn" | "error"; readonly data: unknown };

const TENANT_ID = testTenantId(1);

function payments(settings: StoreSettings, clients: StoreClients, lines: LogLine[] = []) {
  return createStoreEngine({
    tenantId: TENANT_ID,
    settings,
    catalog: CATALOG,
    clients,
    log: {
      warn: (_message, data) => void lines.push({ level: "warn", data }),
      error: (_message, data) => void lines.push({ level: "error", data }),
    },
  });
}

function redeem(store: StoreEngine, sent: SentPurchase, overrides: Partial<RedeemRequest> = {}) {
  return store.redeem(sent, {
    user: { id: ACCOUNT_ID, tenantId: TENANT_ID },
    nowMs: NOW_MS,
    credit: { own: async () => "credited", unbound: async () => "credited" },
    ...overrides,
  });
}

/** Records the order in which the game is asked to credit and Google is told. */
function ordered(overrides: Parameters<typeof googleApi>[0] = {}, accountId = ACCOUNT_ID) {
  const calls: string[] = [];
  const credited: RedeemedPurchase[] = [];
  const google = googleApi({
    getProductPurchase: async () => ({
      productLineItem: [
        { productId: "coins_100" },
        { productId: "starter_pack" },
        { productId: "coin_stack", productOfferDetails: { quantity: 3 } },
      ],
      purchaseStateContext: { purchaseState: "PURCHASED" },
      orderId: "order-1",
      purchaseCompletionTime: "2030-01-01T00:00:00Z",
      obfuscatedExternalAccountId: accountId,
      acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
    }),
    consumeProduct: async () => void calls.push("consume"),
    acknowledgeProduct: async () => void calls.push("acknowledge"),
    acknowledgeSubscription: async () => void calls.push("acknowledge-subscription"),
    getSubscription: async () => ({
      subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
      lineItems: [{ productId: "season_pass", expiryTime: "2040-01-01T00:00:00Z" }],
      externalAccountIdentifiers: { obfuscatedExternalAccountId: accountId },
      acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
    }),
    ...overrides,
  });
  const credit = async (purchase: RedeemedPurchase) => {
    calls.push("credit");
    credited.push(purchase);
    return "credited" as const;
  };
  return { calls, credited, google, credit: { own: credit, unbound: credit } };
}

describe("confirming only after the goods are booked", () => {
  test.each([
    ["coins_100", "consume"],
    ["starter_pack", "acknowledge"],
    ["season_pass", "acknowledge-subscription"],
  ])("%s is credited first, then Google hears %s", async (productId, confirmation) => {
    const { calls, google, credit } = ordered();
    const outcome = await redeem(
      payments(SETTINGS, { google }),
      { ...android, productId },
      {
        credit,
      },
    );
    expect(outcome).toMatchObject({ status: "credited", isSettled: true });
    expect(calls).toEqual(["credit", confirmation]);
  });

  test("a failed credit leaves the purchase unconfirmed and comes back as later", async () => {
    const { calls, google } = ordered();
    const fail = async (): Promise<never> => {
      throw new Error("database down");
    };
    const outcome = await redeem(payments(SETTINGS, { google }), android, {
      credit: { own: fail, unbound: fail },
    });
    expect(outcome).toEqual({ status: "later", reason: "credit_failed" });
    expect(calls).toEqual([]);
  });

  test.each([
    ["refused", "credit_refused"],
    ["held-by-other-account", "other_account"],
  ] as const)("a credit answering %s confirms nothing", async (result, reason) => {
    const { calls, google } = ordered();
    const outcome = await redeem(payments(SETTINGS, { google }), android, {
      credit: { own: async () => result, unbound: async () => result },
    });
    expect(outcome).toEqual({ status: "refused", reason });
    expect(calls).toEqual([]);
  });

  test("a confirmation Google does not take is marked, not hidden", async () => {
    const lines: LogLine[] = [];
    const { google, credit } = ordered({
      consumeProduct: async () => {
        throw new Error("down");
      },
    });
    const outcome = await redeem(payments(SETTINGS, { google }, lines), android, { credit });
    expect(outcome).toMatchObject({ status: "credited", isSettled: false });
    expect(lines.map((line) => line.level)).toEqual(["error"]);
  });

  test.each<[string, boolean, LogLine["level"][]]>([
    ["says consumed", true, []],
    ["fails", false, ["error"]],
  ])(
    "a rejected consume, where the second read %s, is settled: %s",
    async (_case, isSettled, levels) => {
      const lines: LogLine[] = [];
      let isRejected = false;
      const { google, credit } = ordered({
        getProductPurchase: async () => {
          if (isRejected && !isSettled) throw new Error("down");
          return {
            productLineItem: [
              {
                productId: "coins_100",
                productOfferDetails: isRejected
                  ? { consumptionState: "CONSUMPTION_STATE_CONSUMED" }
                  : {},
              },
            ],
            purchaseStateContext: { purchaseState: "PURCHASED" },
            purchaseCompletionTime: "2030-01-01T00:00:00Z",
            obfuscatedExternalAccountId: ACCOUNT_ID,
          };
        },
        consumeProduct: async () => {
          isRejected = true;
          throw new Error("already consumed");
        },
      });
      const outcome = await redeem(payments(SETTINGS, { google }, lines), android, { credit });
      expect(outcome).toMatchObject({ status: "credited", isSettled });
      expect(lines.map((line) => line.level)).toEqual(levels);
    },
  );
});

describe("a purchase the store does not confirm", () => {
  const unknownToken = () =>
    googleApi({
      getProductPurchase: async () => {
        throw Object.assign(new Error("gone"), { status: 410 });
      },
    });

  test("is logged as an error with the store's reason, never with the token", async () => {
    const lines: LogLine[] = [];
    const clients = {
      google: unknownToken(),
      appleVerifier: () => appleVerifier({ ...TRANSACTION, bundleId: "other.app" }),
    };
    const store = payments(SETTINGS, clients, lines);
    expect(await redeem(store, android)).toMatchObject({ status: "refused" });
    expect(await redeem(store, ios)).toMatchObject({ status: "refused" });
    expect(lines).toMatchObject([
      {
        level: "error",
        data: { platform: "android", productId: "coins_100", reason: "google_purchase_unknown" },
      },
      {
        level: "error",
        data: { platform: "ios", productId: "coins_100", reason: "apple_bundle_id_mismatch" },
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain(android.token);
  });

  test("names the product of the receipt when the sender named none", async () => {
    const lines: LogLine[] = [];
    const wrongKind = () => appleVerifier({ ...TRANSACTION, productId: "season_pass" });
    const store = payments(SETTINGS, { appleVerifier: wrongKind }, lines);
    await redeem(store, { platform: "ios", token: "signed" });
    expect(lines).toMatchObject([
      { level: "error", data: { productId: "season_pass", reason: "apple_not_a_subscription" } },
    ]);
  });

  test("a refunded, cancelled or foreign one stays quiet", async () => {
    const lines: LogLine[] = [];
    const cancelled = ordered({
      getProductPurchase: async () => ({
        productLineItem: [{ productId: "coins_100" }],
        purchaseStateContext: { purchaseState: "CANCELLED" },
      }),
    });
    const refunded = () => appleVerifier({ ...TRANSACTION, revocationDate: NOW_MS });
    const store = payments(SETTINGS, { google: cancelled.google, appleVerifier: refunded }, lines);
    expect(await redeem(store, android)).toMatchObject({ reason: "google_not_purchased" });
    expect(await redeem(store, ios)).toMatchObject({ reason: "apple_revoked" });

    const foreign = ordered({}, "bbbbbbbb-0000-4000-8000-000000000000");
    const other = payments(SETTINGS, { google: foreign.google }, lines);
    expect(await redeem(other, android)).toMatchObject({ reason: "other_account" });
    expect(lines).toEqual([]);
  });
});

describe("the account", () => {
  test("another account's purchase never reaches the credit and never succeeds", async () => {
    const { calls, google, credit } = ordered({}, "bbbbbbbb-0000-4000-8000-000000000000");
    const outcome = await redeem(payments(SETTINGS, { google }), android, { credit });
    expect(outcome).toEqual({ status: "refused", reason: "other_account" });
    expect(calls).toEqual([]);
  });

  test("tells an own purchase from one without any binding", async () => {
    const booked: string[] = [];
    const credit = {
      own: async () => {
        booked.push("own");
        return "credited" as const;
      },
      unbound: async () => {
        booked.push("unbound");
        return "credited" as const;
      },
    };
    const bound = payments(SETTINGS, { appleVerifier: () => appleVerifier() });
    const loose = payments(SETTINGS, {
      appleVerifier: () => appleVerifier({ ...TRANSACTION, appAccountToken: undefined }),
    });
    expect(
      await redeem(bound, ios, {
        credit,
        user: { id: ACCOUNT_ID.toUpperCase(), tenantId: TENANT_ID },
      }),
    ).toMatchObject({ binding: "own" });
    expect(await redeem(loose, ios, { credit })).toMatchObject({ binding: "unbound" });
    expect(booked).toEqual(["own", "unbound"]);
  });

  test("an empty account id is a programming error", async () => {
    const store = payments(SETTINGS, { google: googleApi() });
    await expect(redeem(store, android, { user: { id: "", tenantId: TENANT_ID } })).rejects.toThrow(
      "account id",
    );
  });
});

describe("the product comes from the receipt", () => {
  const sent = [
    ["without a product id", undefined],
    ["with the matching one", "coins_100"],
  ] as const;

  test.each(sent)("Apple, %s", async (_name, productId) => {
    const store = payments(SETTINGS, { appleVerifier: () => appleVerifier() });
    expect(await redeem(store, { ...ios, productId })).toMatchObject({
      status: "credited",
      purchase: { productId: "coins_100" },
    });
  });

  test.each(sent)("Google, %s", async (_name, productId) => {
    const google = googleApi({
      getProductPurchase: async () => ({
        productLineItem: [{ productId: "coins_100" }],
        purchaseStateContext: { purchaseState: "PURCHASED" },
        purchaseCompletionTime: "2030-01-01T00:00:00Z",
        obfuscatedExternalAccountId: ACCOUNT_ID,
      }),
    });
    const store = payments(SETTINGS, { google });
    expect(await redeem(store, { ...android, productId })).toMatchObject({
      status: "credited",
      purchase: { productId: "coins_100" },
    });
  });

  test.each([
    ["ios", "apple_product_id_mismatch"],
    ["android", "google_product_id_mismatch"],
  ] as const)(
    "a claimed product the %s receipt does not name is refused",
    async (platform, reason) => {
      const store = payments(SETTINGS, {
        appleVerifier: () => appleVerifier(),
        google: googleApi(),
      });
      const claimed = { ...(platform === "ios" ? ios : android), productId: "starter_pack" };
      expect(await redeem(store, claimed)).toEqual({ status: "refused", reason });
    },
  );

  test("a subscription token is named by the subscription answer", async () => {
    const { google, credit } = ordered({
      getProductPurchase: async () => {
        throw Object.assign(new Error("unknown token"), { status: 404 });
      },
    });
    const store = payments(SETTINGS, { google });
    expect(await redeem(store, { ...android, productId: undefined }, { credit })).toMatchObject({
      status: "credited",
      purchase: { productId: "season_pass" },
    });
  });
});

describe("a purchase of another account", () => {
  const foreign = "bbbbbbbb-0000-4000-8000-000000000000";
  const other = async () => "credited" as const;

  test.each([
    ["starter_pack", "credited"],
    ["season_pass", "credited"],
    ["coins_100", "refused"],
  ] as const)("%s with a choice for it is %s", async (productId, status) => {
    const { calls, google, credit } = ordered({}, foreign);
    const outcome = await redeem(
      payments(SETTINGS, { google }),
      { ...android, productId },
      { credit: { ...credit, other } },
    );
    expect(outcome.status).toBe(status);
    expect(calls).not.toContain("credit");
  });

  test("a consumable of another account is booked once, through its own choice", async () => {
    const booked: string[] = [];
    const once = async ({ storeKey }: { readonly storeKey: string }) => {
      if (booked.includes(storeKey)) return "held-by-other-account" as const;
      booked.push(storeKey);
      return "credited" as const;
    };
    const { calls, google, credit } = ordered({}, foreign);
    const store = payments(SETTINGS, { google });
    const sentPack = { ...android, productId: "coins_100" };
    const request = { credit: { ...credit, other, otherConsumable: once } };

    expect(await redeem(store, sentPack, request)).toMatchObject({
      status: "credited",
      binding: "other",
    });
    expect(await redeem(store, sentPack, request)).toEqual({
      status: "refused",
      reason: "other_account",
    });
    expect(booked).toHaveLength(1);
    expect(calls).not.toContain("credit");
  });

  test("a receipt the game holds for another account asks the same choice", async () => {
    const store = payments(SETTINGS, { google: ordered().google });
    const held = async () => "held-by-other-account" as const;
    const sentPack = { ...android, productId: "starter_pack" };

    expect(await redeem(store, sentPack, { credit: { own: held, unbound: held } })).toEqual({
      status: "refused",
      reason: "other_account",
    });
    expect(
      await redeem(store, sentPack, { credit: { own: held, unbound: held, other } }),
    ).toMatchObject({ status: "credited", binding: "other" });
  });

  test("a consumed purchase is not consumed a second time", async () => {
    const { calls, google, credit } = ordered({
      getProductPurchase: async () => ({
        productLineItem: [
          {
            productId: "coins_100",
            productOfferDetails: { consumptionState: "CONSUMPTION_STATE_CONSUMED" },
          },
        ],
        purchaseStateContext: { purchaseState: "PURCHASED" },
        purchaseCompletionTime: "2030-01-01T00:00:00Z",
      }),
    });
    const outcome = await redeem(payments(SETTINGS, { google }), android, { credit });
    expect(outcome).toMatchObject({ status: "credited", isSettled: true });
    expect(calls).toEqual(["credit"]);
  });
});

describe("the catalog", () => {
  test.each([
    ["android", "unlisted"],
    ["ios", "unlisted"],
  ] as const)("a genuine %s purchase of an unlisted product is logged", async (platform, id) => {
    const lines: LogLine[] = [];
    const { google, credit, calls } = ordered({
      getProductPurchase: async () => ({
        productLineItem: [{ productId: id }],
        purchaseStateContext: { purchaseState: "PURCHASED" },
        purchaseCompletionTime: "2030-01-01T00:00:00Z",
      }),
    });
    const store = payments(
      SETTINGS,
      { google, appleVerifier: () => appleVerifier({ ...TRANSACTION, productId: id }) },
      lines,
    );
    const sent = { platform, token: "token-1", productId: id };
    expect(await redeem(store, sent, { credit })).toEqual({
      status: "refused",
      reason: "unknown_product",
    });
    expect(lines).toEqual([{ level: "error", data: { platform, productId: id } }]);
    expect(calls).toEqual([]);
  });

  test("an unreachable store says later for an unlisted product too", async () => {
    const fail = async (): Promise<never> => {
      throw Object.assign(new Error("down"), { status: 503 });
    };
    const store = payments(SETTINGS, {
      google: googleApi({ getProductPurchase: fail, getSubscription: fail }),
    });
    expect(await redeem(store, { ...android, productId: "toString" })).toMatchObject({
      status: "later",
    });
  });

  test.each([
    [503, "store_unavailable", "later", []],
    [410, "google_purchase_unknown", "refused", ["error"]],
  ] as const)(
    "an unlisted subscription answers what Google says about it: %d",
    async (status, reason, outcome, levels) => {
      const failing = (code: number) => async (): Promise<never> => {
        throw Object.assign(new Error("google"), { status: code });
      };
      const lines: LogLine[] = [];
      const google = googleApi({
        getProductPurchase: failing(410),
        getSubscription: failing(status),
      });
      const sent = { ...android, productId: "unlisted" };
      expect(await redeem(payments(SETTINGS, { google }, lines), sent)).toEqual({
        status: outcome,
        reason,
      });
      expect(lines.map((line) => line.level)).toEqual([...levels]);
    },
  );

  test("the credit gets the quantity of a product that allows it", async () => {
    const { google, credit, credited } = ordered();
    await redeem(
      payments(SETTINGS, { google }),
      { ...android, productId: "coin_stack" },
      {
        credit,
      },
    );
    expect(credited.map((purchase) => [purchase.kind, purchase.quantity])).toEqual([
      ["consumable", 3],
    ]);
  });

  test("a quantity the catalog does not allow is logged and credits nothing", async () => {
    const lines: LogLine[] = [];
    const store = payments(
      SETTINGS,
      { appleVerifier: () => appleVerifier({ ...TRANSACTION, quantity: 2 }) },
      lines,
    );
    const { credit, calls } = ordered();
    expect(await redeem(store, ios, { credit })).toEqual({
      status: "refused",
      reason: "quantity_not_allowed",
    });
    expect(lines.map((line) => line.level)).toEqual(["error"]);
    expect(calls).toEqual([]);
  });

  test.each([
    ["coins_100", "tx-restored"],
    ["starter_pack", "tx-original"],
  ])("a restored Apple %s is keyed by %s", async (productId, storeKey) => {
    const restored = {
      ...TRANSACTION,
      productId,
      transactionId: "tx-restored",
      originalTransactionId: "tx-original",
    };
    const store = payments(SETTINGS, { appleVerifier: () => appleVerifier(restored) });
    expect(await redeem(store, { ...ios, productId })).toMatchObject({ purchase: { storeKey } });
  });
});

describe("test and free purchases", () => {
  test("a sandbox purchase is refused unless accepted, and marked unpaid when accepted", async () => {
    const clients = {
      appleVerifier: (environment: "production" | "sandbox") =>
        environment === "production"
          ? rejectingVerifier(VerificationStatus.INVALID_ENVIRONMENT)
          : appleVerifier(),
    };
    expect(await redeem(payments(SETTINGS, clients), ios)).toEqual({
      status: "refused",
      reason: "sandbox_not_accepted",
    });
    const accepting = payments({ ...SETTINGS, acceptSandbox: true }, clients);
    expect(await redeem(accepting, ios)).toMatchObject({
      purchase: { isPaid: false, purchaseKind: "test", environment: "sandbox" },
    });
  });

  test("a free Apple offer code is marked unpaid", async () => {
    const store = payments(SETTINGS, {
      appleVerifier: () => appleVerifier({ ...TRANSACTION, price: 0 }),
    });
    expect(await redeem(store, ios)).toMatchObject({
      purchase: { isPaid: false, purchaseKind: "promo" },
    });
  });

  test.each([
    [undefined, "regular", true],
    [0, "test", false],
    [1, "promo", false],
    [2, "rewarded", false],
  ] as const)("Google purchase type %p is %s", async (purchaseType, purchaseKind, isPaid) => {
    const google = googleApi({ getLegacyProductPurchase: async () => ({ purchaseType }) });
    const outcome = await redeem(payments(SETTINGS, { google }), android, {
      user: { id: "player-1", tenantId: TENANT_ID },
    });
    expect(outcome).toMatchObject({ purchase: { purchaseKind, isPaid } });
  });

  test("says later when the purchase kind cannot be read", async () => {
    const google = googleApi({
      getLegacyProductPurchase: async () => {
        throw Object.assign(new Error("down"), { status: 503 });
      },
    });
    expect(await redeem(payments(SETTINGS, { google }), android)).toEqual({
      status: "later",
      reason: "store_unavailable",
    });
  });
});

describe("what a buyer is told", () => {
  test("the start names every store that is switched off", () => {
    const lines: LogLine[] = [];
    payments({ acceptSandbox: false }, {}, lines).checkStartSettings();
    expect(lines.map((line) => line.level)).toEqual(["warn", "warn"]);
  });

  test("a store that is not configured says later", async () => {
    const lines: LogLine[] = [];
    const store = payments({ acceptSandbox: false }, {}, lines);
    expect(await redeem(store, android)).toEqual({
      status: "later",
      reason: "store_not_configured",
    });
    expect(lines.map((line) => line.level)).toEqual(["error"]);
  });

  test("an open payment says waiting", async () => {
    const google = googleApi({
      getProductPurchase: async () => ({
        productLineItem: [{ productId: "coins_100" }],
        purchaseStateContext: { purchaseState: "PENDING" },
      }),
    });
    expect(await redeem(payments(SETTINGS, { google }), android)).toMatchObject({
      status: "waiting",
    });
  });

  test.each([
    ["SUBSCRIPTION_STATE_PENDING", "2040-01-01T00:00:00Z", "waiting"],
    ["SUBSCRIPTION_STATE_ON_HOLD", "2040-01-01T00:00:00Z", "waiting"],
    ["SUBSCRIPTION_STATE_ON_HOLD", "2000-01-01T00:00:00Z", "waiting"],
    ["SUBSCRIPTION_STATE_EXPIRED", "2000-01-01T00:00:00Z", "refused"],
    ["SUBSCRIPTION_STATE_EXPIRED", "2040-01-01T00:00:00Z", "refused"],
  ] as const)(
    "a %s subscription until %s says %s",
    async (subscriptionState, expiryTime, status) => {
      const { google, credit, calls } = ordered({
        getSubscription: async () => ({
          subscriptionState,
          startTime: "1990-01-01T00:00:00Z",
          lineItems: [{ productId: "season_pass", expiryTime }],
        }),
      });
      const outcome = await redeem(
        payments(SETTINGS, { google }),
        { ...android, productId: "season_pass" },
        { credit, nowMs: Date.parse("2030-01-01T00:00:00Z") },
      );
      expect(outcome).toEqual({ status, reason: "not_active" });
      expect(calls).toEqual([]);
    },
  );

  test("a forged Apple signature is refused by the real verifier", async () => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const forged = `${part({ alg: "ES256" })}.${part(TRANSACTION)}.c2lnbmVk`;
    expect(await redeem(payments(SETTINGS, {}), { ...ios, token: forged })).toEqual({
      status: "refused",
      reason: "apple_verification_failed",
    });
  });

  test("another app's bundle id is refused", async () => {
    const store = payments(SETTINGS, {
      appleVerifier: () => appleVerifier({ ...TRANSACTION, bundleId: "com.example.other" }),
    });
    expect(await redeem(store, ios)).toMatchObject({ reason: "apple_bundle_id_mismatch" });
  });

  test("billing grace keeps a subscription running until the grace date", async () => {
    const transaction = { ...TRANSACTION, productId: "season_pass", expiresDate: NOW_MS - 1 };
    const store = payments(SETTINGS, {
      appleVerifier: () => appleVerifier(transaction, {}, NOW_MS + 60_000),
      appleApi: () => subscriptionStatusApi(Status.BILLING_GRACE_PERIOD),
    });
    expect(await redeem(store, { ...ios, productId: "season_pass" })).toMatchObject({
      status: "credited",
      purchase: { expiresAtMs: NOW_MS + 60_000, quantity: 1 },
    });
  });

  test("a revoked Apple subscription is refused before its expiry", async () => {
    const transaction = {
      ...TRANSACTION,
      productId: "season_pass",
      expiresDate: NOW_MS + 60_000,
      revocationDate: NOW_MS,
    };
    const store = payments(SETTINGS, {
      appleVerifier: () => appleVerifier(transaction),
      appleApi: () => subscriptionStatusApi(Status.REVOKED),
    });
    expect(await redeem(store, { ...ios, productId: "season_pass" })).toEqual({
      status: "refused",
      reason: "not_active",
    });
  });
});

describe("reading the stores", () => {
  test("a refund notification names the refunded transaction", async () => {
    const store = payments(SETTINGS, {
      appleVerifier: () =>
        appleVerifier(TRANSACTION, {
          notificationType: NotificationTypeV2.REFUND,
          data: { signedTransactionInfo: "signed" },
        }),
    });
    expect(await store.readAppleNotification("payload")).toMatchObject({
      ok: true,
      notification: { kind: "refunded", transaction: { transactionId: "tx-1" } },
    });
  });

  test("a purchase Google no longer counts is revoked on recheck", async () => {
    const google = googleApi({
      getProductPurchase: async () => ({
        purchaseStateContext: { purchaseState: "CANCELLED" },
      }),
    });
    const ref = {
      platform: "android",
      productId: "coins_100",
      storeKey: "token-1",
      environment: "production",
    } as const;
    expect(await payments(SETTINGS, { google }).recheckPurchase(ref, NOW_MS)).toMatchObject({
      revokedAtMs: NOW_MS,
    });
  });

  test("voided purchases are collected across pages", async () => {
    const google = googleApi({
      listVoidedPurchases: async (_startTime, page) =>
        page === undefined
          ? {
              voidedPurchases: [{ orderId: "order-1" }],
              tokenPagination: { nextPageToken: "next" },
            }
          : { voidedPurchases: [{ orderId: "order-2" }] },
    });
    const voided = await payments(SETTINGS, { google }).googleVoidedPurchases?.(0);
    expect(voided?.map((entry) => entry.orderId)).toEqual(["order-1", "order-2"]);
  });
});

describe("Apple failures", () => {
  const ref = {
    platform: "ios",
    productId: "monthly",
    storeKey: "tx-1",
    environment: "production",
  } as const;

  const failingWith = (error: Error) => {
    const fail = async (): Promise<never> => {
      throw error;
    };
    return payments(SETTINGS, {
      appleApi: () => ({
        ...subscriptionStatusApi(Status.ACTIVE),
        getAllSubscriptionStatuses: fail,
        getTransactionInfo: fail,
      }),
    });
  };

  test.each([
    [APIError.TRANSACTION_ID_NOT_FOUND, "apple_transaction_unknown"],
    [APIError.ORIGINAL_TRANSACTION_ID_NOT_FOUND, "apple_transaction_unknown"],
    [APIError.ORIGINAL_TRANSACTION_ID_NOT_FOUND_RETRYABLE, "store_unavailable"],
    [APIError.APP_NOT_FOUND, "store_unavailable"],
  ] as const)("a 404 with API error %i is %s", async (apiError, reason) => {
    const verifier = failingWith(new APIException(404, apiError));
    expect(await verifier.recheckPurchase(ref, NOW_MS)).toMatchObject({ reason });
    expect(await verifier.recheckSubscription(ref, NOW_MS)).toMatchObject({ reason });
  });

  test.each([
    [VerificationStatus.VERIFICATION_FAILURE, "apple_verification_failed"],
    [VerificationStatus.RETRYABLE_VERIFICATION_FAILURE, "store_unavailable"],
    [VerificationStatus.INVALID_APP_IDENTIFIER, "store_unavailable"],
    [VerificationStatus.INVALID_ENVIRONMENT, "store_unavailable"],
  ] as const)("a recheck with verification status %i is %s", async (status, reason) => {
    const verifier = payments(SETTINGS, {
      appleVerifier: () => rejectingVerifier(status),
      appleApi: () => ({
        ...subscriptionStatusApi(Status.ACTIVE),
        getTransactionInfo: async () => ({ signedTransactionInfo: "signed" }),
      }),
    });
    expect(await verifier.recheckPurchase(ref, NOW_MS)).toMatchObject({ reason });
  });

  test("one verifier per environment serves all checks", async () => {
    let created = 0;
    const store = payments(SETTINGS, {
      appleVerifier: () => {
        created += 1;
        return appleVerifier();
      },
    });
    await redeem(store, ios);
    await redeem(store, ios);
    expect(created).toBe(1);
  });
});

describe("Google failures", () => {
  const rejectedWith = async (body: unknown) => {
    const google = googleApi({
      getProductPurchase: async () => {
        throw Object.assign(new Error("Bad Request"), { status: 400, response: { data: body } });
      },
    });
    return redeem(payments(SETTINGS, { google }), android);
  };

  test("broken service account credentials never reject a purchase", async () => {
    expect(await rejectedWith({ error: "invalid_grant" })).toMatchObject({
      status: "later",
      reason: "store_unavailable",
    });
  });

  test("a 400 from the publisher API means the token is unknown", async () => {
    expect(await rejectedWith({ error: { code: 400, message: "Invalid Value" } })).toMatchObject({
      status: "refused",
      reason: "google_purchase_unknown",
    });
  });
});

test("another account does not get a consumable that is consumed already", async () => {
  const { google } = ordered({
    getProductPurchase: async () => ({
      productLineItem: [
        {
          productId: "coins_100",
          productOfferDetails: { consumptionState: "CONSUMPTION_STATE_CONSUMED" },
        },
      ],
      purchaseStateContext: { purchaseState: "PURCHASED" },
      orderId: "order-1",
      purchaseCompletionTime: "2030-01-01T00:00:00Z",
      obfuscatedExternalAccountId: "another-account",
    }),
  });
  let booked = 0;
  const book = async () => {
    booked += 1;
    return "credited" as const;
  };
  const credit = { own: book, unbound: book, otherConsumable: book };
  expect(await redeem(payments(SETTINGS, { google }), android, { credit })).toEqual({
    status: "refused",
    reason: "other_account",
  });
  expect(booked).toBe(0);
});
