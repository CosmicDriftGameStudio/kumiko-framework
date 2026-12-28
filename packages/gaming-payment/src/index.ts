// what a game's fake App Store throws; the library is this package's dependency, not the game's
export { APIException } from "@apple/app-store-server-library";
export type { AppleApi, AppleTransaction, AppleVerifier } from "./apple.ts";
export type { AppleNotification, AppleNotificationOutcome } from "./apple-notifications.ts";
export {
  type CatalogProduct,
  defineProductCatalog,
  type ProductCatalog,
  type ProductKind,
} from "./catalog.ts";
export type { StoreErrorDetails } from "./errors.ts";
export type { GooglePlayApi, GoogleVoidedPurchase } from "./google.ts";
export type { GooglePushVerification } from "./google-push.ts";
export type {
  CreditBy,
  CreditResult,
  PaymentLog,
  RedeemedPurchase,
  RefusalReason,
  SentPurchase,
  StoreClients,
} from "./payments.ts";
export {
  APPLE_NOTIFICATIONS_PATH,
  type BookedPurchase,
  type CreditPurchase,
  createStorePurchaseServer,
  GOOGLE_NOTIFICATIONS_PATH,
  REFUND_JOB,
  type ReceiptParts,
  type Redeem,
  type RedeemHandlerDefinition,
  type RedeemOutcome,
  type RefundChange,
  type RefundedSubscription,
  type ShownPurchase,
  type StorePurchaseServer,
  type StorePurchaseServerOptions,
  type StoreWrite,
} from "./purchase-server.ts";
export type {
  AppleApiSettings,
  AppleStoreSettings,
  GoogleStoreSettings,
  StartSetting,
  StoreSettings,
} from "./settings.ts";
export {
  appleGraceAwareExpiresAtMs,
  googleSubscriptionAccessExpiresAtMs,
  googleSubscriptionRevokedAtMs,
} from "./subscription.ts";
export type {
  FailureStatus,
  RecheckOutcome,
  StoredPurchaseRef,
  StoreEnvironment,
  StoreFailure,
  StoreFailureReason,
  StoreHandle,
  StorePlatform,
  StorePrice,
  StorePurchaseKind,
  StoreTransaction,
  SubscriptionOutcome,
  VerifiedOneTimePurchase,
  VerifiedSubscription,
} from "./types.ts";
