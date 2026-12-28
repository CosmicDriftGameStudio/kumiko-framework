import { NotificationTypeV2 } from "@apple/app-store-server-library";
import {
  type AppleApi,
  type AppleContext,
  type AppleTransaction,
  appleTransactionOf,
  decodeApple,
} from "./apple.ts";
import { failure } from "./errors.ts";
import type { StoreFailure } from "./types.ts";

type NotificationMeta = {
  readonly notificationType: string;
  readonly signedAtMs: number | undefined;
};

export type AppleNotification = NotificationMeta &
  (
    | {
        readonly kind: "refunded" | "revoked" | "refund_reversed";
        readonly transaction: AppleTransaction;
      }
    | {
        readonly kind: "one_time_charge";
        readonly transaction: AppleTransaction;
        readonly signedTransaction: string;
      }
    | { readonly kind: "other"; readonly transaction: AppleTransaction | undefined }
  );

export type AppleNotificationOutcome =
  { readonly ok: true; readonly notification: AppleNotification } | StoreFailure;

const REFUND_KINDS: ReadonlyMap<string, "refunded" | "revoked" | "refund_reversed"> = new Map([
  [NotificationTypeV2.REFUND, "refunded"],
  [NotificationTypeV2.REVOKE, "revoked"],
  [NotificationTypeV2.REFUND_REVERSED, "refund_reversed"],
]);

/** Verifies and decodes an App Store Server Notification (v2). Triggers nothing. */
export async function readAppleNotification(
  context: AppleContext,
  signedPayload: string,
): Promise<AppleNotificationOutcome> {
  const decoded = await decodeApple(context, (verifier) =>
    verifier.verifyAndDecodeNotification(signedPayload),
  );
  if (!decoded.ok) return decoded;
  const { notificationType = "", signedDate, data } = decoded.value;

  let transaction: AppleTransaction | undefined;
  const signed = data?.signedTransactionInfo;
  if (signed) {
    const inner = await decodeApple(context, (verifier) =>
      verifier.verifyAndDecodeTransaction(signed),
    );
    if (!inner.ok) return inner;
    if (inner.value.bundleId !== context.bundleId) return failure("apple_bundle_id_mismatch");
    transaction = appleTransactionOf(inner.value, inner.environment);
  }

  const meta = { notificationType, signedAtMs: signedDate };
  const kind = REFUND_KINDS.get(notificationType);
  if (notificationType === NotificationTypeV2.ONE_TIME_CHARGE && signed && transaction) {
    return {
      ok: true,
      notification: { ...meta, kind: "one_time_charge", transaction, signedTransaction: signed },
    };
  }
  if (!kind) return { ok: true, notification: { ...meta, kind: "other", transaction } };
  if (!transaction) return failure("apple_verification_failed");
  return { ok: true, notification: { ...meta, kind, transaction } };
}

/** Signed payloads of the notifications of the api's environment that Apple has sent since then, oldest first. */
export async function appleNotificationHistory(
  api: AppleApi,
  sinceMs: number,
  nowMs: number,
): Promise<string[]> {
  const range = { startDate: sinceMs, endDate: nowMs };
  const payloads: string[] = [];
  let page: string | null = null;
  do {
    const answer: Awaited<ReturnType<AppleApi["getNotificationHistory"]>> =
      await api.getNotificationHistory(page, range);
    for (const { signedPayload } of answer.notificationHistory ?? []) {
      if (signedPayload) payloads.push(signedPayload);
    }
    page = answer.hasMore ? (answer.paginationToken ?? null) : null;
  } while (page !== null);
  return payloads;
}
