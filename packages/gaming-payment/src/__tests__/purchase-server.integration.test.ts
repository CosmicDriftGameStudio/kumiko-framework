import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { NotificationTypeV2, VerificationStatus } from "@apple/app-store-server-library";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/testing";
import {
  createUserFeature,
  USER_STATUS,
  userTable,
} from "@cosmicdrift/kumiko-bundled-features/user";
import { executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  runStartChecks,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { type Logger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createGameGrants,
  type PurchasePage,
  purchaseIdOf,
} from "@cosmicdrift/kumiko-gaming/grants";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { AppleVerifier } from "../apple.ts";
import { APIException } from "../index.ts";
import type { StoreEngineOptions } from "../payments.ts";
import {
  APPLE_NOTIFICATIONS_PATH,
  type BookedPurchase,
  type CreditPurchase,
  createStorePurchaseServer,
  GOOGLE_NOTIFICATIONS_PATH,
  REFUND_JOB,
  type RefundChange,
} from "../purchase-server.ts";
import { createGooglePushTestSigner } from "../testing.ts";
import {
  appleVerifier,
  CATALOG,
  googleApi,
  rejectingVerifier,
  SETTINGS,
  TRANSACTION,
} from "./fakes.ts";

const PLAYER = "aaaaaaaa-0000-4000-8000-000000000000";

const restored = {
  ...TRANSACTION,
  productId: "starter_pack",
  transactionId: "tx-restored",
  originalTransactionId: "tx-original",
};

// each signed payload is its own notification type
const verifier: AppleVerifier = {
  ...appleVerifier(restored),
  verifyAndDecodeNotification: async (signedPayload) => {
    if (signedPayload === "forged") {
      return rejectingVerifier(VerificationStatus.VERIFICATION_FAILURE).verifyAndDecodeNotification(
        signedPayload,
      );
    }
    return { notificationType: signedPayload, data: { signedTransactionInfo: "signed" } };
  },
};

let history: string[] = [];
const VOIDED = { purchaseToken: "token-9", orderId: "order-9" };
let voided = [VOIDED];
let googleDown = false;
let writeFails = false;
// an HTTP status with which Apple's production refuses; the sandbox always answers
let appleProductionStatus: number | undefined;
const appleAsked: string[] = [];
const changes: RefundChange[] = [];
const bought: BookedPurchase[] = [];

const storeOptions: StoreEngineOptions = {
  tenantId: testTenantId(931),
  settings: SETTINGS,
  catalog: CATALOG,
  clients: {
    appleVerifier: () => verifier,
    appleApi: (environment) => ({
      getTransactionInfo: async () => ({}),
      getAllSubscriptionStatuses: async () => ({}),
      getNotificationHistory: async () => {
        appleAsked.push(environment);
        if (environment === "production" && appleProductionStatus) {
          throw new APIException(appleProductionStatus);
        }
        return { notificationHistory: history.map((signedPayload) => ({ signedPayload })) };
      },
    }),
    google: googleApi({
      getSubscription: async (token) => ({
        subscriptionState: `SUBSCRIPTION_STATE_${token === "sub-running" ? "ACTIVE" : "EXPIRED"}`,
        lineItems: [{ productId: "season_pass", expiryTime: "2031-01-01T00:00:00Z" }],
      }),
      getProductPurchase: async (token) => {
        // Google does not know a subscription token as a one-time purchase
        if (token.startsWith("sub-")) throw Object.assign(new Error("unknown"), { code: 404 });
        return {
          productLineItem: [{ productId: "coins_100" }],
          purchaseStateContext: { purchaseState: "PURCHASED" },
          // a purchase is also found by its order id, so the unowned ones need their own
          // "secret-" purchases carry neither an order nor an account, so the token is all there is
          ...(token.startsWith("secret-")
            ? {}
            : { orderId: /^(nobody|owned)-/.test(token) ? `order-${token}` : "order-1" }),
          purchaseCompletionTime: "2030-01-01T00:00:00Z",
          ...(/^(nobody|secret)-/.test(token) ? {} : { obfuscatedExternalAccountId: PLAYER }),
        };
      },
      listVoidedPurchases: async () => {
        if (googleDown) throw Object.assign(new Error("google down"), { code: 401 });
        return { voidedPurchases: voided };
      },
    }),
  },
};

const tenantId = testTenantId(931);
const push = await createGooglePushTestSigner();

const grants = createGameGrants({ content: z.object({ coins: z.number() }) });
// the grants as they are, except that closing a record can be made to fail
let failingSettles = 0;
const settleNote = grants.feature.writeHandlers["settle-note"];
if (!settleNote) throw new Error("the grants have no settle-note handler");
const grantsFeature = {
  ...grants.feature,
  writeHandlers: {
    ...grants.feature.writeHandlers,
    "settle-note": {
      ...settleNote,
      handler: async (...args: Parameters<typeof settleNote.handler>) => {
        if (failingSettles > 0) {
          failingSettles -= 1;
          throw new Error("settle failed");
        }
        return settleNote.handler(...args);
      },
    },
  },
};

const gameFeature = defineFeature("test-game", (r) => {
  r.writeHandler({
    name: "book",
    schema: z.object({ userId: z.string(), receipt: z.string() }),
    access: { roles: ["system"] },
    handler: async (event, ctx) => {
      const { userId, receipt } = event.payload;
      await grants.givePurchase(ctx, userId, receipt, { coins: 100 });
      return { isSuccess: true as const, data: {} };
    },
  });
  r.queryHandler({
    name: "purchases",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async (_query, ctx) => grants.purchases(ctx),
  });
});

const store = createStorePurchaseServer({
  ...storeOptions,
  googlePush: push.googlePush,
  onRefund: async (change, write) => {
    changes.push(change);
    if (writeFails) await write("game:write:missing", change);
  },
  onPurchase: async (purchase, write) => {
    bought.push(purchase);
    if (writeFails) await write("game:write:missing", purchase);
    return "credited";
  },
});

// a game that books in its own tables, from a handler of a feature without any system rights
const checkoutFeature = defineFeature("test-checkout", (r) => {
  store.registerRedeem(r, {
    name: "redeem",
    schema: z.object({ token: z.string() }),
    access: { roles: ["User"] },
    handler: async (event, _ctx, redeem) => {
      const credit: CreditPurchase = async ({ receipt }, write) => {
        // only for the test that counts bookings; the others book in tables of their own
        if (event.payload.token === "nobody-settle") {
          await write("test-game:write:book", { userId: event.user.id, receipt });
        }
        return "credited";
      };
      const outcome = await redeem(
        { platform: "android", token: event.payload.token, productId: "coins_100" },
        { own: credit, unbound: credit },
      );
      return { isSuccess: true as const, data: outcome };
    },
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    // no extraRoutes: mounting the feature is all an app does
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      grantsFeature,
      gameFeature,
      checkoutFeature,
      store.feature,
    ],
    jobs: { consumerLane: "worker", scheduleCronJobs: false },
  });
  await seedTenantMembership(stack.db, { userId: PLAYER, tenantId, roles: ["User"] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  history = [];
  voided = [VOIDED];
  googleDown = false;
  writeFails = false;
  failingSettles = 0;
  appleProductionStatus = undefined;
  appleAsked.length = 0;
  changes.length = 0;
  bought.length = 0;
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  stack.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const pushFromGoogle = async (body: unknown, claims?: Record<string, unknown>) =>
  post(GOOGLE_NOTIFICATIONS_PATH, body, { authorization: await push.authorization(claims) });

const voidedPush = (purchaseToken: string) => ({
  message: {
    data: Buffer.from(
      JSON.stringify({
        packageName: "com.example.game",
        voidedPurchaseNotification: { purchaseToken },
      }),
    ).toString("base64"),
  },
});

const appleRefund = {
  platform: "ios",
  storeKey: "tx-original",
  transactionId: "tx-restored",
  productId: "starter_pack",
  accountId: PLAYER,
} as const;

describe("refund notifications", () => {
  test.each([
    [NotificationTypeV2.REFUND, "refunded"],
    [NotificationTypeV2.REFUND_REVERSED, "refund-reversed"],
  ] as const)(
    "Apple %s reaches the game under the key of the purchase",
    async (signedPayload, kind) => {
      expect((await post(APPLE_NOTIFICATIONS_PATH, { signedPayload })).status).toBe(200);
      const ids = { receipt: "ios:tx-original", purchaseId: expect.any(String) };
      const checked = { environment: expect.any(String), subscription: undefined };
      expect(changes).toEqual([{ ...appleRefund, ...ids, ...checked, kind }]);
    },
  );

  test("Apple is asked to send again when the game cannot book it", async () => {
    writeFails = true;
    const response = await post(APPLE_NOTIFICATIONS_PATH, {
      signedPayload: NotificationTypeV2.REFUND,
    });
    expect(response.status).toBe(500);
  });

  test("an unreadable body is rejected", async () => {
    expect((await post(APPLE_NOTIFICATIONS_PATH, { nothing: 1 })).status).toBe(400);
  });

  test("a Google refund counts once Google's own list confirms it", async () => {
    expect((await pushFromGoogle(voidedPush("token-9"))).status).toBe(200);
    expect(changes).toMatchObject([
      { kind: "refunded", platform: "android", storeKey: "token-9", transactionId: "order-9" },
    ]);
  });

  test("a claimed Google refund that Google does not list books nothing", async () => {
    expect((await pushFromGoogle(voidedPush("forged"))).status).toBe(503);
    expect(changes).toEqual([]);
  });
});

describe("a purchase the app never sent", () => {
  const charge = { signedPayload: NotificationTypeV2.ONE_TIME_CHARGE };
  const googlePurchase = (notificationType: number) => ({
    message: {
      data: Buffer.from(
        JSON.stringify({
          packageName: "com.example.game",
          oneTimeProductNotification: {
            notificationType,
            purchaseToken: "token-5",
            sku: "coins_100",
          },
        }),
      ).toString("base64"),
    },
  });

  test("Apple's one-time charge reaches the game for the account it names", async () => {
    expect((await post(APPLE_NOTIFICATIONS_PATH, charge)).status).toBe(200);
    expect(bought).toMatchObject([
      {
        platform: "ios",
        productId: "starter_pack",
        storeKey: "tx-original",
        accountId: PLAYER,
      },
    ]);
    expect(changes).toEqual([]);
  });

  test.each(["no member", "member of another tenant", "deleted"] as const)(
    "an account that is %s is left open",
    async (account) => {
      const userId = crypto.randomUUID();
      if (account !== "no member") {
        await seedTenantMembership(stack.db, {
          userId,
          tenantId: account === "deleted" ? tenantId : testTenantId(932),
          roles: ["User"],
        });
      }
      if (account === "deleted") {
        await seedRowViaEventStore(stack.db, userTable, {
          id: userId,
          tenantId: "00000000-0000-4000-8000-000000000001",
          email: `${userId}@example.com`,
          passwordHash: "hashed",
          displayName: "Gone",
          locale: "en",
          emailVerified: true,
          roles: '["Member"]',
          status: USER_STATUS.Deleted,
        });
      }
      const storeKey = `tx-open-${userId}`;
      restored.appAccountToken = userId;
      restored.originalTransactionId = storeKey;
      restored.transactionId = storeKey;
      try {
        expect((await post(APPLE_NOTIFICATIONS_PATH, charge)).status).toBe(200);
      } finally {
        restored.appAccountToken = PLAYER;
        restored.originalTransactionId = "tx-original";
        restored.transactionId = "tx-restored";
      }
      expect(bought).toEqual([]);
      const { purchases } = await stack.http.queryOk<{ purchases: object[] }>(
        "test-game:query:purchases",
        {},
        createTestUser({ id: 7, roles: ["User"], tenantId }),
      );
      expect(purchases).toContainEqual(
        expect.objectContaining({
          purchaseId: purchaseIdOf(`ios:${storeKey}`),
          state: "open",
          userId: null,
        }),
      );
    },
  );

  test("Google's purchase push is checked against Google and reaches the game", async () => {
    expect((await pushFromGoogle(googlePurchase(1))).status).toBe(200);
    expect(bought).toMatchObject([{ platform: "android", storeKey: "token-5" }]);
  });

  test("a cancelled pending purchase books nothing", async () => {
    expect((await pushFromGoogle(googlePurchase(2))).status).toBe(200);
    expect(bought).toEqual([]);
  });

  test("the store is asked to send again when the game cannot book it", async () => {
    writeFails = true;
    expect((await post(APPLE_NOTIFICATIONS_PATH, charge)).status).toBe(503);
    expect((await pushFromGoogle(googlePurchase(1))).status).toBe(503);
  });

  test("the daily recheck books it from Apple's history", async () => {
    history = [NotificationTypeV2.ONE_TIME_CHARGE];
    await recheck();
    expect(bought).toMatchObject([{ platform: "ios", storeKey: "tx-original" }]);
  });
});

describe("a record that cannot be closed", () => {
  test("still answers credited, and sending it again books nothing twice", async () => {
    const player = createTestUser({ id: PLAYER, roles: ["User"], tenantId });
    const redeemed = () =>
      stack.http.writeOk("test-checkout:write:redeem", { token: "nobody-settle" }, player);
    const booked = async () => {
      const { purchases } = await stack.http.queryOk<PurchasePage>(
        "test-game:query:purchases",
        {},
        player,
      );
      return purchases.filter((one) => one.purchaseId === purchaseIdOf("android:nobody-settle"));
    };
    failingSettles = 1;
    expect((await redeemed())["status"]).toBe("credited");
    expect(failingSettles).toBe(0);
    expect((await redeemed())["status"]).toBe("credited");
    expect(await booked()).toMatchObject([{ state: "redeemed" }]);
  });
});

describe("forged notifications", () => {
  test("Apple: a payload Apple did not sign is refused and books nothing", async () => {
    const response = await post(APPLE_NOTIFICATIONS_PATH, { signedPayload: "forged" });
    expect(response.status).toBe(403);
    expect(changes).toEqual([]);
  });

  test("Google: a push without sign-in is refused and books nothing", async () => {
    const response = await post(GOOGLE_NOTIFICATIONS_PATH, voidedPush("token-9"));
    expect(response.status).toBe(401);
    expect(changes).toEqual([]);
  });

  test.each([
    ["another audience", { aud: "https://elsewhere.test" }],
    ["another issuer", { iss: "https://elsewhere.test" }],
    ["another service account", { email: "other@example.iam.gserviceaccount.com" }],
    ["an unverified address", { email_verified: false }],
  ])("Google: a push signed for %s is refused and books nothing", async (_name, claims) => {
    const response = await pushFromGoogle(voidedPush("token-9"), claims);
    expect(response.status).toBe(403);
    expect(changes).toEqual([]);
  });

  test("Google: a push signed with a foreign key is refused", async () => {
    const foreign = await createGooglePushTestSigner();
    const response = await post(GOOGLE_NOTIFICATIONS_PATH, voidedPush("token-9"), {
      authorization: await foreign.authorization(),
    });
    expect(response.status).toBe(403);
    expect(changes).toEqual([]);
  });

  test("the write API stays behind the login", async () => {
    const response = await post("/api/write", {
      type: "store-purchases:write:report",
      payload: {},
    });
    expect(response.status).toBe(401);
  });
});

describe("the record of a reported purchase nobody owned", () => {
  const player = createTestUser({ id: PLAYER, roles: ["User"], tenantId });
  const report = (purchaseToken: string) =>
    pushFromGoogle({
      message: {
        data: Buffer.from(
          JSON.stringify({
            packageName: "com.example.game",
            oneTimeProductNotification: {
              notificationType: 1,
              purchaseToken,
              sku: "coins_100",
            },
          }),
        ).toString("base64"),
      },
    });
  const recordOf = async (token: string) => {
    const { purchases } = await stack.http.queryOk<PurchasePage>(
      "test-game:query:purchases",
      {},
      player,
    );
    return purchases.find(({ purchaseId }) => purchaseId === purchaseIdOf(`android:${token}`));
  };

  test("is closed once the game redeems it", async () => {
    expect((await report("nobody-1")).status).toBe(200);
    expect(await recordOf("nobody-1")).toMatchObject({ state: "open", userId: null });
    expect(
      await stack.http.writeOk("test-checkout:write:redeem", { token: "nobody-1" }, player),
    ).toMatchObject({ status: "credited" });
    expect(await recordOf("nobody-1")).toMatchObject({ state: "redeemed", userId: PLAYER });
  });

  test("keeps and shows the purchase token nowhere", async () => {
    const lines: unknown[][] = [];
    const keep = (...line: unknown[]) => void lines.push(line);
    const logger: Logger = {
      info: keep,
      warn: keep,
      error: keep,
      debug: keep,
      child: () => logger,
    };
    setProcessLogger(logger);
    let answer: string;
    let redeemed: unknown;
    let record: Awaited<ReturnType<typeof recordOf>>;
    try {
      answer = await (await report("secret-token-7")).text();
      record = await recordOf("secret-token-7");
      redeemed = await stack.http.writeOk(
        "test-checkout:write:redeem",
        { token: "secret-token-7" },
        player,
      );
    } finally {
      setProcessLogger(null);
    }
    expect(record).toMatchObject({ state: "open", userId: null, transactionId: null });
    const events = await executeRawQuery(stack.db, "SELECT * FROM kumiko_events");
    expect(redeemed).toMatchObject({ status: "credited", purchase: { productId: "coins_100" } });
    for (const seen of [answer, redeemed, record, events, lines]) {
      expect(Bun.inspect(seen, { depth: 20 })).not.toContain("secret-token");
    }
    expect(events.length).toBeGreaterThan(0);
  });

  test("is closed once the store refunds it", async () => {
    voided = [{ purchaseToken: "nobody-2", orderId: "order-1" }];
    expect((await report("nobody-2")).status).toBe(200);
    expect((await pushFromGoogle(voidedPush("nobody-2"))).status).toBe(200);
    expect(await recordOf("nobody-2")).toMatchObject({ state: "refunded" });
  });
});

describe("setup", () => {
  test("keeps the internal steps closed to players and admins", async () => {
    for (const roles of [["User"], ["Admin"], ["TenantAdmin"], ["SystemAdmin"]]) {
      const caller = createTestUser({ id: PLAYER, roles, tenantId });
      for (const handler of [
        "store-purchases:write:redeem",
        "store-purchases:write:report",
        "store-purchases:write:purchase",
        "game-grants:write:note-open",
        "game-grants:write:settle-note",
      ]) {
        const response = await stack.http.write(handler, { ticket: "t" }, caller);
        expect([handler, response.status]).toEqual([handler, 404]);
      }
    }
  });

  test("no handler of the store or the grants is offered to the AI agent", () => {
    for (const feature of [store.feature, grants.feature]) {
      const handlers = Object.values({ ...feature.writeHandlers, ...feature.queryHandlers });
      expect(handlers.map((handler) => handler.agent?.expose)).toEqual(handlers.map(() => false));
    }
  });

  test("half-set store credentials pass the CI checks but stop the server start", async () => {
    let reads = 0;
    const halfSet = createStorePurchaseServer({
      ...storeOptions,
      settings: () => {
        reads++;
        return {
          ...SETTINGS,
          apple: {
            bundleId: "com.example.game",
            appAppleId: 1,
            api: { keyId: "k", issuerId: undefined, privateKey: "p" },
          },
        };
      },
      googlePush: push.googlePush,
      onRefund: async () => {},
      onPurchase: async () => "credited",
    });
    const features = [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      grants.feature,
      halfSet.feature,
    ];
    // what `kumiko check` and the schema check run, without any credential
    validateBoot(features);
    expect(reads).toBe(0);
    expect(() => runStartChecks(features)).toThrow("missing apple.api.issuerId");
  });

  test("a Google push that is not set up yet refuses every message", async () => {
    const pending = createStorePurchaseServer({
      ...storeOptions,
      googlePush: { notConfigured: { reason: "console setup is open" } },
      onRefund: async (change) => void changes.push(change),
      onPurchase: async () => "credited",
    });
    const own = await setupTestStack({
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        grants.feature,
        pending.feature,
      ],
      jobs: { consumerLane: "worker", scheduleCronJobs: false },
    });
    try {
      const response = await own.app.request(GOOGLE_NOTIFICATIONS_PATH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(voidedPush("token-9")),
      });
      expect(response.status).toBe(503);
      expect(changes).toEqual([]);
    } finally {
      await own.cleanup();
    }
  });

  const onRefund = async () => {};
  const onPurchase = async () => "credited" as const;

  test("Google Play without a push check does not start", () => {
    expect(() => createStorePurchaseServer({ ...storeOptions, onRefund, onPurchase })).toThrow(
      "googlePush is required",
    );
  });

  test("switching the check off takes a reason", () => {
    expect(() =>
      createStorePurchaseServer({
        ...storeOptions,
        onRefund,
        onPurchase,
        googlePush: { unverified: { reason: " " } },
      }),
    ).toThrow("needs a reason");
  });
});

async function recheck(on: TestStack = stack) {
  await on.jobRunner?.dispatch(REFUND_JOB);
  await on.drainJobs();
}

describe("a refunded subscription that ended", () => {
  test("leaves its receipt open for the next one the player takes out", async () => {
    const player = createTestUser({ id: PLAYER, roles: ["User"], tenantId });
    const book = () =>
      stack.dispatcher.write(
        "test-game:write:book",
        { userId: PLAYER, receipt: "android:sub-again" },
        createSystemUser(tenantId),
      );
    await book();
    voided = [{ purchaseToken: "sub-again", orderId: "order-ended" }];
    await recheck();
    expect(changes.map(({ subscription }) => subscription?.isActive)).toEqual([false]);
    await book();
    const { purchases } = await stack.http.queryOk<PurchasePage>(
      "test-game:query:purchases",
      {},
      player,
    );
    const id = purchaseIdOf("android:sub-again");
    expect(purchases.filter((one) => one.purchaseId === id)).toMatchObject([{ state: "redeemed" }]);
  });
});

describe("a purchase the store is not told about", () => {
  test("is reported again by Google until it is, and booked once", async () => {
    let failingConsumes = 1;
    const consume = storeOptions.clients?.google;
    if (!consume) throw new Error("no Google client");
    const original = consume.consumeProduct;
    consume.consumeProduct = async (...args) => {
      if (failingConsumes > 0) {
        failingConsumes -= 1;
        throw new Error("google down");
      }
      return original(...args);
    };
    const report = () =>
      pushFromGoogle({
        message: {
          data: Buffer.from(
            JSON.stringify({
              packageName: "com.example.game",
              oneTimeProductNotification: {
                notificationType: 1,
                purchaseToken: "owned-unsettled",
                sku: "coins_100",
              },
            }),
          ).toString("base64"),
        },
      });
    try {
      expect((await report()).status).toBe(503);
      expect((await report()).status).toBe(200);
      const { purchases } = await stack.http.queryOk<PurchasePage>(
        "test-game:query:purchases",
        {},
        createTestUser({ id: PLAYER, roles: ["User"], tenantId }),
      );
      const id = purchaseIdOf("android:owned-unsettled");
      expect(purchases.filter((one) => one.purchaseId === id)).toMatchObject([
        { state: "redeemed" },
      ]);
    } finally {
      consume.consumeProduct = original;
    }
  });
});

describe("the daily recheck", () => {
  test("says that a subscription runs on after the refund of one period, also a second time", async () => {
    voided = [{ purchaseToken: "sub-running", orderId: "order-old" }];
    await recheck();
    await recheck();

    expect(changes.map(({ subscription }) => subscription?.isActive)).toEqual([true, true]);
    const { purchases } = await stack.http.queryOk<{ purchases: { purchaseId: string }[] }>(
      "test-game:query:purchases",
      {},
      createTestUser({ tenantId, roles: ["User"] }),
    );
    expect(purchases.map(({ purchaseId }) => purchaseId)).not.toContain(changes[0]?.purchaseId);
  });

  test("says that a revoked subscription has ended, and nothing about a one-time purchase", async () => {
    voided = [{ purchaseToken: "sub-revoked", orderId: "order-sub" }, VOIDED];
    await recheck();

    expect(changes.map(({ subscription }) => subscription?.isActive)).toEqual([false, undefined]);
  });

  test("reports both stores and only Apple's last word on a purchase", async () => {
    history = [NotificationTypeV2.REFUND, NotificationTypeV2.REFUND_REVERSED];
    await recheck();
    expect(changes.map(({ platform, kind }) => [platform, kind])).toEqual([
      ["android", "refunded"],
      ["ios", "refund-reversed"],
    ]);
  });

  test("one failing store does not keep back the other, and the run fails", async () => {
    googleDown = true;
    history = [NotificationTypeV2.REFUND];
    await expect(recheck()).rejects.toThrow("Google Play: 401 google down");
    expect(changes.map((change) => change.platform)).toContain("ios");
  });

  test.each([401, 500])(
    "a %i of Apple's production fails the run by name, and the sandbox is not asked",
    async (status) => {
      appleProductionStatus = status;
      await expect(recheck()).rejects.toThrow(`Apple Production: ${status}`);
      expect(appleAsked).toEqual(["production"]);
    },
  );
});

describe("the daily recheck of a game that accepts sandbox purchases", () => {
  const warnings: string[] = [];
  const sandboxStore = createStorePurchaseServer({
    ...storeOptions,
    settings: { ...SETTINGS, acceptSandbox: true },
    log: { warn: (message) => void warnings.push(message), error: () => {} },
    googlePush: push.googlePush,
    onRefund: async () => {},
    onPurchase: async (purchase) => {
      bought.push(purchase);
      return "credited";
    },
  });
  let sandboxStack: TestStack;

  beforeAll(async () => {
    sandboxStack = await setupTestStack({
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        grantsFeature,
        sandboxStore.feature,
      ],
      jobs: { consumerLane: "worker", scheduleCronJobs: false },
    });
    await seedTenantMembership(sandboxStack.db, { userId: PLAYER, tenantId, roles: ["User"] });
  });

  afterAll(async () => {
    await sandboxStack.cleanup();
  });

  test("books a test purchase while Apple's production does not know the app yet", async () => {
    history = [NotificationTypeV2.ONE_TIME_CHARGE];
    appleProductionStatus = 401;
    warnings.length = 0;
    await recheck(sandboxStack);
    expect(bought).toMatchObject([{ platform: "ios", storeKey: "tx-original" }]);
    expect(appleAsked).toEqual(["production", "sandbox"]);
    expect(warnings).toHaveLength(1);
  });

  test("a 500 of Apple's production fails the run and still books from the sandbox", async () => {
    history = [NotificationTypeV2.ONE_TIME_CHARGE];
    appleProductionStatus = 500;
    await expect(recheck(sandboxStack)).rejects.toThrow("Apple Production: 500");
    expect(bought).toMatchObject([{ platform: "ios", storeKey: "tx-original" }]);
  });
});
