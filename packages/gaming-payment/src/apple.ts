import {
  APIError,
  APIException,
  AppStoreServerAPIClient,
  Environment,
  type JWSTransactionDecodedPayload,
  SignedDataVerifier,
  Status,
  VerificationException,
  VerificationStatus,
} from "@apple/app-store-server-library";
import { APPLE_ROOT_CA_G3 } from "./apple-root-ca.ts";
import type { ProductKind } from "./catalog.ts";
import { failure, httpStatusOf } from "./errors.ts";
import {
  type AppleApiCredentials,
  type AppleStoreSettings,
  appleCredentialsOf,
  assertStoreSettings,
} from "./settings.ts";
import { appleGraceAwareExpiresAtMs, isSubscriptionActive } from "./subscription.ts";
import type {
  PurchaseOutcome,
  RecheckOutcome,
  StoredPurchaseRef,
  StoreEnvironment,
  StoreFailure,
  StorePrice,
  StorePurchaseKind,
  SubscriptionOutcome,
} from "./types.ts";

export type AppleVerifier = Pick<
  SignedDataVerifier,
  "verifyAndDecodeTransaction" | "verifyAndDecodeNotification" | "verifyAndDecodeRenewalInfo"
>;

export type AppleApi = Pick<
  AppStoreServerAPIClient,
  "getTransactionInfo" | "getAllSubscriptionStatuses" | "getNotificationHistory"
>;

export type AppleContext = {
  readonly bundleId: string;
  readonly acceptSandbox: boolean;
  readonly verifier: (environment: StoreEnvironment) => AppleVerifier;
  readonly api: ((environment: StoreEnvironment) => AppleApi) | undefined;
};

export const appleEnvironmentOf = (environment: StoreEnvironment): Environment =>
  environment === "production" ? Environment.PRODUCTION : Environment.SANDBOX;

export function appleVerifierFor(
  settings: AppleStoreSettings,
  environment: StoreEnvironment,
): AppleVerifier {
  return new SignedDataVerifier(
    [APPLE_ROOT_CA_G3],
    // Online checks: certificate revocation, as Apple recommends.
    true,
    appleEnvironmentOf(environment),
    settings.bundleId,
    // Apple sends no app id in the sandbox; only production checks it.
    environment === "production" ? settings.appAppleId : undefined,
  );
}

export function appleApiFor(
  settings: AppleStoreSettings,
  credentials: AppleApiCredentials,
  environment: StoreEnvironment,
): AppleApi {
  return new AppStoreServerAPIClient(
    credentials.privateKey.replace(/\\n/g, "\n"),
    credentials.keyId,
    credentials.issuerId,
    settings.bundleId,
    appleEnvironmentOf(environment),
  );
}

// Apple's verifier caches checked certificate chains per instance.
function oncePerEnvironment<T>(
  create: (environment: StoreEnvironment) => T,
): (environment: StoreEnvironment) => T {
  const created = new Map<StoreEnvironment, T>();
  return (environment) => {
    const instance = created.get(environment) ?? create(environment);
    created.set(environment, instance);
    return instance;
  };
}

export type AppleClients = {
  readonly verifier?: AppleContext["verifier"] | undefined;
  readonly api?: AppleContext["api"];
};

/** What every Apple check needs. Build it once and keep it. */
export function createAppleContext(
  apple: AppleStoreSettings,
  acceptSandbox: boolean,
  clients: AppleClients = {},
): AppleContext {
  assertStoreSettings({ apple, acceptSandbox });
  const credentials = appleCredentialsOf(apple);
  return {
    bundleId: apple.bundleId,
    acceptSandbox,
    verifier: oncePerEnvironment(
      clients.verifier ?? ((environment) => appleVerifierFor(apple, environment)),
    ),
    api:
      clients.api ??
      (credentials && ((environment) => appleApiFor(apple, credentials, environment))),
  };
}

export type AppleDecoded<T> =
  { readonly ok: true; readonly value: T; readonly environment: StoreEnvironment } | StoreFailure;

const isFinalRejection = (error: unknown): error is VerificationException =>
  error instanceof VerificationException &&
  error.status !== VerificationStatus.RETRYABLE_VERIFICATION_FAILURE;

// Apple also answers 404 for a missing app or account and with *_RETRYABLE codes; none of those
// says that the transaction does not exist.
const UNKNOWN_TRANSACTION_ERRORS: ReadonlySet<number> = new Set([
  APIError.ORIGINAL_TRANSACTION_ID_NOT_FOUND,
  APIError.TRANSACTION_ID_NOT_FOUND,
  APIError.INVALID_TRANSACTION_ID,
]);

const isUnknownTransaction = (error: unknown): boolean =>
  error instanceof APIException &&
  typeof error.apiError === "number" &&
  UNKNOWN_TRANSACTION_ERRORS.has(error.apiError);

// Apple answered our own request, so a wrong app or environment is the operator's setting at fault,
// not the purchase.
const MISCONFIGURATION_STATUSES: ReadonlySet<VerificationStatus> = new Set([
  VerificationStatus.INVALID_APP_IDENTIFIER,
  VerificationStatus.INVALID_ENVIRONMENT,
]);

