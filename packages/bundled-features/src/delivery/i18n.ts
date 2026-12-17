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
  already_read: "Already read in the app",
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
  [handlerFieldLabelKey(H.setPreference, "mode")]: { en: "Delivery" },
  [handlerFieldLabelKey(H.setPreference, "scope")]: { en: "Applies to" },
  [handlerFieldLabelKey(H.setPreference, "tenantIds")]: { en: "Only these workspaces" },
  "delivery.errors.tenantIdsNeedAllMemberships": {
    en: "A list of workspaces only works together with all workspaces",
  },
  [handlerTitleKey(H.applyMemberPreference)]: {
    en: "Apply a notification preference for a member",
  },
  [handlerFieldLabelKey(H.applyMemberPreference, "userId")]: { en: "Person" },
  [handlerFieldLabelKey(H.applyMemberPreference, "notificationType")]: { en: "Notification type" },
  [handlerFieldLabelKey(H.applyMemberPreference, "channel")]: { en: "Channel" },
  [handlerFieldLabelKey(H.applyMemberPreference, "mode")]: { en: "Delivery" },
  [handlerTitleKey(H.setPolicy)]: { en: "Set team default for a notification category" },
  [handlerFieldLabelKey(H.setPolicy, "category")]: { en: "Category" },
  [handlerFieldLabelKey(H.setPolicy, "channel")]: { en: "Channel" },
  [handlerFieldLabelKey(H.setPolicy, "mode")]: { en: "Delivery" },
  [handlerFieldLabelKey(H.setPolicy, "locked")]: { en: "Locked for everyone" },
  "delivery.errors.modeOrEnabled": { en: "Send either enabled or mode, not both and not neither" },
  "delivery.errors.whenUnreadNotPossible": {
    en: "Only if unread is possible for email on messages that also reach the app",
  },
  "delivery.errors.lockedByPolicy": {
    en: "The owner has set a lower limit for this message; you can only choose the same or more",
  },
  "delivery.errors.policyKindNotAllowed": {
    en: "A team default is only possible for notices and alarms",
  },
  "delivery.errors.policyChannelNotAllowed": { en: "A team default is only possible for email" },
  "delivery.errors.unknownCategory": { en: "This notification category does not exist" },
  "delivery.errors.securityNotAdjustable": { en: "Security messages cannot be switched off" },
  "delivery.errors.inAppNoticeStays": { en: "The entry in the app always stays for notices" },
  "delivery.errors.resubscribeLimitReached": {
    en: "This address cannot be subscribed again here",
  },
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
  "delivery.settings.introBefore": {
    en: "In the app you always see everything, at the top right at",
  },
  "delivery.settings.introAfter": {
    en: ". Here you decide what additionally comes to your phone or by email.",
  },
  "delivery.settings.introIconLabel": { en: "Notifications list" },
  "delivery.settings.scopeTitle": { en: "Applies to" },
  "delivery.settings.scopeIntroTwo": { en: "You work in two workspaces." },
  "delivery.settings.scopeIntroMany": { en: "You work in {count} workspaces." },
  "delivery.settings.scopeBoth": { en: "Both workspaces" },
  "delivery.settings.scopeAll": { en: "All {count} workspaces" },
  "delivery.settings.scopeOnly": { en: "Only {name}" },
  "delivery.settings.scopeOtherKeeps": { en: "{names} keeps its own setting." },
  "delivery.settings.scopeOthersKeep": { en: "{names} keep their own settings." },
  "delivery.settings.headingFor": { en: "Setting for {name}" },
  "delivery.settings.groupInstant": { en: "As soon as something happens" },
  "delivery.settings.groupDigest": { en: "Regularly by email" },
  "delivery.settings.columnPush": { en: "Phone, tablet" },
  "delivery.settings.columnEmail": { en: "Email" },
  "delivery.settings.cellLabel": { en: "{category}: {column}" },
  "delivery.settings.mode.immediate": { en: "Immediately" },
  "delivery.settings.mode.whenUnread": { en: "Only if unread" },
  "delivery.settings.mode.never": { en: "Never" },
  "delivery.settings.mode.on": { en: "On" },
  "delivery.settings.mode.off": { en: "Off" },
  "delivery.settings.modeHint.immediate": { en: "Every notice arrives as an email right away." },
  "delivery.settings.modeHint.whenUnread": {
    en: "If you have not opened it for {minutes} minutes.",
  },
  "delivery.settings.modeHint.neverPushOff": {
    en: "No email. Phone and tablet are off too: you only see this when you check the app.",
  },
  "delivery.settings.modeHint.neverPushOn": {
    en: "No email. You still get it on your phone and tablet.",
  },
  "delivery.settings.modeHint.locked": { en: "Locked because it is fixed." },
  "delivery.settings.modeHint.neverAppOnly": { en: "No email. You only see this in the app." },
  "delivery.settings.differs": { en: "Different" },
  "delivery.settings.differLine": { en: "{workspace}: {mode}" },
  "delivery.settings.differLineSetBy": { en: "{workspace}: {mode}, set by {person}" },
  "delivery.settings.differLineFixed": { en: "{workspace}: {mode}, fixed for everyone" },
  "delivery.settings.lockedBy": { en: "Set by {person}. Ask {person} if you do not want this." },
  "delivery.settings.lockedRemoved": {
    en: "Fixed for everyone. Ask someone with admin rights if you do not want this.",
  },
  "delivery.settings.lockedUpwards": { en: "You can choose more, but not less." },
  "delivery.settings.lockedLifted": {
    en: "If this is lifted, your own choice “{mode}” applies again.",
  },
  "delivery.settings.lockedLine": { en: "{workspace}: set by {person}" },
  "delivery.settings.lockedLineFixed": { en: "{workspace}: fixed for everyone" },
  "delivery.settings.marketingNote": { en: "Applies to your whole account." },
  "delivery.settings.alwaysTitle": { en: "Always arrives by email" },
  "delivery.settings.alwaysIntro": {
    en: "This protects your account, so it cannot be switched off.",
  },
  "delivery.settings.undo": { en: "Undo" },
  "delivery.settings.undone": { en: "Undone" },
  "delivery.settings.savedSingle": { en: "Saved" },
  "delivery.settings.savedBoth": { en: "Saved for both workspaces" },
  "delivery.settings.savedAll": { en: "Saved for all {count} workspaces" },
  "delivery.settings.savedOnly": { en: "Saved, only for {name}" },
  "delivery.settings.partialTitle": { en: "Not saved everywhere" },
  "delivery.settings.partialSaved": { en: "Saved for {names}." },
  "delivery.settings.partialLocked": { en: "{names}: fixed by the team, not changed." },
  "delivery.settings.partialFailed": { en: "{names}: could not be saved." },
  "delivery.settings.nothingSavedTitle": { en: "Nothing was saved" },
  "delivery.settings.saveFailedTitle": { en: "Could not save" },
  "delivery.settings.undoFailedTitle": { en: "Could not undo" },
  "delivery.team.intro": {
    en: "This is how notifications are preset for everyone in {workspace}. New members start with this. Whoever chose something themselves keeps it, as long as you allow changes.",
  },
  "delivery.team.columnTopic": { en: "What it is about" },
  "delivery.team.columnCanChange": { en: "Everyone may change it" },
  "delivery.team.canChangeYes": { en: "Yes" },
  "delivery.team.canChangeNo": { en: "No, not less" },
  "delivery.team.choseMoreOne": { en: "{count} of {total} has chosen more" },
  "delivery.team.choseMoreMany": { en: "{count} of {total} have chosen more" },
  "delivery.team.changedByOne": { en: "{count} of {total} has changed it themselves" },
  "delivery.team.changedByMany": { en: "{count} of {total} have changed it themselves" },
  "delivery.team.personChoice": { en: "{name} “{mode}”" },
  "delivery.team.andMore": { en: "and {count} more" },
  "delivery.team.lockedApplies": { en: "Applies to all {count}." },
  "delivery.team.keepsMode": { en: "Whoever chose “{mode}” keeps it." },
  "delivery.team.saved": {
    en: "Saved. This is the default for new members and for everyone who has not chosen themselves.",
  },
  "delivery.team.savedLocked": {
    en: "Saved. For all {count} members, “{category}” now arrives by email as “{mode}”, and nobody can choose less.",
  },
  "delivery.team.recommendTitle": {
    en: "Right now “{category}” does not arrive by email on its own",
  },
  "delivery.team.recommendBody": {
    en: "Whoever overlooks the notice in the app and on the phone gets no further message. In the app everyone always sees everything; each person sets phone and tablet themselves.",
  },
  "delivery.team.recommendAction": {
    en: "Recommendation: send “{category}” to everyone by email once it has been unread for {minutes} minutes. Nobody can switch this off then. Whoever chose “{mode}” keeps it.",
  },
  "delivery.team.recommendButton": { en: "Apply recommendation" },
  "delivery.team.resultTitle": { en: "“{category}” now arrives for everyone by email" },
  "delivery.team.resultBody": {
    en: "Whoever does not open a notice for {minutes} minutes also gets it by email. In the app everyone always sees everything; each person sets phone and tablet themselves.",
  },
  "screen:notification-settings.title": { en: "Notifications" },
  "screen:team-notification-settings.title": { en: "Notifications for the team" },
};
