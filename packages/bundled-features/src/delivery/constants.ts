import type { NotifyPriority } from "@cosmicdrift/kumiko-framework/engine";
import { QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { DELIVERY_FEATURE, DeliveryJobNames } from "./web/public-names.ts";

// Extension-point name for delivery-channel plugins (channel-email,
// channel-in-app, channel-slack, ...).
export const DELIVERY_CHANNEL_EXTENSION = "deliveryChannel" as const;
// entity = a notification type the operator sends itself, so it wears the operator's look without a catalog entry.
export const DELIVERY_PLATFORM_MAIL_EXTENSION = "deliveryPlatformMail" as const;

// ctx.services.extensions key under which the boot hands the emergency-stop resolver to the send job,
// so a message that waited before the stop is still stopped.
export const DELIVERY_KILL_SWITCH_EXTENSION_KEY = "deliveryKillSwitch" as const;

export const EMAIL_CHANNEL_NAME = "email" as const;

// Mail header that carries the attempt id, so a provider's bounce report finds its attempt.
export const DELIVERY_ATTEMPT_HEADER = "X-Kumiko-Attempt" as const;

// Every attempt is an event of this stream; the delivery log is its projection and listens to it.
export const DELIVERY_ATTEMPT_AGGREGATE_TYPE = "deliveryAttempt" as const;

export {
  DELIVERY_ADDRESS_LOOKED_UP_EVENT,
  DELIVERY_ADDRESS_UNSUBSCRIBED_EVENT,
  DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT,
  DELIVERY_ATTEMPT_EVENT,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  DELIVERY_CHANNEL_CELL_COMPONENT,
  DELIVERY_ERROR_CELL_COMPONENT,
  DELIVERY_FEATURE,
  DELIVERY_LOG_SCREEN_ID,
  DELIVERY_RESUBSCRIBE_PATH,
  DELIVERY_STATUS_CELL_COMPONENT,
  DELIVERY_TIME_CELL_COMPONENT,
  DELIVERY_TYPE_CELL_COMPONENT,
  DELIVERY_UNSUBSCRIBE_PATH,
  DeliveryErrors,
  DeliveryHandlers,
  DeliveryJobNames,
  DeliveryQueries,
  DeliveryScreens,
  DeliveryStatus,
  type DeliveryStatusValue,
} from "./web/public-names.ts";

// Single source for claim (delivery-service) and terminal-failure release (jobs).
export function deliveryIdempotencyRedisKey(tenantId: string, key: string): string {
  return `delivery:idem:${tenantId}:${key}`;
}

// notify() priority → BullMQ job priority. Lower number = processed first; all
// > 0 so prioritised delivery jobs never mix with BullMQ's "0 = unprioritised
// FIFO" bucket. critical jobs jump ahead of normal/low in the worker queue.
export const deliveryPriorityRank: Record<NotifyPriority, number> = {
  critical: 1,
  normal: 2,
  low: 3,
};

// How long the text and log line of a mail with `proof` stay when the catalog entry gives no keepDays.
// 1096 and not 3 * 365: most three-year spans contain a leap day, so 1095 days would end a day early.
export const DEFAULT_PROOF_KEEP_DAYS = 1096;

// Local wall-clock hours of the tenant at which waiting notifications go out together.
export const DEFAULT_COLLECTED_MAIL_HOURS: readonly number[] = [9, 15];

export const COLLECTED_MAIL_NOTIFICATION_NAME = "collected-mail" as const;
// The one mail that carries several waiting notices; never itself collected and not in the settings masks.
export const COLLECTED_MAIL_NOTIFICATION = qn(
  DELIVERY_FEATURE,
  QnTypes.notify,
  COLLECTED_MAIL_NOTIFICATION_NAME,
);

// The test mail of the sender screen: goes to the person who asks and shows the sender it tests.
export const SENDER_TEST_NOTIFICATION = qn(DELIVERY_FEATURE, QnTypes.notify, "sender-test");

export const DeliveryJobs = {
  render: qn(DELIVERY_FEATURE, QnTypes.job, DeliveryJobNames.render),
  send: qn(DELIVERY_FEATURE, QnTypes.job, DeliveryJobNames.send),
  collectedMailWake: qn(DELIVERY_FEATURE, QnTypes.job, DeliveryJobNames.collectedMailWake),
} as const;
