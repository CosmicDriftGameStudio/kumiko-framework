import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  type AppleApi,
  type AppleContext,
  type AppleVerifier,
  appleEnvironmentOf,
  appleEnvironmentsOf,
  appleSubscriptionState,
  createAppleContext,
  decodeTransaction,
  recheckApplePurchase,
  verifyApplePurchase,
  verifyAppleSubscription,
} from "./apple.ts";
import {
  type AppleNotificationOutcome,
  appleNotificationHistory,
  readAppleNotification,
} from "./apple-notifications.ts";
import { catalogProductOf, type ProductCatalog, type ProductKind } from "./catalog.ts";
import {
  describeStoreError,
  failure,
  httpStatusOf,
  type StoreErrorDetails,
  storeRefusal,
} from "./errors.ts";
import {
  type GooglePlayApi,
  googlePlayApi,
  googleProductIdOf,
  googleSubscriptionState,
  googleVoidedPurchases,
  isConsumedAtGoogle,
  recheckGooglePurchase,
  verifyGooglePurchase,
} from "./google.ts";
import { assertStoreSettings, once, type StartSetting, type StoreSettings } from "./settings.ts";
import type {
  FailureStatus,
  RecheckOutcome,
  StoredPurchaseRef,
  StoreEnvironment,
  StoreFailureReason,
  StorePlatform,
  SubscriptionOutcome,
  VerifiedOneTimePurchase,
  VerifiedSubscription,
} from "./types.ts";

export type SentPurchase = {
  readonly platform: StorePlatform;
  /** Apple: the signed transaction (JWS). Google: the purchase token. */
  readonly token: string;
  /** The store's answer names the product; a sent one must agree with it. */
  readonly productId?: string | undefined;
};

type NamedPurchase = SentPurchase & { readonly productId: string };

/** A verified purchase of a catalog product. `isPaid` is false for test, promo and rewarded ones. */
export type RedeemedPurchase = { readonly isPaid: boolean } & (
  | (VerifiedOneTimePurchase & { readonly kind: "consumable" | "durable" })
  | (VerifiedSubscription & { readonly kind: "subscription"; readonly quantity: 1 })
);

/** What the game did with the goods; only "credited" confirms the purchase to the store. */
export type CreditResult = "credited" | "held-by-other-account" | "refused";

/** Books the goods; resolves only once they are committed, as the store is told right after. */
export type Credit = (purchase: RedeemedPurchase) => Promise<CreditResult>;

/** What to do with a purchase the signed-in account sends, by whose the store says it is. */
export type CreditBy<C> = {
  /** The store says this account bought it. */
  readonly own: C;
  /** No account on the purchase, as with purchases made before the app sent one. */
  readonly unbound: C;
  /**
   * For a durable product or subscription that another account bought or holds, as after a
   * reinstall with a new account. Without it that purchase is refused. It lets one payment reach
   * several accounts; consumables never get here.
   */
  readonly other?: C | undefined;
  /**
   * For a consumable another account bought, so that a paid one nobody booked yet is not lost.
   * Book it like any new purchase, once per `storeKey`, never shared as `other` may; answer
   * "held-by-other-account" when it is booked already. Without it that purchase is refused, as is
   * one the store says is consumed already.
   */
  readonly otherConsumable?: C | undefined;
};

export type RefusalReason =
  | StoreFailureReason
  | "unknown_product"
  | "quantity_not_allowed"
  | "other_account"
  | "other_tenant"
  | "not_active"
  | "credit_refused";

export type RedeemOutcome<Purchase = RedeemedPurchase> =
  | {
      readonly status: "credited";
      /**
       * "unbound": bought without an account id, so the store cannot say whose it is. "other":
       * booked by `credit.other` or `credit.otherConsumable` although another account bought or holds it.
       */
      readonly binding: "own" | "unbound" | "other";
      readonly purchase: Purchase;
      /** False: Google was not told yet. Redeem again, or Google pays the money back. */
      readonly isSettled: boolean;
    }
  | {
      readonly status: FailureStatus;
      readonly reason: RefusalReason | "credit_failed";
    };

export type RedeemRequest = {
  /** The signed-in user; the app hands this id to the store when buying. */
  readonly user: Pick<SessionUser, "id" | "tenantId">;
  readonly nowMs: number;
  readonly credit: CreditBy<Credit>;
};

/** Replaces the calls to the stores, for tests. */
export type StoreClients = {
  readonly appleVerifier?: ((environment: StoreEnvironment) => AppleVerifier) | undefined;
  readonly appleApi?: ((environment: StoreEnvironment) => AppleApi) | undefined;
  readonly google?: GooglePlayApi | undefined;
};

