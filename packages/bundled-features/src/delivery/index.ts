export { sanitizePdfAttachmentFileName } from "../shared/index.ts";
export { type AbsencePeriod, isAbsenceActive } from "./absence.ts";
export { hashUnsubscribeAddress } from "./address-opt-out.ts";
export {
  DELIVERY_ENVELOPE_DATA_KEYS,
  type EmailAttachmentRef,
  emailAttachmentRefSchema,
  type FileAttachmentRef,
  fileAttachmentRefSchema,
  type InlineAttachmentRef,
  inlineAttachmentRefSchema,
  MAX_EMAIL_ATTACHMENTS,
  MAX_RENDERED_PDF_VARIABLES_BYTES,
  type RenderedPdfAttachmentRef,
  renderedPdfAttachmentRefSchema,
  toAttachmentRef,
  withoutDeliveryEnvelopeKeys,
} from "./attachment-ref.ts";
export { createDeliveryAttemptLogFactory } from "./attempt-log-factory.ts";
export { isProviderFeedbackFailure } from "./attempt-log-projection.ts";
export {
  type AttemptLogRetentionOptions,
  DEFAULT_ATTEMPT_LOG_RETENTION_DAYS,
  runAttemptLogRetention,
} from "./attempt-log-retention.ts";
export {
  buildChannelContext,
  createEmailAttachmentReader,
  createTemplateMailRenderer,
  isPlatformNotification,
  withSystemDbFor,
} from "./channel-context.ts";
export {
  type ChatWebhookChannelOptions,
  type ChatWebhookFeatureSpec,
  chatMessageText,
  createChatWebhookChannel,
  registerChatWebhookChannel,
  resolveChatWebhookTarget,
  toChannelResult,
} from "./chat-webhook-channel.ts";
export {
  type ChatSendFailureCode,
  type ChatSendResult,
  type ChatWebhookRequest,
  type ChatWebhookResponse,
  type ChatWebhookTarget,
  chatConnectionNameSchema,
  chatWebhookUrlSchema,
  checkChatWebhookTarget,
  DEFAULT_CHAT_TIMEOUT_MS,
  postChatWebhook,
  truncateChars,
} from "./chat-webhook-sender.ts";
export { zoneOfTenant } from "./collected-mail-schedule.ts";
export type { DeliveryStatusValue } from "./constants.ts";
export {
  DEFAULT_PROOF_KEEP_DAYS,
  DELIVERY_ADDRESS_UNSUBSCRIBED_EVENT,
  DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT,
  DELIVERY_ATTEMPT_EVENT,
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_CHANNEL_EXTENSION,
  DELIVERY_FEATURE,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  DELIVERY_LOG_SCREEN_ID,
  DELIVERY_PLATFORM_MAIL_EXTENSION,
  DELIVERY_UNSUBSCRIBE_PATH,
  DeliveryErrors,
  DeliveryHandlers,
  DeliveryJobs,
  DeliveryQueries,
  DeliveryStatus,
  EMAIL_CHANNEL_NAME,
} from "./constants.ts";
export { selectPoliciesForMembers } from "./db/queries/policies.ts";
export type { RateLimitConfig } from "./delivery-rate-limit.ts";
export { collectChannels, createDeliveryService } from "./delivery-service.ts";
export type { DeliveryServiceOptions } from "./delivery-service-options.ts";
export {
  BROADCAST_SUBJECT_PREFIX,
  recordWithdrawal,
  wasWithdrawn,
} from "./delivery-withdrawal.ts";
export type { FeedbackOutcome } from "./events.ts";
export { createDeliveryFeature } from "./feature.ts";
export {
  type UnsubscribeAddressPayload,
  unsubscribeAddressPayloadSchema,
} from "./handlers/unsubscribe-address.write.ts";
export { isDeliveryChannelStopped, type KillSwitchResolver } from "./kill-switch.ts";
export { SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY } from "./mail-footer-note.ts";
export { catalogEntryOf } from "./notification-catalog.ts";
export type { NotificationLinkFor } from "./notification-link.ts";
export type { NotificationSubjectFor } from "./notification-subject.ts";
export { currentNotificationType } from "./notification-type-aliases.ts";
export { createDeliveryNotifyFactory } from "./notify-factory.ts";
export type { DeliveryFeatureOptions, UnsubscribePageOptions } from "./options.ts";
export {
  DELIVERY_TENANT_DESTROY_ARCHIVE_REASON,
  notificationPolicyTenantDestroyHook,
} from "./policy-tenant-destroy.ts";
export { openProofContent } from "./proofs.ts";
export { resolveDefaultForRoles } from "./role-default.ts";
export { mergeSender, SenderConfigKeys, tenantSenderFor } from "./sender-settings.ts";
export { SENDER_TEST_MAIL_EN } from "./sender-test-strings.ts";
export {
  buildSystemChannelContext,
  type SystemChannelContextDeps,
  type SystemChannelContextOptions,
} from "./system-channel-context.ts";
export {
  deliveryAbsenceEntity,
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  deliveryHoldEntity,
  deliveryHoldsTable,
  deliveryProofsTable,
  deliveryQuietHoursEntity,
  deliveryQuietHoursTable,
  deliveryWithdrawalsTable,
  notificationAddressBlockEntity,
  notificationAddressBlocksTable,
  notificationAddressOptOutEntity,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPolicyEntity,
  notificationPreferenceEntity,
  notificationPreferencesTable,
} from "./tables.ts";
export { loadTenantNames } from "./tenant-names.ts";
export { zoneOrUtc } from "./tenant-zone.ts";
export { type CreateDeliveryTestContextOptions, createDeliveryTestContext } from "./testing.ts";
export {
  type AttachmentOrigin,
  type ChannelContext,
  ChannelDeferredError,
  type ChannelMessage,
  type ChannelResult,
  type DeliveryChannel,
  type DeliveryChannelMode,
  type DeliveryChannelPlugin,
  type DeliveryLogEntry,
  type DeliveryService,
  isDeliveryChannelPlugin,
  type RenderedMessage,
} from "./types.ts";
export {
  createUnsubscribePageChromeReader,
  createUnsubscribeRoutes,
  renderUnsubscribeResultPage,
  type UnsubscribePageChromeReader,
  type UnsubscribeResultPage,
} from "./unsubscribe.ts";
export type { UnsubscribeLinkConfig } from "./unsubscribe-link.ts";
export { UNSUBSCRIBE_PAGE_EN } from "./unsubscribe-page-strings.ts";
export {
  type AddressUnsubscribeTokenPayload,
  DELIVERY_UNSUBSCRIBE_ONE_CLICK_HEADER_VALUE,
  signAddressUnsubscribeToken,
  signUnsubscribeToken,
  type UnsubscribeRouteOptions,
  type UnsubscribeTokenPayload,
} from "./unsubscribe-tokens.ts";
export { PROOF_PRINT_ACTION } from "./web/proof-names.ts";