function appleFailure(error: unknown): StoreFailure {
  if (isUnknownTransaction(error)) return failure("apple_transaction_unknown", error);
  if (isFinalRejection(error) && !MISCONFIGURATION_STATUSES.has(error.status)) {
    return failure("apple_verification_failed", error);
  }
  return failure("store_unavailable", error);
}

// Production first, then the sandbox where accepted.
export const appleEnvironmentsOf = (context: AppleContext): readonly StoreEnvironment[] =>
  context.acceptSandbox ? ["production", "sandbox"] : ["production"];

export async function decodeApple<T>(
  context: AppleContext,
  decode: (verifier: AppleVerifier) => Promise<T>,
): Promise<AppleDecoded<T>> {
  const environments = appleEnvironmentsOf(context);
  let rejection: VerificationException | undefined;
  for (const environment of environments) {
    try {
      return { ok: true, value: await decode(context.verifier(environment)), environment };
    } catch (error) {
      if (!isFinalRejection(error)) return failure("store_unavailable", error);
      rejection = error;
    }
  }
  if (rejection?.status === VerificationStatus.INVALID_ENVIRONMENT && !context.acceptSandbox) {
    return failure("sandbox_not_accepted", rejection);
  }
  if (rejection?.status === VerificationStatus.INVALID_APP_IDENTIFIER) {
    return failure("apple_bundle_id_mismatch", rejection);
  }
  return failure("apple_verification_failed", rejection);
}

export type AppleTransaction = {
  readonly productId: string;
  readonly transactionId: string;
  readonly originalTransactionId: string;
  readonly environment: StoreEnvironment;
  readonly accountId: string | undefined;
  readonly purchasedAtMs: number | undefined;
  readonly expiresAtMs: number | undefined;
  readonly revokedAtMs: number | null;
  readonly quantity: number;
  readonly price: StorePrice | undefined;
  readonly purchaseKind: StorePurchaseKind;
};

// Offer codes and free trials are signed with a price of 0.
function applePurchaseKind(
  payload: JWSTransactionDecodedPayload,
  environment: StoreEnvironment,
): StorePurchaseKind {
  if (environment === "sandbox") return "test";
  return payload.price === 0 ? "promo" : "regular";
}

export function appleTransactionOf(
  payload: JWSTransactionDecodedPayload,
  environment: StoreEnvironment,
): AppleTransaction | undefined {
  const { productId, transactionId, price, currency } = payload;
  if (!productId || !transactionId) return undefined;
  return {
    productId,
    transactionId,
    originalTransactionId: payload.originalTransactionId ?? transactionId,
    environment,
    accountId: payload.appAccountToken?.toLowerCase(),
    purchasedAtMs: payload.purchaseDate,
    expiresAtMs: payload.expiresDate,
    revokedAtMs: payload.revocationDate ?? null,
    quantity: payload.quantity ?? 1,
    price: price !== undefined && currency ? { milliunits: price, currency } : undefined,
    purchaseKind: applePurchaseKind(payload, environment),
  };
}

export async function decodeTransaction(
  context: AppleContext,
  signedTransaction: string,
): Promise<{ readonly ok: true; readonly transaction: AppleTransaction } | StoreFailure> {
  const decoded = await decodeApple(context, (verifier) =>
    verifier.verifyAndDecodeTransaction(signedTransaction),
  );
  if (!decoded.ok) return decoded;
  if (decoded.value.bundleId !== context.bundleId) return failure("apple_bundle_id_mismatch");
  const transaction = appleTransactionOf(decoded.value, decoded.environment);
  return transaction ? { ok: true, transaction } : failure("apple_verification_failed");
}

// A restored copy of a durable purchase has an id of its own; the original one is the same for all.
export function appleStoreKey(
  transaction: Pick<AppleTransaction, "transactionId" | "originalTransactionId">,
  kind: ProductKind,
): string {
  return kind === "consumable" ? transaction.transactionId : transaction.originalTransactionId;
}

// A one-time purchase has no expiry; the signed transaction is the proof, no API call needed.
export async function verifyApplePurchase(
  context: AppleContext,
  token: string,
  productId: string,
  kind: ProductKind,
): Promise<PurchaseOutcome> {
  const decoded = await decodeTransaction(context, token);
  if (!decoded.ok) return decoded;
  const { expiresAtMs, revokedAtMs, purchasedAtMs, ...transaction } = decoded.transaction;
  if (transaction.productId !== productId) {
    return failure("apple_product_id_mismatch");
  }
  if (expiresAtMs !== undefined) return failure("apple_not_a_one_time_purchase");
  if (revokedAtMs !== null) return failure("apple_revoked");
  if (purchasedAtMs === undefined) return failure("apple_verification_failed");
  return {
    ok: true,
    purchase: {
      ...transaction,
      storeKey: appleStoreKey(transaction, kind),
      platform: "ios",
      purchasedAtMs,
      isAcknowledged: true,
      isConsumed: false,
    },
  };
}

