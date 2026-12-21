import { handlerTitleKey } from "@cosmicdrift/kumiko-framework/engine";
import { DeliveryHandlers } from "./web/public-names.ts";

type LocalizedString = { readonly en: string };

// English copy of the sender settings, the test mail and the per-role team defaults.
export const DELIVERY_SENDER_I18N: Readonly<Record<string, LocalizedString>> = {
  "delivery.errors.unknownRole": { en: "This role does not exist in the team" },
  "delivery.errors.tooManyRecipients": {
    en: "Too many recipients to search by name. Please choose a period first.",
  },
  "delivery.errors.senderTestNoAddress": {
    en: "There is no email address for this account, so no test mail can go out",
  },
  "delivery.errors.senderTestFailed": { en: "The test mail could not be sent" },
  "delivery.sender.intro": {
    en: "Your mails arrive under this name, and replies come back to the address below. The sender address itself stays the same. Login and security mails still come under the name of the app. Nothing changes until you save.",
  },
  "delivery.sender.field.senderName": { en: "Sender name" },
  "delivery.sender.field.replyTo": { en: "Replies go to" },
  "delivery.sender.help.senderName": {
    en: "Shown in front of the sender address, for example the name of your company. Leave empty to keep the name of the app. No address in the name.",
  },
  "delivery.sender.help.replyTo": {
    en: "Whoever replies reaches this address. Leave empty and replies go to the sender address.",
  },
  "delivery.sender.preview.title": { en: "What recipients see" },
  "delivery.sender.preview.empty": {
    en: "Without an entry, mails arrive under the name of the app and replies go to the sender address.",
  },
  "delivery.sender.test.label": { en: "Test mail" },
  "delivery.sender.test.description": {
    en: "Sends one mail to your own address only. Save first: the button works on what is saved.",
  },
  "delivery.sender.test.button": { en: "Test mail to me" },
  "delivery.sender.test.sent": {
    en: "Sent to your address. Nothing there? Check your spam folder too.",
  },
  "delivery.sender.test.sentReply": {
    en: "Sent to your address. Reply to it: the reply has to arrive at {value}. Nothing there? Check your spam folder too.",
  },
  "delivery.sender.error.tooLong": { en: "This is too long" },
  "delivery.sender.error.controlCharacter": {
    en: "One line only, without line breaks or invisible characters",
  },
  "delivery.sender.error.containsAddress": { en: "The name must not contain an address or an @" },
  "delivery.sender.error.invalidAddress": { en: "This is not a valid email address" },
  "screen:sender-settings.title": { en: "Sender" },
  "delivery:nav.sender": { en: "Sender" },
  [handlerTitleKey(DeliveryHandlers.sendSenderTest)]: { en: "Send a test mail to myself" },
  "delivery.team.appliesTo": { en: "Applies to" },
  "delivery.team.appliesToAll": { en: "Everyone" },
  "delivery.team.appliesToRole": { en: "{role} ({count})" },
  "delivery.team.roleLikeAll": { en: "Same as for everyone. People affected: {count}" },
  "delivery.team.introRole": {
    en: "This is how notifications are preset for the role {role}. New team members with this role start with it. Anyone with several roles gets the stronger setting.",
  },
  "delivery.team.roleOwn": { en: "Own default for this role. People affected: {count}" },
  "delivery.team.lockedForAll": { en: "Fixed for everyone, so this role cannot go below it." },
  "delivery.team.resetToAll": { en: "Same as for everyone" },
  "delivery.team.resetToAllDone": {
    en: "“{role}” gets the default for everyone again. People affected: {count}",
  },
  "delivery.team.savedRole": {
    en: "Saved. This is now the default for the {count} people with the role “{role}”, as long as they have not chosen themselves.",
  },
  "delivery.team.savedRoleLocked": {
    en: "Saved. For the {count} people with the role “{role}”, “{category}” now arrives by email as “{mode}”, and nobody can choose less.",
  },
};
