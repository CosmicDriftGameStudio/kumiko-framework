import { isPlainObject, parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import { androidpublisher, type androidpublisher_v3, auth } from "@googleapis/androidpublisher";
import * as z from "zod";
import { failure, httpStatusOf } from "./errors.ts";
import {
  googleSubscriptionAccessExpiresAtMs,
  googleSubscriptionRevokedAtMs,
  isSubscriptionActive,
} from "./subscription.ts";
import type {
  PurchaseOutcome,
  RecheckOutcome,
  StoredPurchaseRef,
  StoreFailure,
  StorePurchaseKind,
  SubscriptionOutcome,
} from "./types.ts";

export type GooglePlayApi = {
  getProductPurchase(token: string): Promise<androidpublisher_v3.Schema$ProductPurchaseV2>;
  /** The older resource; only it names the purchase type. */
  getLegacyProductPurchase(
    productId: string,
    token: string,
  ): Promise<androidpublisher_v3.Schema$ProductPurchase>;
  getSubscription(token: string): Promise<androidpublisher_v3.Schema$SubscriptionPurchaseV2>;
  acknowledgeProduct(productId: string, token: string): Promise<void>;
  consumeProduct(productId: string, token: string): Promise<void>;
  acknowledgeSubscription(productId: string, token: string): Promise<void>;
  listVoidedPurchases(
    startTime: string,
    pageToken: string | undefined,
  ): Promise<androidpublisher_v3.Schema$VoidedPurchasesListResponse>;
};

const PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const credentialsSchema = z.object({ client_email: z.string(), private_key: z.string() });
// 413, 414: far longer than any real token
const UNKNOWN_TOKEN_STATUS: ReadonlySet<number> = new Set([400, 404, 410, 413, 414]);
const ACKNOWLEDGEMENT_PENDING = "ACKNOWLEDGEMENT_STATE_PENDING";

export function googlePlayApi(packageName: string, serviceAccountJson: string): GooglePlayApi {
  const credentials = credentialsSchema.safeParse(parseJsonSafe<unknown>(serviceAccountJson, null));
  // The value holds a private key, so the message names only the setting.
  if (!credentials.success) {
    throw new Error(
      "googlePlayApi: serviceAccountJson is not the JSON of a service account key with client_email and private_key",
    );
  }
  let built: androidpublisher_v3.Androidpublisher | undefined;
  const purchases = () => {
    built ??= androidpublisher({
      version: "v3",
      // The client only accepts GoogleAuth from its own google-auth-library copy.
      auth: new auth.GoogleAuth({
        credentials: credentials.data,
        scopes: [PUBLISHER_SCOPE],
      }),
    });
    return built.purchases;
  };
  return {
    getProductPurchase: async (token) =>
      (await purchases().productsv2.getproductpurchasev2({ packageName, token })).data,
    getLegacyProductPurchase: async (productId, token) =>
      (await purchases().products.get({ packageName, productId, token })).data,
    getSubscription: async (token) =>
      (await purchases().subscriptionsv2.get({ packageName, token })).data,
    acknowledgeProduct: async (productId, token) => {
      await purchases().products.acknowledge({ packageName, productId, token });
    },
    consumeProduct: async (productId, token) => {
      await purchases().products.consume({ packageName, productId, token });
    },
    acknowledgeSubscription: async (productId, token) => {
      await purchases().subscriptions.acknowledge({
        packageName,
        subscriptionId: productId,
        token,
      });
    },
    listVoidedPurchases: async (startTime, pageToken) =>
      (
        await purchases().voidedpurchases.list({
          packageName,
          startTime,
          // 1: subscriptions too, not only one-time purchases
          type: 1,
          ...(pageToken !== undefined && { token: pageToken }),
        })
      ).data,
  };
}

// The OAuth token endpoint answers 400 too (deleted key, skewed clock), with `error` as a string.
function hasPublisherApiErrorBody(error: unknown): boolean {
  if (!isPlainObject(error) || !isPlainObject(error["response"])) return false;
  const { data } = error["response"];
  return isPlainObject(data) && isPlainObject(data["error"]);
}

function googleFailure(error: unknown): StoreFailure {
  const status = httpStatusOf(error);
  const isUnknownToken =
    status !== undefined &&
    UNKNOWN_TOKEN_STATUS.has(status) &&
    (status !== 400 || hasPublisherApiErrorBody(error));
  return failure(isUnknownToken ? "google_purchase_unknown" : "store_unavailable", error);
}

// Google sets `purchaseType` only for purchases outside the standard billing flow.
const PURCHASE_KINDS: ReadonlyMap<number, StorePurchaseKind> = new Map([
  [0, "test"],
  [1, "promo"],
  [2, "rewarded"],
]);

// Never "regular" on doubt: a failed or unreadable answer is worth another try. A promo code or a
// rewarded purchase looks paid everywhere else.
async function googlePurchaseKind(
  api: GooglePlayApi,
  productId: string,
  token: string,
): Promise<{ readonly ok: true; readonly kind: StorePurchaseKind } | StoreFailure> {
  try {
    const { purchaseType } = await api.getLegacyProductPurchase(productId, token);
    if (purchaseType === undefined || purchaseType === null) return { ok: true, kind: "regular" };
    const kind = PURCHASE_KINDS.get(purchaseType);
    return kind ? { ok: true, kind } : failure("store_unavailable");
  } catch (error) {
    return failure("store_unavailable", error);
  }
}

type ProductLine = { readonly productId?: string | null };

// With several lines only the app could say which one it means.
function onlyProductIdOf(lines: readonly ProductLine[] | undefined) {
  const productId = lines?.length === 1 ? lines[0]?.productId : undefined;
  return productId ? ({ ok: true, productId } as const) : failure("google_product_id_mismatch");
}

/** The product a token stands for, whether it is a one-time purchase or a subscription. */
export async function googleProductIdOf(
  api: GooglePlayApi,
  token: string,
): Promise<{ readonly ok: true; readonly productId: string } | StoreFailure> {
  try {
    return onlyProductIdOf((await api.getProductPurchase(token)).productLineItem);
  } catch (error) {
    const notOneTime = googleFailure(error);
    if (notOneTime.reason !== "google_purchase_unknown") return notOneTime;
  }
  try {
    return onlyProductIdOf((await api.getSubscription(token)).lineItems);
  } catch (error) {
    return googleFailure(error);
  }
}

function isConsumedLine(line: androidpublisher_v3.Schema$ProductLineItem | undefined): boolean {
  return line?.productOfferDetails?.consumptionState === "CONSUMPTION_STATE_CONSUMED";
}

export async function isConsumedAtGoogle(
  api: GooglePlayApi,
  productId: string,
  token: string,
): Promise<boolean> {
  const data = await api.getProductPurchase(token);
  return isConsumedLine(data.productLineItem?.find((line) => line.productId === productId));
}

export async function verifyGooglePurchase(
  api: GooglePlayApi,
  acceptSandbox: boolean,
  token: string,
  productId: string,
): Promise<PurchaseOutcome> {
  try {
    const data = await api.getProductPurchase(token);
    const line = data.productLineItem?.find((candidate) => candidate.productId === productId);
    if (!line?.productId) return failure("google_product_id_mismatch");
    const isTest = Boolean(data.testPurchaseContext);
    if (isTest && !acceptSandbox) return failure("sandbox_not_accepted");
    const state = data.purchaseStateContext?.purchaseState;
    if (state === "PENDING") return failure("google_purchase_pending");
    if (state !== "PURCHASED") return failure("google_not_purchased");
    // no order stands behind a redeemed promo code, for example
    const orderId = data.orderId ?? undefined;
    const purchasedAtMs = Date.parse(data.purchaseCompletionTime ?? "");
    // Google sets the completion time on every purchase that is no longer pending
    if (Number.isNaN(purchasedAtMs)) return failure("google_purchase_incomplete");
    const looked = await googlePurchaseKind(api, line.productId, token);
    if (!looked.ok) return looked;
    return {
      ok: true,
      purchase: {
        platform: "android",
        purchaseToken: token,
        productId: line.productId,
        storeKey: token,
        transactionId: orderId,
        originalTransactionId: orderId,
        environment: isTest ? "sandbox" : "production",
        accountId: data.obfuscatedExternalAccountId ?? undefined,
        purchasedAtMs,
        quantity: line.productOfferDetails?.quantity ?? 1,
        price: undefined,
        isAcknowledged: data.acknowledgementState !== ACKNOWLEDGEMENT_PENDING,
        isConsumed: isConsumedLine(line),
        purchaseKind: isTest ? "test" : looked.kind,
      },
    };
  } catch (error) {
    return googleFailure(error);
  }
}

export async function googleSubscriptionState(
  api: GooglePlayApi,
  acceptSandbox: boolean,
  token: string,
  productId: string,
  nowMs: number,
): Promise<SubscriptionOutcome> {
  try {
    const data = await api.getSubscription(token);
    const item = data.lineItems?.find((candidate) => candidate.productId === productId);
    if (item === undefined) return failure("google_product_id_mismatch");
    const expiresAtMs = Date.parse(item.expiryTime ?? "");
    if (Number.isNaN(expiresAtMs)) return failure("google_not_a_subscription");
    const isTest = Boolean(data.testPurchase);
    if (isTest && !acceptSandbox) return failure("sandbox_not_accepted");
    const startedAtMs = Date.parse(data.startTime ?? "");
    // A pending subscription has no order yet.
    // deprecated by Google and gone from the library's types, but still answered
    const legacyOrderId =
      "latestOrderId" in data && typeof data.latestOrderId === "string"
        ? data.latestOrderId
        : undefined;
    const orderId = item.latestSuccessfulOrderId ?? legacyOrderId;
    const accessExpiresAtMs = googleSubscriptionAccessExpiresAtMs(
      data.subscriptionState,
      expiresAtMs,
      nowMs,
    );
    const revokedAtMs = googleSubscriptionRevokedAtMs(data.subscriptionState, expiresAtMs, nowMs);
    return {
      ok: true,
      subscription: {
        platform: "android",
        purchaseToken: token,
        productId,
        storeKey: token,
        transactionId: orderId,
        originalTransactionId: orderId,
        environment: isTest ? "sandbox" : "production",
        accountId: data.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? undefined,
        purchasedAtMs: Number.isNaN(startedAtMs) ? null : startedAtMs,
        expiresAtMs: accessExpiresAtMs,
        revokedAtMs,
        isActive: isSubscriptionActive(revokedAtMs, accessExpiresAtMs, nowMs),
        isAcknowledged: data.acknowledgementState !== ACKNOWLEDGEMENT_PENDING,
        purchaseKind: isTest ? "test" : "regular",
      },
    };
  } catch (error) {
    return googleFailure(error);
  }
}

export async function recheckGooglePurchase(
  api: GooglePlayApi,
  acceptSandbox: boolean,
  ref: StoredPurchaseRef,
  nowMs: number,
): Promise<RecheckOutcome> {
  try {
    const data = await api.getProductPurchase(ref.storeKey);
    if (data.testPurchaseContext && !acceptSandbox) return failure("sandbox_not_accepted");
    const isPurchased = data.purchaseStateContext?.purchaseState === "PURCHASED";
    return {
      ok: true,
      revokedAtMs: isPurchased ? null : nowMs,
      isAcknowledged: data.acknowledgementState !== ACKNOWLEDGEMENT_PENDING,
    };
  } catch (error) {
    return googleFailure(error);
  }
}

export type GoogleVoidedPurchase = {
  readonly purchaseToken: string | undefined;
  readonly orderId: string | undefined;
  readonly voidedAtMs: number | undefined;
};

/**
 * Purchases Google has voided since then; Google rejects a start older than 30 days.
 * Throws on an API error, so that a broken service account does not look like "nothing voided".
 */
export async function googleVoidedPurchases(
  api: GooglePlayApi,
  sinceMs: number,
): Promise<GoogleVoidedPurchase[]> {
  const voided: GoogleVoidedPurchase[] = [];
  let page: string | undefined;
  do {
    const data = await api.listVoidedPurchases(String(sinceMs), page);
    for (const entry of data.voidedPurchases ?? []) {
      voided.push({
        purchaseToken: entry.purchaseToken ?? undefined,
        orderId: entry.orderId ?? undefined,
        voidedAtMs: entry.voidedTimeMillis ? Number(entry.voidedTimeMillis) : undefined,
      });
    }
    page = data.tokenPagination?.nextPageToken ?? undefined;
  } while (page !== undefined);
  return voided;
}
