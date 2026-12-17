import {
  DELIVERY_FAILURE_CODES,
  DELIVERY_SKIP_REASONS,
  type DeliveryFailureCode,
  type DeliverySkipReason,
  handlerFieldLabelKey,
  handlerTitleKey,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  DeliveryStatus,
  type DeliveryStatusValue,
  DeliveryHandlers as H,
} from "./web/public-names.ts";

type LocalizedString = { readonly en: string };

// Typed over the code vocabularies, so a new code without a label fails to compile.
const ERROR_LABELS = {
  timeout: "Timed out",
  network_error: "Network error",
  redirect_blocked: "Redirect blocked",
  host_not_allowed: "Host not allowed",
  missing_credentials: "Missing credentials",
  invalid_address: "Invalid address",
  unexpected_response: "Unexpected provider response",
  render_failed: "Rendering failed",
  send_failed: "Sending failed",
  channel_error: "Channel error",
  channel_disabled: "Channel disabled",
  preference_disabled: "Disabled in preferences",
  rate_limited: "Rate limited",
  channel_not_allowed: "Channel not provided for this message",
  expired: "Expired before it could be delivered",
  not_a_member: "Person is no longer a member",
  recipient_deleted: "Person was deleted",
  no_address: "No address",
  unsubscribed: "Unsubscribed",
  duplicate_idempotency_key: "Duplicate request",
} as const satisfies Record<DeliveryFailureCode | DeliverySkipReason, string>;

const STATUS_LABELS = {
  queued: "Queued",
  sent: "Sent",
  failed: "Failed",
  skipped: "Skipped",
} as const satisfies Record<DeliveryStatusValue, string>;

function labelKeys(
  prefix: string,
  codes: readonly string[],
  labels: Readonly<Record<string, string>>,
): Record<string, LocalizedString> {
  return Object.fromEntries(
    codes.map((code) => [`${prefix}.${code}`, { en: labels[code] ?? code }]),
  );
}

export const DELIVERY_I18N: Readonly<Record<string, LocalizedString>> = {
  [handlerTitleKey(H.setPreference)]: { en: "Set notification preference" },
  [handlerFieldLabelKey(H.setPreference, "notificationType")]: { en: "Notification type" },
  [handlerFieldLabelKey(H.setPreference, "channel")]: { en: "Channel" },
  [handlerFieldLabelKey(H.setPreference, "enabled")]: { en: "Enabled" },
  "screen:delivery-log.title": { en: "Delivery log" },
  "delivery:nav.deliveryLog": { en: "Delivery" },
  "delivery.log.col.createdAt": { en: "Time" },
  "delivery.log.col.tenantId": { en: "Tenant" },
  "delivery.log.col.type": { en: "Type" },
  "delivery.log.col.channel": { en: "Channel" },
  "delivery.log.col.recipient": { en: "Recipient" },
  "delivery.log.col.status": { en: "Status" },
  "delivery.log.col.error": { en: "Error" },
  ...labelKeys("delivery.status", Object.values(DeliveryStatus), STATUS_LABELS),
  ...labelKeys(
    "delivery.error",
    [...DELIVERY_FAILURE_CODES, ...DELIVERY_SKIP_REASONS],
    ERROR_LABELS,
  ),
  "delivery.status.sentUnconfirmed": { en: "Sent (unconfirmed)" },
  "delivery.error.http": { en: "HTTP {status}" },
};
