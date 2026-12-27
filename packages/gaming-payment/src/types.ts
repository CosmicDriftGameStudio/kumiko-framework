import type { StoreErrorDetails } from "./errors.ts";

export type StorePlatform = "ios" | "android";
export type StoreEnvironment = "production" | "sandbox";

export type StoreFailureReason =
  | "store_not_configured"
  | "store_unavailable"
  | "sandbox_not_accepted"
  | "apple_verification_failed"
  | "apple_bundle_id_mismatch"
  | "apple_product_id_mismatch"
  | "apple_not_a_one_time_purchase"
  | "apple_not_a_subscription"
  | "apple_revoked"
  | "apple_status_missing"
  | "apple_transaction_unknown"
  | "google_purchase_unknown"
  | "google_purchase_pending"
  | "google_not_purchased"
  | "google_purchase_incomplete"
  | "google_product_id_mismatch"
  | "google_not_a_subscription";

/** "later": try again. "waiting": the payment is still open. "refused": this purchase will not work. */
export type FailureStatus = "later" | "waiting" | "refused";

export type StoreFailure = {
  readonly ok: false;
  readonly status: FailureStatus;
  readonly reason: StoreFailureReason;
  /** Safe to log: class and status codes, never tokens or keys. */
  readonly error?: StoreErrorDetails | undefined;
};

/**
 * `transactionId` is Apple's transaction id or Google's order id, never a token.
 * `originalTransactionId` is stable across Apple renewals and restores; Google: the order id.
 */
export type StoreHandle =
  | {
      readonly platform: "ios";
      readonly transactionId: string;
      readonly originalTransactionId: string;
    }
  | {
      readonly platform: "android";
      /** Google's handle for rechecking, acknowledging and consuming. */
      readonly purchaseToken: string;
      /** undefined when Google names no order */
      readonly transactionId: string | undefined;
      readonly originalTransactionId: string | undefined;
    };

export type StoreTransaction = {
  readonly productId: string;
  /**
   * The key to record this purchase under, unique across accounts per platform; the `storeKey` of a
   * `StoredPurchaseRef`. Apple consumables: transaction id; durable products and subscriptions:
   * original transaction id, so a restored copy has the same key. Google: the purchase token.
   */
  readonly storeKey: string;
  readonly environment: StoreEnvironment;
  /** Apple `appAccountToken` (lowercased), Google `obfuscatedAccountId`. */
  readonly accountId: string | undefined;
};

export type StorePrice = { readonly milliunits: number; readonly currency: string };

/** "regular" is a paid purchase; for every other kind nothing was paid. */
export type StorePurchaseKind = "regular" | "test" | "promo" | "rewarded";

export type VerifiedOneTimePurchase = StoreTransaction &
  StoreHandle & {
    readonly purchasedAtMs: number;
    readonly quantity: number;
    /** Only Apple's signed transaction names a price. */
    readonly price: StorePrice | undefined;
    readonly isAcknowledged: boolean;
    /** Google consumables only: already used up, so there is nothing left to confirm. */
    readonly isConsumed: boolean;
    readonly purchaseKind: StorePurchaseKind;
  };

export type VerifiedSubscription = StoreTransaction &
  StoreHandle & {
    /** null while Google has not started a pending subscription. */
    readonly purchasedAtMs: number | null;
    readonly expiresAtMs: number;
    readonly revokedAtMs: number | null;
    /** As of the `nowMs` of the call: not revoked and access not yet expired. `ok` alone is not. */
    readonly isActive: boolean;
    readonly isAcknowledged: boolean;
    /** Google names no free trial or promo here, only test purchases. */
    readonly purchaseKind: StorePurchaseKind;
  };

export type PurchaseOutcome =
  { readonly ok: true; readonly purchase: VerifiedOneTimePurchase } | StoreFailure;

export type SubscriptionOutcome =
  { readonly ok: true; readonly subscription: VerifiedSubscription } | StoreFailure;

export type RecheckOutcome =
  | { readonly ok: true; readonly revokedAtMs: number | null; readonly isAcknowledged: boolean }
  | StoreFailure;

export type StoredPurchaseRef = {
  readonly platform: StorePlatform;
  readonly productId: string;
  /** The `storeKey` of the verified purchase. */
  readonly storeKey: string;
  readonly environment: StoreEnvironment;
};
