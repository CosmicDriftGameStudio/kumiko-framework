// String-only delivery QNs and screen ids — safe for client bundles.

export const DELIVERY_FEATURE = "delivery" as const;

export const DeliveryHandlers = {
  setPreference: "delivery:write:set-preference",
  setQuietHours: "delivery:write:set-quiet-hours",
  setPolicy: "delivery:write:set-policy",
  applyMemberPreference: "delivery:write:apply-member-preference",
  unsubscribeAddress: "delivery:write:unsubscribe-address",
  unsubscribeUser: "delivery:write:unsubscribe-user",
  resubscribeAddress: "delivery:write:resubscribe-address",
  resubscribeUser: "delivery:write:resubscribe-user",
  recordMailFeedback: "delivery:write:record-mail-feedback",
  applyAttemptFeedback: "delivery:write:apply-attempt-feedback",
  liftAddressBlock: "delivery:write:lift-address-block",
  lookUpAddress: "delivery:write:look-up-address",
  holdDelivery: "delivery:write:hold-delivery",
  releaseHold: "delivery:write:release-hold",
  withdraw: "delivery:write:withdraw",
  createAbsence: "delivery:write:create-absence",
  endAbsence: "delivery:write:end-absence",
  sendSenderTest: "delivery:write:send-sender-test",
} as const;

// Stable path: links signed against it keep working. The unsubscribe route is
// mounted at this exact path via `extraRoutes: [...createUnsubscribeRoutes(...)]`.
export const DELIVERY_UNSUBSCRIBE_PATH = "/api/delivery/unsubscribe" as const;

// Mounted alongside the unsubscribe route by the same
// `createUnsubscribeRoutes(...)` call — same token, same verify() path, the
// undo direction. Token is taken from the JSON/form body only, never the
// query, so a mail-client link prefetcher can't accidentally resubscribe
// someone.
export const DELIVERY_RESUBSCRIBE_PATH = "/api/delivery/resubscribe" as const;

export const DeliveryQueries = {
  log: "delivery:query:log",
  preferences: "delivery:query:preferences",
  attemptsByKeys: "delivery:query:attempts-by-keys",
  optedInUserIds: "delivery:query:opted-in-user-ids",
  unsubscribePageChrome: "delivery:query:unsubscribe-page-chrome",
  unsubscribePageLinks: "delivery:query:unsubscribe-page-links",
  notificationSettings: "delivery:query:notification-settings",
  teamNotificationSettings: "delivery:query:team-notification-settings",
  unsubscribePlan: "delivery:query:unsubscribe-plan",
  addressBlocks: "delivery:query:address-blocks",
  holds: "delivery:query:holds",
  addressHistory: "delivery:query:address-history",
  holdOptions: "delivery:query:hold-options",
  absences: "delivery:query:absences",
  absenceOptions: "delivery:query:absence-options",
  absenceDefaults: "delivery:query:absence-defaults",
} as const;

export const DELIVERY_LOG_SCREEN_ID = "delivery-log" as const;
export const DeliveryScreens = {
  log: DELIVERY_LOG_SCREEN_ID,
  lookUpAddress: "delivery-address-search",
  addressHistory: "delivery-address-history",
  blockedAddresses: "delivery-blocked-addresses",
  holds: "delivery-holds",
  holdForm: "delivery-hold-form",
  absences: "delivery-absences",
  absenceForm: "delivery-absence-form",
} as const;
export const NOTIFICATION_SETTINGS_SCREEN_ID = "notification-settings" as const;
export const TEAM_NOTIFICATION_SETTINGS_SCREEN_ID = "team-notification-settings" as const;

// Channel names the settings screens draw; a catalog category may offer more.
export const DeliveryChannels = { email: "email", push: "push" } as const;

// Client column-renderer registered for the delivery-log screen's status
// column — see `screen.columns[].renderer.react.__component` in feature.ts
// and `deliveryClient()`'s `columnRenderers` map.
export const DELIVERY_STATUS_CELL_COMPONENT = "DeliveryStatusCell" as const;
export const DELIVERY_TYPE_CELL_COMPONENT = "DeliveryTypeCell" as const;
export const DELIVERY_CHANNEL_CELL_COMPONENT = "DeliveryChannelCell" as const;
export const DELIVERY_TIME_CELL_COMPONENT = "DeliveryTimeCell" as const;
export const DELIVERY_ERROR_CELL_COMPONENT = "DeliveryErrorCell" as const;

export const DeliveryErrors = {
  noRecipient: "delivery_no_recipient",
  channelFailed: "delivery_channel_failed",
  // removeAddressOptOut refuses to delete the opt-out row at the last
  // available id generation, so an address can always still unsubscribe
  // (see MAX_ADDRESS_OPT_OUT_GENERATIONS in address-opt-out.ts).
  resubscribeLimitReached: "resubscribe_limit_reached",
  // setPreference refusals for notifications with a catalog entry
  unknownCategory: "unknown_category",
  securityNotAdjustable: "security_not_adjustable",
  inAppNoticeStays: "in_app_notice_stays",
  modeOrEnabled: "mode_or_enabled",
  whenUnreadNotPossible: "when_unread_not_possible",
  collectedNotPossible: "collected_not_possible",
  lockedByPolicy: "locked_by_policy",
  tenantIdsNeedAllMemberships: "tenant_ids_need_all_memberships",
  policyKindNotAllowed: "policy_kind_not_allowed",
  policyChannelNotAllowed: "policy_channel_not_allowed",
  addressSearchNeedsKey: "address_search_needs_key",
  holdNeedsScope: "hold_needs_scope",
  holdNotFound: "hold_not_found",
  holdAlreadyReleased: "hold_already_released",
  absenceNotMember: "absence_not_member",
  absenceSamePerson: "absence_same_person",
  absenceEndBeforeStart: "absence_end_before_start",
  absenceInPast: "absence_in_past",
  absenceOverlap: "absence_overlap",
  absenceOnlyOwn: "absence_only_own",
  absenceNotFound: "absence_not_found",
  absenceAlreadyEnded: "absence_already_ended",
  unknownRole: "unknown_role",
  tooManyRecipients: "too_many_recipients",
  senderTestNoAddress: "sender_test_no_address",
  senderTestFailed: "sender_test_failed",
} as const;

export const DeliveryStatus = {
  queued: "queued",
  sent: "sent",
  failed: "failed",
  skipped: "skipped",
} as const;

export type DeliveryStatusValue = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export const DELIVERY_ATTEMPT_EVENT = "delivery:event:attempt" as const;

export const DELIVERY_ATTEMPT_FEEDBACK_EVENT = "delivery:event:attempt-feedback" as const;

export const DELIVERY_ADDRESS_LOOKED_UP_EVENT = "delivery:event:address-looked-up" as const;

export const DELIVERY_ADDRESS_UNSUBSCRIBED_EVENT = "delivery:event:address-unsubscribed" as const;

export const DeliveryJobNames = {
  render: "render",
  send: "send",
  attemptLogRetention: "attempt-log-retention",
  collectedMail: "collected-mail",
  collectedMailWake: "collected-mail-wake",
} as const;

// Clears recipientAddress on an attempt row after its recipient was forgotten.
export const DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT =
  "delivery:event:attempt-address-erased" as const;
