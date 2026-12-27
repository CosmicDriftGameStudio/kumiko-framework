import { defineFeature, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import {
  createGameGrants,
  PurchaseEnvironments,
  PurchaseKinds,
  PurchaseOutcomes,
} from "@cosmicdrift/kumiko-gaming/grants";
import {
  type BookedPurchase,
  type CreditResult,
  createStorePurchaseServer,
  defineProductCatalog,
  type StorePurchaseServerOptions,
  type StoreWrite,
} from "@cosmicdrift/kumiko-gaming-payment";
import * as z from "zod";

export const PRODUCTS = defineProductCatalog({
  coins_100: { kind: "consumable" },
  no_ads: { kind: "durable" },
});

const CONTENTS: Readonly<Record<string, { coins?: number; isAdFree?: boolean }>> = {
  coins_100: { coins: 100 },
  no_ads: { isAdFree: true },
};

// Accounts one durable purchase may serve, as after a reinstall with a new guest account.
const MAX_ACCOUNTS = 3;

export const grants = createGameGrants({
  content: z.object({ coins: z.number().int().optional(), isAdFree: z.boolean().optional() }),
});

const receipt = z.object({ receipt: z.string().min(1) });
const purchaseDetails = z.object({
  platform: z.enum(["ios", "android"]),
  productId: z.string().optional(),
  transactionId: z.string().optional(),
  price: z.object({ milliunits: z.number(), currency: z.string() }).optional(),
  environment: z.enum(PurchaseEnvironments).optional(),
  purchaseKind: z.enum(PurchaseKinds).optional(),
});
const booking = receipt.extend({
  userId: z.uuid(),
  productId: z.string(),
  details: purchaseDetails,
  // a further account of a durable purchase
  join: z.boolean().optional(),
});
const storeChange = receipt.extend({ details: purchaseDetails });

const system = { roles: [SYSTEM_ROLE] };

// Books the goods. Only the server calls these handlers, never a player.
const shopFeature = defineFeature("shop", (r) => {
  r.requires({ features: ["game-grants"] });

  r.writeHandler({
    name: "book",
    schema: booking,
    access: system,
    handler: async (event, ctx) => {
      const { userId, receipt, details, productId, join } = event.payload;
      const content = CONTENTS[productId];
      if (!content) return { isSuccess: true as const, data: { outcome: "unsold" } };
      const outcome = join
        ? await grants.joinPurchase(ctx, userId, receipt, content, {
            maxAccounts: MAX_ACCOUNTS,
            details,
          })
        : await grants.givePurchase(ctx, userId, receipt, content, details);
      return { isSuccess: true as const, data: { outcome } };
    },
  });

  r.writeHandler({
    name: "refund",
    schema: storeChange,
    access: system,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: await grants.refundPurchase(ctx, event.payload.receipt, event.payload.details),
    }),
  });

  r.writeHandler({
    name: "refund-reversed",
    schema: storeChange,
    access: system,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: await grants.reverseRefund(ctx, event.payload.receipt, event.payload.details),
    }),
  });

  // what was bought, also what a store reported and nobody could be credited with yet
  r.queryHandler({
    name: "purchases",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_query, ctx) => grants.purchases(ctx),
  });

  // credits an open purchase to the player who proves to support that it is theirs
  r.writeHandler({
    name: "assign",
    description: "Credits an open store purchase to a player",
    schema: z.object({ purchaseId: z.string().min(1), userId: z.uuid() }),
    access: { roles: ["Admin"] },
    agent: { expose: false },
    handler: async (event, ctx) => {
      const { purchaseId, userId } = event.payload;
      const { purchases } = await grants.purchases(ctx, { purchaseId });
      const productId = purchases[0]?.productId;
      const content = productId ? CONTENTS[productId] : undefined;
      if (!content) return { isSuccess: true as const, data: { outcome: "unsold" } };
      const outcome = await grants.assignPurchase(ctx, userId, purchaseId, content);
      return { isSuccess: true as const, data: { outcome } };
    },
  });

  r.writeHandler({
    name: "collect",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async (_event, ctx) => ({
      isSuccess: true as const,
      data: { grants: await grants.claim(ctx) },
    }),
  });
});

const bookingOf = (purchase: BookedPurchase, userId: string) => ({
  userId,
  productId: purchase.productId,
  receipt: purchase.receipt,
  details: {
    platform: purchase.platform,
    productId: purchase.productId,
    transactionId: purchase.transactionId,
    environment: purchase.environment,
    purchaseKind: purchase.purchaseKind,
    price: "price" in purchase ? purchase.price : undefined,
  },
});

const creditResultOf = (written: unknown): CreditResult => {
  const { outcome } = z.object({ outcome: z.string() }).parse(written);
  if (outcome === PurchaseOutcomes.given || outcome === PurchaseOutcomes.alreadyGiven) {
    return "credited";
  }
  return outcome === PurchaseOutcomes.taken ? "held-by-other-account" : "refused";
};

export function createShop(
  options: Pick<
    StorePurchaseServerOptions,
    "settings" | "tenantId" | "clients" | "log" | "googlePush"
  >,
) {
  const book = async (
    purchase: BookedPurchase,
    userId: string,
    write: StoreWrite,
    join = false,
  ): Promise<CreditResult> =>
    creditResultOf(await write("shop:write:book", { ...bookingOf(purchase, userId), join }));

  const store = createStorePurchaseServer({
    ...options,
    catalog: PRODUCTS,
    onRefund: async (change, write) => {
      // This shop sells no subscription. One that does must not just return here: set the player's
      // access from change.subscription, see onRefund in the README of kumiko-gaming-payment.
      if (change.subscription) return;
      await write(change.kind === "refunded" ? "shop:write:refund" : "shop:write:refund-reversed", {
        receipt: change.receipt,
        details: { platform: change.platform, transactionId: change.transactionId },
      });
    },
    // Paid, but the app has not sent it.
    onPurchase: (purchase, write) => book(purchase, purchase.accountId, write),
  });

  const checkout = defineFeature("shop-checkout", (r) => {
    r.requires({ features: ["shop"] });

    store.registerRedeem(r, {
      name: "redeem",
      schema: z.object({
        platform: z.enum(["ios", "android"]),
        token: z.string().min(1),
        // the store's answer names it; an app that sends it must agree
        productId: z.string().min(1).optional(),
      }),
      access: { roles: ["User"] },
      rateLimit: { per: "user", limit: 30, windowSeconds: 60 },
      handler: async (event, _ctx, redeem) => {
        const userId = event.user.id;
        // Restoring on another account: a durable purchase is shared, a consumable nobody
        // booked yet goes to whoever shows it, once.
        const outcome = await redeem(event.payload, {
          own: (purchase, write) => book(purchase, userId, write),
          unbound: (purchase, write) => book(purchase, userId, write),
          other: (purchase, write) => book(purchase, userId, write, true),
          otherConsumable: (purchase, write) => book(purchase, userId, write),
        });
        return {
          isSuccess: true as const,
          data:
            outcome.status === "credited"
              ? { status: outcome.status, isSettled: outcome.isSettled }
              : { status: outcome.status, reason: outcome.reason },
        };
      },
    });
  });

  return { features: [grants.feature, shopFeature, checkout, store.feature] };
}