// Refusals of everyday use (a restored refund, a cancelled payment, a lapsed subscription, a test
// purchase) and the two that are logged where they are found. Any other one may be a paying player.
const QUIET_REFUSALS: ReadonlySet<RefusalReason> = new Set<RefusalReason>([
  "sandbox_not_accepted",
  "apple_revoked",
  "google_not_purchased",
  "not_active",
  "unknown_product",
  "quantity_not_allowed",
]);

export type PaymentLog = Pick<ReturnType<typeof createFallbackLogger>, "warn" | "error">;

export type StoreEngineOptions = {
  /** A function is read at the server's start, so that importing the app needs no environment. */
  readonly settings: StartSetting<StoreSettings>;
  /**
   * Receipts are unique per tenant, so booking in several would pay one purchase out once in each:
   * redeeming refuses every other tenant.
   */
  readonly tenantId: TenantId;
  readonly catalog: ProductCatalog;
  readonly clients?: StoreClients | undefined;
  readonly log?: PaymentLog | undefined;
};

function googleClientOf(
  { google }: StoreSettings,
  clients: StoreClients,
): GooglePlayApi | undefined {
  if (clients.google) return clients.google;
  if (!google?.serviceAccountJson) return undefined;
  return googlePlayApi(google.packageName, google.serviceAccountJson);
}

type Verified =
  | { readonly ok: true; readonly purchase: RedeemedPurchase }
  | {
      readonly ok: false;
      readonly status: FailureStatus;
      readonly reason: RefusalReason;
      readonly error?: StoreErrorDetails | undefined;
      /** Read from the receipt when the sender named none. */
      readonly productId?: string | undefined;
    };

export type StoreEngine = ReturnType<typeof createStoreEngine>;

