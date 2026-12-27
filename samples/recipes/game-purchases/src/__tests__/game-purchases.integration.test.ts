import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/testing";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { runStartChecks, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { purchaseIdOf } from "@cosmicdrift/kumiko-gaming/grants";
import { GOOGLE_NOTIFICATIONS_PATH, type GooglePlayApi } from "@cosmicdrift/kumiko-gaming-payment";
import { createGooglePushTestSigner } from "@cosmicdrift/kumiko-gaming-payment/testing";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createShop } from "../feature.ts";

const tenantId = testTenantId(960);
const user = (id: number) => createTestUser({ id, roles: ["User"], tenantId });
const [buyer, stranger] = [user(1), user(2)];

const confirmed: string[] = [];
const voided: { purchaseToken: string; orderId: string }[] = [];
// Purchases without an account id, as app versions that sent none made them.
const unbound = new Set(["token-unbound"]);
let buyerId = "";

const google: GooglePlayApi = {
  getProductPurchase: async (token: string) => ({
    productLineItem: [{ productId: token.startsWith("ads-") ? "no_ads" : "coins_100" }],
    purchaseStateContext: { purchaseState: "PURCHASED" },
    orderId: `order-${token}`,
    purchaseCompletionTime: "2030-01-01T00:00:00Z",
    ...(unbound.has(token) ? {} : { obfuscatedExternalAccountId: buyerId }),
  }),
  getLegacyProductPurchase: async () => ({}),
  getSubscription: async () => ({}),
  acknowledgeProduct: async () => {},
  consumeProduct: async (_productId: string, token: string) => {
    confirmed.push(token);
  },
  acknowledgeSubscription: async () => {},
  listVoidedPurchases: async () => ({ voidedPurchases: voided }),
};

const push = await createGooglePushTestSigner();
const shop = createShop({
  tenantId,
  googlePush: push.googlePush,
  settings: {
    google: {
      packageName: "com.example.game",
      serviceAccountJson: JSON.stringify({ client_email: "a@example.com", private_key: "k" }),
    },
    acceptSandbox: true,
  },
  clients: { google },
});

let stack: TestStack;

beforeAll(async () => {
  buyerId = buyer.id;
  stack = await setupTestStack({
    features: [createConfigFeature(), createUserFeature(), createTenantFeature(), ...shop.features],
    jobs: { consumerLane: "worker", scheduleCronJobs: false },
  });
  // the store's notification books only for a member of the tenant
  await seedTenantMembership(stack.db, { userId: buyer.id, tenantId, roles: ["User"] });
});

afterAll(async () => {
  await stack.cleanup();
});

const redeem = (player: typeof buyer, token: string) =>
  stack.http.writeOk<{ status: string; reason?: string; isSettled?: boolean }>(
    "shop-checkout:write:redeem",
    { platform: "android", token },
    player,
  );

const collect = (player: typeof buyer) =>
  stack.http.writeOk<{ grants: { content: { coins?: number; isAdFree?: boolean } }[] }>(
    "shop:write:collect",
    {},
    player,
  );

const refundByStore = (purchaseToken: string) => {
  voided.push({ purchaseToken, orderId: `order-${purchaseToken}` });
  return pushByStore({ voidedPurchaseNotification: { purchaseToken } });
};

const reportByStore = (purchaseToken: string) =>
  pushByStore({
    oneTimeProductNotification: { notificationType: 1, purchaseToken, sku: "coins_100" },
  });

async function pushByStore(notification: Record<string, unknown>) {
  const data = Buffer.from(
    JSON.stringify({ packageName: "com.example.game", ...notification }),
  ).toString("base64");
  return stack.app.request(GOOGLE_NOTIFICATIONS_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: await push.authorization() },
    body: JSON.stringify({ message: { data } }),
  });
}

