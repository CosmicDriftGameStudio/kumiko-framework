import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";

// The pages behind a mailed unsubscribe link speak the mail's language, so their texts live in
// the mail translations: English here, other languages in the locale packages.
// The reason line and links in the mail footer share this registry: the harvest lists one source.
export const UNSUBSCRIBE_PAGE_EN = {
  "mail.footerNote.reasonImmediate":
    'You get this email because you set "{topic}" to arrive right away.',
  "mail.footerNote.reasonUrgentDespiteCollected":
    'You get this email right away because it is urgent. Everything else about "{topic}" arrives combined.',
  "mail.footerNote.reasonCollected":
    "You get this email because notifications for you arrive together at fixed times of the day. In the app, every notification still shows up right away.",
  "mail.footerNote.reasonSubstitute": "You get this email because you are covering for {name}.",
  "mail.footerNote.reasonSubstituteNoName":
    "You get this email because you are covering for someone.",
  "mail.collected.subjectOne": "1 new notification in {workspace}",
  "mail.collected.subjectMany": "{count} new notifications in {workspace}",
  "mail.collected.introOne":
    "1 new notification in {workspace}. What you have already read or what is done is left out.",
  "mail.collected.introMany":
    "{count} new notifications in {workspace}. What you have already read or what is done is left out.",
  "mail.collected.arrived": "Arrived {time}",
  "mail.collected.open": "Open",
  "mail.collected.moreOne": "1 more notification is waiting in the app.",
  "mail.collected.moreMany": "{count} more notifications are waiting in the app.",
  "mail.footerNote.reasonWhenUnread":
    'You get this email because you did not open the notice in the app for {minutes} minutes. It belongs to "{topic}".',
  "mail.footerNote.reasonDefault":
    'You get this email because "{topic}" is set to arrive by email.',
  "mail.footerNote.reasonLocked":
    'You get this email because your workspace set that "{topic}" arrives by email. Ask someone with admin rights if you do not want this.',
  "mail.footerNote.reasonLockedWhenUnread":
    'You get this email because you did not open the notice in the app for {minutes} minutes. Your workspace set that "{topic}" then arrives by email. Ask someone with admin rights if you do not want this.',
  "mail.footerNote.settingsLink": "Change notification settings",
  "mail.footerNote.openInApp": "Open in the app",
  "mail.footerNote.workspace": "This email comes from {workspace}.",
  "mail.footerNote.settingsLinkLocked": "View notification settings",
  "mail.footerNote.topicLink": "Stop {topic} by email",

  "mail.unsubscribe.confirmTitle": "Unsubscribe",
  "mail.unsubscribe.confirmQuestion": "Unsubscribe from these emails?",
  "mail.unsubscribe.confirmButton": "Unsubscribe",
  "mail.unsubscribe.doneTitle": "Unsubscribed",
  "mail.unsubscribe.doneMessage": "You have been unsubscribed.",
  "mail.unsubscribe.undoButton": "Undo",
  "mail.unsubscribe.undoHint": "Unsubscribed by mistake? You can undo it within the next hour.",
  "mail.unsubscribe.topicTitle": "Stop {topic} by email?",
  "mail.unsubscribe.topicButton": "Stop by email",
  "mail.unsubscribe.keepButton": "Keep it",
  "mail.unsubscribe.keptTitle": "Nothing changes",
  "mail.unsubscribe.keptMessage": "You changed nothing. The emails keep coming as before.",
  "mail.unsubscribe.topicDoneTitle": "Done. {topic} no longer comes by email.",
  "mail.unsubscribe.topicDoneElsewhereTitle": "Saved. {topic} keeps coming from this workspace.",
  "mail.unsubscribe.undoButtonImmediate": "Switch back on",
  "mail.unsubscribe.undoButtonWhenUnread": "Switch back on as before: only if unread",
  "mail.unsubscribe.undoButtonPrevious": "Switch back on as before",
  "mail.unsubscribe.resubscribedTitle": "Subscribed again",
  "mail.unsubscribe.resubscribedMessage": "You have been subscribed again.",
  "mail.unsubscribe.failed": "That did not work. Please try again later.",
  "mail.unsubscribe.failedTitle": "Something went wrong",
  "mail.unsubscribe.resubscribeLimitReached": "This address cannot be subscribed again here.",
  "mail.unsubscribe.scopeWorks": "You will no longer get these emails.",
  "mail.unsubscribe.scopeWorksDone": "These emails no longer come.",
  "mail.unsubscribe.scopeWorksElsewhere": "From your other workspaces you will no longer get them.",
  "mail.unsubscribe.scopeWorksElsewhereDone": "From your other workspaces they no longer come.",
  "mail.unsubscribe.scopeMixedElsewhere":
    "In some of your other workspaces you will no longer get them; in others they keep coming because that was set there for everyone.",
  "mail.unsubscribe.scopeMixedElsewhereDone":
    "In some of your other workspaces they no longer come; in others they keep coming because that was set there for everyone.",
  "mail.unsubscribe.scopeRestAppPhone": "In the app and on your phone everything stays as before.",
  "mail.unsubscribe.scopeRestApp": "In the app everything stays as before.",
  "mail.unsubscribe.scopeRestPhone": "On your phone everything stays as before.",
  "mail.unsubscribe.scopeLocked":
    "In another workspace these emails keep coming. That was set there for everyone.",
  "mail.unsubscribe.scopeLockedHere":
    "From this workspace these emails keep coming. That was set here for everyone.",
  "mail.unsubscribe.scopeAddress":
    "Applies to {address}. You can switch it on again at any time in your settings.",
  "mail.unsubscribe.lockedTitle": "These emails keep coming",
  "mail.unsubscribe.lockedMessage":
    "Nothing was changed. These emails cannot be switched off here.",
  "mail.unsubscribe.alwaysOnMessage":
    "Nothing was changed. These emails protect your account, so they cannot be switched off.",
  "mail.unsubscribe.invalidTitle": "Link no longer valid",
  "mail.unsubscribe.invalidMessage":
    "This link is invalid or has expired. Please use the unsubscribe link in a more recent email.",
} as const;

registerMailTranslations("en", UNSUBSCRIBE_PAGE_EN);