export function createStoreEngine(options: StoreEngineOptions) {
  const { tenantId, catalog, clients = {} } = options;
  const log = options.log ?? createFallbackLogger("gaming-payment");
  const stores = once(() => {
    const settings = typeof options.settings === "function" ? options.settings() : options.settings;
    assertStoreSettings(settings);
    const apple =
      settings.apple &&
      createAppleContext(settings.apple, settings.acceptSandbox, {
        verifier: clients.appleVerifier,
        api: clients.appleApi,
      });
    const google = googleClientOf(settings, clients);
    return {
      acceptSandbox: settings.acceptSandbox,
      apple,
      google,
      googlePackageName: settings.google?.packageName,
    };
  });
  if (typeof options.settings !== "function") stores();

  async function atStore<T>(
    platform: StorePlatform,
    ios: (apple: AppleContext) => Promise<T>,
    android: (google: GooglePlayApi, acceptSandbox: boolean) => Promise<T>,
  ) {
    const { apple, google, acceptSandbox } = stores();
    if (platform === "ios") return apple ? ios(apple) : failure("store_not_configured");
    return google ? android(google, acceptSandbox) : failure("store_not_configured");
  }

  const verifyOneTime = ({ platform, token, productId }: NamedPurchase, kind: ProductKind) =>
    atStore(
      platform,
      (apple) => verifyApplePurchase(apple, token, productId, kind),
      (google, acceptSandbox) => verifyGooglePurchase(google, acceptSandbox, token, productId),
    );

  const verifySubscription = (
    { platform, token, productId }: NamedPurchase,
    nowMs: number,
  ): Promise<SubscriptionOutcome> =>
    atStore(
      platform,
      (apple) => verifyAppleSubscription(apple, token, productId, nowMs),
      (google, acceptSandbox) =>
        googleSubscriptionState(google, acceptSandbox, token, productId, nowMs),
    );

  // A genuine purchase nobody listed means money was taken for nothing: that has to be seen.
  async function refuseUnknownProduct(sent: NamedPurchase, nowMs: number): Promise<Verified> {
    const oneTime = await verifyOneTime(sent, "consumable");
    if (!oneTime.ok && oneTime.reason !== "apple_not_a_one_time_purchase") {
      const subscription = await verifySubscription(sent, nowMs);
      // Google knows a subscription's token only as a subscription, so that answer is the telling one.
      if (!subscription.ok) {
        return oneTime.reason === "google_purchase_unknown" ? subscription : oneTime;
      }
    }
    log.error("A store purchase of a product that is missing in the catalog was not credited", {
      platform: sent.platform,
      productId: sent.productId,
    });
    return { ok: false, status: "refused", reason: "unknown_product" };
  }

  const productIdOf = ({ platform, token }: SentPurchase) =>
    atStore(
      platform,
      async (apple) => {
        const decoded = await decodeTransaction(apple, token);
        return decoded.ok
          ? ({ ok: true, productId: decoded.transaction.productId } as const)
          : decoded;
      },
      (google) => googleProductIdOf(google, token),
    );

  async function verify(reported: SentPurchase, nowMs: number): Promise<Verified> {
    let { productId } = reported;
    if (!productId) {
      const found = await productIdOf(reported);
      if (!found.ok) return found;
      productId = found.productId;
    }
    const sent = { ...reported, productId };
    const product = catalogProductOf(catalog, sent.productId);
    if (!product) return refuseUnknownProduct(sent, nowMs);

    if (product.kind === "subscription") {
      const found = await verifySubscription(sent, nowMs);
      if (!found.ok) return { ...found, productId };
      const { subscription } = found;
      if (!subscription.isActive) {
        // Pending, paused and held subscriptions have their expiry clamped to now; they can resume.
        const canResume =
          subscription.revokedAtMs === null &&
          (subscription.purchasedAtMs === null || subscription.expiresAtMs >= nowMs);
        return { ok: false, status: canResume ? "waiting" : "refused", reason: "not_active" };
      }
      return {
        ok: true,
        purchase: {
          ...subscription,
          kind: "subscription",
          quantity: 1,
          isPaid: subscription.purchaseKind === "regular",
        },
      };
    }

    const found = await verifyOneTime(sent, product.kind);
    if (!found.ok) return { ...found, productId };
    const { purchase } = found;
    const allowsQuantity = product.kind === "consumable" && product.multiQuantity === true;
    if (purchase.quantity > 1 && !allowsQuantity) {
      log.error("A store purchase with a quantity the catalog does not allow was not credited", {
        platform: purchase.platform,
        productId: purchase.productId,
        quantity: purchase.quantity,
        transactionId: purchase.transactionId,
      });
      return { ok: false, status: "refused", reason: "quantity_not_allowed" };
    }
    return {
      ok: true,
      purchase: { ...purchase, kind: product.kind, isPaid: purchase.purchaseKind === "regular" },
    };
  }

  // Apple purchases are finished by the app alone.
  async function settle(purchase: RedeemedPurchase): Promise<boolean> {
    const { google } = stores();
    if (purchase.platform !== "android" || !google) return true;
    const { productId, purchaseToken } = purchase;
    if (purchase.kind === "consumable" && purchase.isConsumed) return true;
    try {
      if (purchase.kind === "consumable") await google.consumeProduct(productId, purchaseToken);
      else if (purchase.isAcknowledged) return true;
      else if (purchase.kind === "durable") {
        await google.acknowledgeProduct(productId, purchaseToken);
      } else await google.acknowledgeSubscription(productId, purchaseToken);
      return true;
    } catch (error) {
      // a parallel redeem of the same purchase may have consumed it first
      const isConsumedMeanwhile =
        purchase.kind === "consumable" &&
        (await isConsumedAtGoogle(google, productId, purchaseToken).catch(() => false));
      if (isConsumedMeanwhile) return true;
      log.error("Google Play did not take the confirmation of a credited purchase", {
        productId,
        error: describeStoreError(error),
      });
      return false;
    }
  }

  async function verifyLogged(sent: SentPurchase, nowMs: number): Promise<Verified> {
    const verified = await verify(sent, nowMs);
    if (!verified.ok && verified.reason === "store_not_configured") {
      log.error("A purchase cannot be checked: the store is not configured", {
        platform: sent.platform,
      });
    } else if (
      !verified.ok &&
      verified.status === "refused" &&
      !QUIET_REFUSALS.has(verified.reason)
    ) {
      log.error("The store did not confirm a purchase, nothing was credited", {
        platform: sent.platform,
        productId: verified.productId ?? sent.productId,
        reason: verified.reason,
        error: verified.error,
      });
    }
    return verified;
  }

  async function creditAndSettle(
    purchase: RedeemedPurchase,
    binding: "own" | "unbound" | "other",
    credit: Credit,
    other?: Credit,
  ): Promise<RedeemOutcome> {
    let booked = binding;
    let result: CreditResult;
    try {
      result = await credit(purchase);
      if (result === "held-by-other-account" && other && purchase.kind !== "consumable") {
        booked = "other";
        result = await other(purchase);
      }
    } catch (error) {
      log.error("Could not credit a paid purchase", {
        productId: purchase.productId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { status: "later", reason: "credit_failed" };
    }
    if (result !== "credited") {
      return {
        status: "refused",
        reason: result === "refused" ? "credit_refused" : "other_account",
      };
    }
    return { status: "credited", binding: booked, purchase, isSettled: await settle(purchase) };
  }

  const isRefusedSandbox = (ref: StoredPurchaseRef) =>
    ref.environment === "sandbox" && !stores().acceptSandbox;

  return {
    checkStartSettings() {
      const { apple, google } = stores();
      if (!apple) log.warn("App Store purchases are off: settings.apple is not set");
      else if (!apple.api) {
        log.warn("App Store subscriptions and refund rechecks are off: apple.api is not set");
      }
      if (!google) {
        log.warn("Google Play purchases are off: settings.google.serviceAccountJson is not set");
      }
    },
    get googlePackageName() {
      return stores().googlePackageName;
    },
    /** Verifies, has the game credit, then confirms to the store. The only way to confirm. */
    async redeem(
      sent: SentPurchase,
      { user, nowMs, credit }: RedeemRequest,
    ): Promise<RedeemOutcome> {
      const accountId = user.id;
      if (!accountId) throw new Error("redeem needs the signed-in account id");
      if (user.tenantId !== tenantId) return { status: "refused", reason: "other_tenant" };
      const verified = await verifyLogged(sent, nowMs);
      if (!verified.ok) return { status: verified.status, reason: verified.reason };
      const { purchase } = verified;
      const boundTo = purchase.accountId;
      // Apple writes the account id back in lower case.
      if (boundTo && boundTo.toLowerCase() !== accountId.toLowerCase()) {
        // A consumed one was handed out: another account must not get it again.
        const choice =
          purchase.kind !== "consumable"
            ? credit.other
            : purchase.isConsumed
              ? undefined
              : credit.otherConsumable;
        return choice
          ? creditAndSettle(purchase, "other", choice)
          : { status: "refused", reason: "other_account" };
      }
      const binding = boundTo ? "own" : "unbound";
      return creditAndSettle(purchase, binding, credit[binding], credit.other);
    },
    /** For a purchase the store reports by itself; `purchase.accountId` undefined: it names nobody. */
    async redeemReported(
      sent: SentPurchase,
      { nowMs, credit }: { readonly nowMs: number; readonly credit: Credit },
    ): Promise<RedeemOutcome> {
      const verified = await verifyLogged(sent, nowMs);
      if (!verified.ok) return { status: verified.status, reason: verified.reason };
      const { purchase } = verified;
      return creditAndSettle(purchase, purchase.accountId ? "own" : "unbound", credit);
    },
    async recheckPurchase(ref: StoredPurchaseRef, nowMs: number): Promise<RecheckOutcome> {
      if (isRefusedSandbox(ref)) return failure("sandbox_not_accepted");
      return atStore<RecheckOutcome>(
        ref.platform,
        (apple) => recheckApplePurchase(apple, ref),
        (google, acceptSandbox) => recheckGooglePurchase(google, acceptSandbox, ref, nowMs),
      );
    },
    async recheckSubscription(ref: StoredPurchaseRef, nowMs: number): Promise<SubscriptionOutcome> {
      if (isRefusedSandbox(ref)) return failure("sandbox_not_accepted");
      return atStore<SubscriptionOutcome>(
        ref.platform,
        (apple) => appleSubscriptionState(apple, ref.storeKey, ref.environment, nowMs),
        (google, acceptSandbox) =>
          googleSubscriptionState(google, acceptSandbox, ref.storeKey, ref.productId, nowMs),
      );
    },
    /** The product behind a stored purchase, for a report that names none. */
    productIdOf,
    async readAppleNotification(signedPayload: string): Promise<AppleNotificationOutcome> {
      const { apple } = stores();
      return apple ? readAppleNotification(apple, signedPayload) : failure("store_not_configured");
    },
    /** One per accepted environment; undefined without Apple API credentials. */
    get appleNotificationHistories() {
      const { apple } = stores();
      const api = apple?.api;
      if (!api) return undefined;
      const { acceptSandbox } = apple;
      return appleEnvironmentsOf(apple).map(
        (environment) => async (sinceMs: number, nowMs: number) => {
          try {
            return await appleNotificationHistory(api(environment), sinceMs, nowMs);
          } catch (error) {
            // Apple's production refuses the key of every app that has never been released
            if (environment === "production" && acceptSandbox && httpStatusOf(error) === 401) {
              log.warn("Apple Production: 401, expected only before the app is released");
              return [];
            }
            throw storeRefusal(`Apple ${appleEnvironmentOf(environment)}`, error);
          }
        },
      );
    },
    /** undefined without Google credentials */
    get googleVoidedPurchases() {
      const { google } = stores();
      return (
        google &&
        ((sinceMs: number) =>
          googleVoidedPurchases(google, sinceMs).catch((error: unknown) => {
            throw storeRefusal("Google Play", error);
          }))
      );
    },
  };
}
