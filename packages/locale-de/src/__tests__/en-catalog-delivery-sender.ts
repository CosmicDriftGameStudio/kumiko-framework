// English copy of the sender settings, the sender test mail and the per-role team defaults.

export const deliverySenderEnCatalog: Readonly<Record<string, string>> = {
  "delivery.errors.unknownRole": "This role does not exist in the team",
  "delivery.errors.tooManyRecipients":
    "Too many recipients to search by name. Please choose a period first.",
  "delivery.errors.senderTestNoAddress":
    "There is no email address for this account, so no test mail can go out",
  "delivery.errors.senderTestFailed": "The test mail could not be sent",
  "delivery.sender.intro":
    "Your mails arrive under this name, and replies come back to the address below. The sender address itself stays the same. Login and security mails still come under the name of the app. Nothing changes until you save.",
  "delivery.sender.field.senderName": "Sender name",
  "delivery.sender.field.replyTo": "Replies go to",
  "delivery.sender.help.senderName":
    "Shown in front of the sender address, for example the name of your company. Leave empty to keep the name of the app. No address in the name.",
  "delivery.sender.help.replyTo":
    "Whoever replies reaches this address. Leave empty and replies go to the sender address.",
  "delivery.sender.preview.title": "What recipients see",
  "delivery.sender.preview.empty":
    "Without an entry, mails arrive under the name of the app and replies go to the sender address.",
  "delivery.sender.test.label": "Test mail",
  "delivery.sender.test.description":
    "Sends one mail to your own address only. Save first: the button works on what is saved.",
  "delivery.sender.test.button": "Test mail to me",
  "delivery.sender.test.sent": "Sent to your address. Nothing there? Check your spam folder too.",
  "delivery.sender.test.sentReply":
    "Sent to your address. Reply to it: the reply has to arrive at {value}. Nothing there? Check your spam folder too.",
  "delivery.sender.error.tooLong": "This is too long",
  "delivery.sender.error.controlCharacter":
    "One line only, without line breaks or invisible characters",
  "delivery.sender.error.containsAddress": "The name must not contain an address or an @",
  "delivery.sender.error.invalidAddress": "This is not a valid email address",
  "screen:sender-settings.title": "Sender",
  "delivery:nav.sender": "Sender",
  "delivery:write:send-sender-test:title": "Send a test mail to myself",
  "mail.senderTest.subject": "Test email: this is how your emails arrive",
  "mail.senderTest.intro":
    "This is a test mail, sent only to you. The name in front of the address and the address that replies go to are the ones you saved for {workspace}. Nobody else got it.",
  "delivery.team.appliesTo": "Applies to",
  "delivery.team.appliesToAll": "Everyone",
  "delivery.team.appliesToRole": "{role} ({count})",
  "delivery.team.roleLikeAll": "Same as for everyone. People affected: {count}",
  "delivery.team.introRole":
    "This is how notifications are preset for the role {role}. New team members with this role start with it. Anyone with several roles gets the stronger setting.",
  "delivery.team.roleOwn": "Own default for this role. People affected: {count}",
  "delivery.team.lockedForAll": "Fixed for everyone, so this role cannot go below it.",
  "delivery.team.resetToAll": "Same as for everyone",
  "delivery.team.resetToAllDone":
    "“{role}” gets the default for everyone again. People affected: {count}",
  "delivery.team.savedRole":
    "Saved. This is now the default for the {count} people with the role “{role}”, as long as they have not chosen themselves.",
  "delivery.team.savedRoleLocked":
    "Saved. For the {count} people with the role “{role}”, “{category}” now arrives by email as “{mode}”, and nobody can choose less.",
};