// Sandbox purchases are unknown to production, and production refuses the key of an app that was
// never released (401).
const mayBeSandboxPurchase = (error: unknown): boolean =>
  isUnknownTransaction(error) || httpStatusOf(error) === 401;

// The id comes from the app and becomes part of the request path.
const APPLE_TRANSACTION_ID = /^\d{1,32}$/;

/** For an app that sends only the transaction id: asks Apple for the signed transaction first. */
export async function verifyApplePurchaseById(
  context: AppleContext,
  transactionId: string,
  productId: string,
  kind: ProductKind,
): Promise<PurchaseOutcome> {
  if (!context.api) return failure("store_not_configured");
  if (!APPLE_TRANSACTION_ID.test(transactionId)) return failure("apple_transaction_unknown");
  let miss: StoreFailure | undefined;
  for (const environment of appleEnvironmentsOf(context)) {
    try {
      const info = await context.api(environment).getTransactionInfo(transactionId);
      if (info.signedTransactionInfo === undefined) return failure("apple_status_missing");
      const outcome = await verifyApplePurchase(
        context,
        info.signedTransactionInfo,
        productId,
        kind,
      );
      // Another spelling of the id must not pass as a purchase of its own.
      if (outcome.ok && outcome.purchase.transactionId !== transactionId) {
        return failure("apple_transaction_unknown");
      }
      return outcome;
    } catch (error) {
      // After a 401 production has not looked, so a sandbox "unknown" must not settle it.
      if (miss === undefined || !isUnknownTransaction(error)) miss = appleFailure(error);
      if (!mayBeSandboxPurchase(error)) break;
    }
  }
  return miss ?? failure("apple_transaction_unknown");
}

export async function appleSubscriptionState(
  context: AppleContext,
  originalTransactionId: string,
  environment: StoreEnvironment,
  nowMs: number,
): Promise<SubscriptionOutcome> {
  if (!context.api) return failure("store_not_configured");
  try {
    const statuses = await context
      .api(environment)
      .getAllSubscriptionStatuses(originalTransactionId);
    const item = statuses.data
      ?.flatMap((group) => group.lastTransactions ?? [])
      .find((candidate) => candidate.originalTransactionId === originalTransactionId);
    if (item?.signedTransactionInfo === undefined) return failure("apple_status_missing");

    const verifier = context.verifier(environment);
    const payload = await verifier.verifyAndDecodeTransaction(item.signedTransactionInfo);
    if (payload.bundleId !== context.bundleId) return failure("apple_bundle_id_mismatch");
    const latest = appleTransactionOf(payload, environment);
    if (latest?.expiresAtMs === undefined) return failure("apple_not_a_subscription");

    const renewal =
      item.status === Status.BILLING_GRACE_PERIOD && item.signedRenewalInfo !== undefined
        ? await verifier.verifyAndDecodeRenewalInfo(item.signedRenewalInfo)
        : undefined;
    const expiresAtMs = appleGraceAwareExpiresAtMs(
      latest.expiresAtMs,
      renewal?.gracePeriodExpiresDate,
    );
    return {
      ok: true,
      subscription: {
        platform: "ios",
        productId: latest.productId,
        storeKey: originalTransactionId,
        transactionId: latest.transactionId,
        originalTransactionId,
        environment,
        accountId: latest.accountId,
        purchasedAtMs: latest.purchasedAtMs ?? null,
        expiresAtMs,
        revokedAtMs: latest.revokedAtMs,
        isActive: isSubscriptionActive(latest.revokedAtMs, expiresAtMs, nowMs),
        isAcknowledged: true,
        purchaseKind: latest.purchaseKind,
      },
    };
  } catch (error) {
    return appleFailure(error);
  }
}

// The signed token only identifies the subscription; its current state comes from Apple.
export async function verifyAppleSubscription(
  context: AppleContext,
  token: string,
  productId: string,
  nowMs: number,
): Promise<SubscriptionOutcome> {
  const decoded = await decodeTransaction(context, token);
  if (!decoded.ok) return decoded;
  const { transaction } = decoded;
  if (transaction.productId !== productId) return failure("apple_product_id_mismatch");
  if (transaction.expiresAtMs === undefined) return failure("apple_not_a_subscription");
  return appleSubscriptionState(
    context,
    transaction.originalTransactionId,
    transaction.environment,
    nowMs,
  );
}

export async function recheckApplePurchase(
  context: AppleContext,
  ref: StoredPurchaseRef,
): Promise<RecheckOutcome> {
  if (!context.api) return failure("store_not_configured");
  try {
    const info = await context.api(ref.environment).getTransactionInfo(ref.storeKey);
    if (info.signedTransactionInfo === undefined) return failure("apple_status_missing");
    const payload = await context
      .verifier(ref.environment)
      .verifyAndDecodeTransaction(info.signedTransactionInfo);
    if (payload.bundleId !== context.bundleId) return failure("apple_bundle_id_mismatch");
    return { ok: true, revokedAtMs: payload.revocationDate ?? null, isAcknowledged: true };
  } catch (error) {
    return appleFailure(error);
  }
}