describe("game purchases", () => {
  test("a missing store setting stops the server start, not the boot check", () => {
    const { features } = createShop({
      tenantId,
      googlePush: push.googlePush,
      settings: () => {
        throw new Error("GOOGLE_PACKAGE_NAME is not set");
      },
      clients: { google },
    });
    const app = [createConfigFeature(), createUserFeature(), createTenantFeature(), ...features];

    expect(() => validateBoot(app)).not.toThrow();
    expect(() => runStartChecks(app)).toThrow("GOOGLE_PACKAGE_NAME is not set");
  });

  test("a purchase is booked once, however often the app sends it", async () => {
    expect(await redeem(buyer, "token-1")).toEqual({ status: "credited", isSettled: true });
    expect(await redeem(buyer, "token-1")).toMatchObject({ status: "credited" });
    expect(confirmed).toContain("token-1");

    expect((await collect(buyer)).grants.map((grant) => grant.content.coins)).toEqual([100]);
    expect((await collect(buyer)).grants).toEqual([]);
  });

  test("a receipt pays out to one player only", async () => {
    await redeem(buyer, "token-unbound");

    expect(await redeem(stranger, "token-unbound")).toEqual({
      status: "refused",
      reason: "other_account",
    });
    expect((await collect(stranger)).grants).toEqual([]);
  });

  test("a refund the store reports takes the goods back before they are collected", async () => {
    await collect(buyer);
    await redeem(buyer, "token-2");

    expect((await refundByStore("token-2")).status).toBe(200);

    expect((await collect(buyer)).grants).toEqual([]);
    expect(await redeem(buyer, "token-2")).toEqual({
      status: "refused",
      reason: "credit_refused",
    });
  });

  test("a push that Google did not sign takes nothing back", async () => {
    const response = await stack.app.request(GOOGLE_NOTIFICATIONS_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(401);
  });

  test("a purchase the app never sent is booked from the store's notification", async () => {
    await collect(buyer);

    expect((await reportByStore("token-paid")).status).toBe(200);

    expect((await collect(buyer)).grants.map((grant) => grant.content.coins)).toEqual([100]);
    expect(confirmed).toContain("token-paid");
    expect(await redeem(buyer, "token-paid")).toMatchObject({ status: "credited" });
    expect((await collect(buyer)).grants).toEqual([]);
  });

  test("a reported purchase without an account is not confirmed to the store", async () => {
    unbound.add("token-nobody");

    expect((await reportByStore("token-nobody")).status).toBe(200);

    expect(confirmed).not.toContain("token-nobody");
    const { purchases } = await stack.http.queryOk<{ purchases: object[] }>(
      "shop:query:purchases",
      {},
      createTestUser({ id: 9, roles: ["Admin"], tenantId }),
    );
    // the receipt holds the purchase token, a secret that stays on the server
    expect(JSON.stringify(purchases)).not.toContain('"android:token-nobody"');
    expect(purchases.filter((record) => "receipt" in record)).toEqual([]);
    expect(purchases).toContainEqual(
      expect.objectContaining({
        purchaseId: purchaseIdOf("android:token-nobody"),
        state: "open",
        userId: null,
        productId: "coins_100",
      }),
    );
    expect(await redeem(buyer, "token-nobody")).toMatchObject({ status: "credited" });
  });

  test("an operator assigns an open purchase without seeing its token", async () => {
    unbound.add("token-assign");
    await reportByStore("token-assign");
    await collect(stranger);

    const outcome = await stack.http.writeOk(
      "shop:write:assign",
      { purchaseId: purchaseIdOf("android:token-assign"), userId: stranger.id },
      createTestUser({ id: 9, roles: ["Admin"], tenantId }),
    );

    expect(outcome).toEqual({ outcome: "given" });
    expect((await collect(stranger)).grants.map((grant) => grant.content.coins)).toEqual([100]);
  });

  test("a receipt is not booked again from a second tenant", async () => {
    const elsewhere = createTestUser({
      id: 1,
      roles: ["User"],
      tenantId: testTenantId(961),
    });

    expect(await redeem(elsewhere, "token-unbound")).toEqual({
      status: "refused",
      reason: "other_tenant",
    });
  });

  test("a durable purchase can be restored on a further account", async () => {
    expect(await redeem(buyer, "ads-1")).toMatchObject({ status: "credited" });

    expect(await redeem(stranger, "ads-1")).toMatchObject({ status: "credited" });
    expect((await collect(stranger)).grants.map((grant) => grant.content)).toEqual([
      { isAdFree: true },
    ]);
  });

  test("a paid consumable nobody booked goes to the account that shows it, once", async () => {
    await collect(stranger);

    expect(await redeem(stranger, "token-reinstall")).toMatchObject({ status: "credited" });
    expect(await redeem(stranger, "token-reinstall")).toMatchObject({ status: "credited" });
    expect((await collect(stranger)).grants.map((grant) => grant.content.coins)).toEqual([100]);
    expect(await redeem(buyer, "token-reinstall")).toEqual({
      status: "refused",
      reason: "other_account",
    });
  });

  test("a consumable already booked is not booked for a further account", async () => {
    await collect(stranger);
    await redeem(buyer, "token-booked");

    expect(await redeem(stranger, "token-booked")).toEqual({
      status: "refused",
      reason: "other_account",
    });
    expect((await collect(stranger)).grants).toEqual([]);
  });

  test("a player cannot book goods directly", async () => {
    const error = await stack.http.writeErr(
      "shop:write:book",
      { userId: stranger.id, productId: "coins_100", receipt: "android:made-up" },
      stranger,
    );

    expect(error.httpStatus).toBe(403);
  });
});
