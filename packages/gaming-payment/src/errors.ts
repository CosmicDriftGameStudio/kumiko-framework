import { APIException, VerificationException } from "@apple/app-store-server-library";
import type { FailureStatus, StoreFailure, StoreFailureReason } from "./types.ts";

export type StoreErrorDetails = {
  readonly errorClass: string;
  readonly status?: number | undefined;
  readonly apiError?: number | undefined;
};

export function httpStatusOf(error: unknown): number | undefined {
  if (error instanceof APIException) return error.httpStatusCode;
  if (typeof error !== "object" || error === null) return undefined;
  if ("status" in error && typeof error.status === "number") return error.status;
  if ("code" in error && typeof error.code === "number") return error.code;
  return undefined;
}

export function describeStoreError(error: unknown): StoreErrorDetails {
  return {
    errorClass: error instanceof Error ? error.constructor.name : typeof error,
    status: error instanceof VerificationException ? error.status : httpStatusOf(error),
    apiError:
      error instanceof APIException && typeof error.apiError === "number"
        ? error.apiError
        : undefined,
  };
}

/** One line for the operator: which store refused, with its status and its own words. */
export function storeRefusal(store: string, error: unknown): Error {
  // Apple's exception carries no message
  const words =
    error instanceof APIException
      ? [error.apiError, error.errorMessage]
      : [error instanceof Error ? error.message : String(error)];
  // no cause: a store client's error carries the request with its credentials
  return new Error(`${store}: ${[httpStatusOf(error), ...words].filter(Boolean).join(" ")}`);
}

// Only "refused" may reach a buyer as final. Anything a retry or the operator can change is "later".
const FAILURE_STATUS: Readonly<Record<StoreFailureReason, FailureStatus>> = {
  store_not_configured: "later",
  store_unavailable: "later",
  apple_status_missing: "later",
  google_purchase_incomplete: "later",
  google_purchase_pending: "waiting",
  sandbox_not_accepted: "refused",
  apple_verification_failed: "refused",
  apple_bundle_id_mismatch: "refused",
  apple_product_id_mismatch: "refused",
  apple_not_a_one_time_purchase: "refused",
  apple_not_a_subscription: "refused",
  apple_revoked: "refused",
  apple_transaction_unknown: "refused",
  google_purchase_unknown: "refused",
  google_not_purchased: "refused",
  google_product_id_mismatch: "refused",
  google_not_a_subscription: "refused",
};

export function failure(reason: StoreFailureReason, error?: unknown): StoreFailure {
  const failed = { ok: false, status: FAILURE_STATUS[reason], reason } as const;
  return error === undefined ? failed : { ...failed, error: describeStoreError(error) };
}
