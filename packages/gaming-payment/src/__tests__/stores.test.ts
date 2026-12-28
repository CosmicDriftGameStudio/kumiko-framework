import { describe, expect, test } from "bun:test";
import { APIException } from "@apple/app-store-server-library";
import {
  type AppleApi,
  createAppleContext,
  googlePlayApi,
  verifyApplePurchase,
  verifyApplePurchaseById,
  verifyGooglePurchase,
} from "@cosmicdrift/kumiko-gaming-payment/stores";
import { appleVerifier, googleApi, SETTINGS, TRANSACTION } from "./fakes.ts";

const APPLE = { bundleId: "com.example.game", appAppleId: 123 };
const ID = "2000000000000001";
const verifier = () =>
  appleVerifier({ ...TRANSACTION, transactionId: ID, originalTransactionId: ID });

const apiAnswering = (getTransactionInfo: AppleApi["getTransactionInfo"]): AppleApi => ({
  getTransactionInfo,
  getAllSubscriptionStatuses: async () => ({}),
  getNotificationHistory: async () => ({}),
});

const contextWithApi = (acceptSandbox: boolean, production: () => never, asked: string[]) =>
  createAppleContext(APPLE, acceptSandbox, {
    verifier,
    api: (environment) =>
      apiAnswering(async () => {
        asked.push(environment);
        if (environment === "production") return production();
        return { signedTransactionInfo: "signed" };
      }),
  });

const throwing = (status: number, apiError?: number) => (): never => {
  throw new APIException(status, apiError);
};

describe("the store checks on their own", () => {
  test("checks an Apple purchase from its signed transaction", async () => {
    const apple = createAppleContext(APPLE, false, { verifier });
    const outcome = await verifyApplePurchase(apple, "signed", "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: true, purchase: { storeKey: ID, quantity: 1 } });
  });

  test("checks a Google purchase", async () => {
    const { acceptSandbox } = SETTINGS;
    const outcome = await verifyGooglePurchase(googleApi(), acceptSandbox, "token", "coins_100");
    expect(outcome).toMatchObject({ ok: true, purchase: { accountId: "player-1" } });
  });

  test.each([
    ["an unknown transaction", throwing(404, 4040010)],
    ["a refused key", throwing(401)],
  ])("looks up the sandbox after %s in production", async (_case, production) => {
    const asked: string[] = [];
    const apple = contextWithApi(true, production, asked);
    const outcome = await verifyApplePurchaseById(apple, ID, "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: true, purchase: { transactionId: ID } });
    expect(asked).toEqual(["production", "sandbox"]);
  });

  test.each([
    ["without the sandbox", false, throwing(404, 4040010), "apple_transaction_unknown"],
    ["after an outage", true, throwing(500), "store_unavailable"],
    ["for an id Apple calls invalid", false, throwing(400, 4000006), "apple_transaction_unknown"],
  ])("stays in production %s", async (_case, acceptSandbox, production, reason) => {
    const asked: string[] = [];
    const apple = contextWithApi(acceptSandbox, production, asked);
    const outcome = await verifyApplePurchaseById(apple, ID, "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: false, reason });
    expect(asked).toEqual(["production"]);
  });

  test("keeps a refused production key retryable when the sandbox does not know the id", async () => {
    const apple = createAppleContext(APPLE, true, {
      verifier,
      api: (environment) =>
        apiAnswering(async () =>
          environment === "production" ? throwing(401)() : throwing(404, 4040010)(),
        ),
    });
    const outcome = await verifyApplePurchaseById(apple, ID, "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: false, reason: "store_unavailable" });
  });

  test.each([
    ["a path", `${ID}/../${ID}`],
    ["a query", `${ID}?again=1`],
  ])("does not ask Apple about an id with %s appended", async (_case, transactionId) => {
    const asked: string[] = [];
    const apple = contextWithApi(true, throwing(500), asked);
    const outcome = await verifyApplePurchaseById(apple, transactionId, "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: false, reason: "apple_transaction_unknown" });
    expect(asked).toEqual([]);
  });

  test("refuses an answer about another transaction id", async () => {
    const apple = contextWithApi(true, throwing(401), []);
    const outcome = await verifyApplePurchaseById(apple, `0${ID}`, "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: false, reason: "apple_transaction_unknown" });
  });

  test("cannot look up a transaction id without an API key", async () => {
    const apple = createAppleContext(APPLE, false);
    const outcome = await verifyApplePurchaseById(apple, ID, "coins_100", "consumable");
    expect(outcome).toMatchObject({ ok: false, reason: "store_not_configured" });
  });
});

describe("googlePlayApi", () => {
  test.each(["", "not json", '{"client_email":"a@example.com"}'])(
    "refuses at once a service account that is none: %p",
    (serviceAccountJson) => {
      expect(() => googlePlayApi("com.example.game", serviceAccountJson)).toThrow(
        "serviceAccountJson",
      );
    },
  );
});
