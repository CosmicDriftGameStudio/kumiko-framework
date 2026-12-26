// English copy of the proof page: what a delivery said and what became of it.

type LocalizedString = { readonly en: string };

export const DELIVERY_PROOF_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:delivery-proof-detail.title": { en: "Proof of delivery" },
  "delivery.proof.back": { en: "Back to the list" },
  "delivery.proof.result.bounced": { en: "The mail came back" },
  "delivery.proof.result.notSent": { en: "The mail was not sent" },
  "delivery.proof.result.sent": { en: "The mail was sent and has not come back so far" },
  "delivery.proof.result.waiting": { en: "The mail is waiting to be sent" },
  "delivery.proof.subline": { en: "Email to {name}, {when}" },
  "delivery.proof.section.send": { en: "Delivery proof" },
  "delivery.proof.section.known": { en: "What we know" },
  "delivery.proof.field.tenant": { en: "Workspace" },
  "delivery.proof.field.kind": { en: "Kind of message" },
  "delivery.proof.field.address": { en: "Address" },
  "delivery.proof.field.when": { en: "Date and time" },
  "delivery.proof.field.asOf": { en: "Information as of" },
  "delivery.proof.field.onBehalf": { en: "Substitution" },
  "delivery.proof.field.subject": { en: "Concerns" },
  "delivery.proof.subject": { en: "{subject}" },
  "delivery.proof.field.stepSent": { en: "Sent" },
  "delivery.proof.field.stepAccepted": { en: "Accepted by the mail service" },
  "delivery.proof.field.stepBounced": { en: "Came back" },
  "delivery.proof.field.read": { en: "Read" },
  "delivery.proof.field.nextStep": { en: "What to do next" },
  "delivery.proof.field.text": { en: "Text of the mail" },
  "delivery.proof.field.keep": { en: "Kept" },
  "delivery.proof.accepted.yes": { en: "Yes. That does not yet mean it is in the inbox." },
  "delivery.proof.unknown": { en: "We do not know" },
  "delivery.proof.sent.yes": { en: "Yes" },
  "delivery.proof.sent.waiting": { en: "Not yet, it is waiting to be sent" },
  "delivery.proof.sent.failed": { en: "No, sending failed: {reason}" },
  "delivery.proof.sent.skipped": { en: "No, it was not sent: {reason}" },
  "delivery.proof.sent.skipped.address_blocked": {
    en: "No. The address was already blocked because earlier mails came back.",
  },
  "delivery.proof.sent.skipped.blocked_address_daily_limit": {
    en: "No. The address was blocked because earlier mails came back, and the daily limit for such addresses was reached.",
  },
  "delivery.proof.bounced.yes": { en: "Yes: {reason}" },
  "delivery.proof.bounced.no": { en: "No, not so far" },
  "delivery.proof.notRead": { en: "We do not know whether the mail was read." },
  "delivery.proof.keep.until": {
    en: "Nobody can change this entry in the app. The entry and its text are kept until {date}; if the person deletes their account, the text disappears earlier.",
  },
  "delivery.proof.keep.none": { en: "The text of this kind of message is not kept." },
  "delivery.proof.keep.deleted": {
    en: "The text was deleted with the account. Kind, time and result remain.",
  },
  "delivery.proof.keep.expired": {
    en: "The text is no longer kept. Kind, time and result remain.",
  },
  "delivery.proof.keep.missing": {
    en: "The text was not kept for this message. Kind, time and result remain.",
  },
  "delivery.proof.keep.locked": { en: "The text is kept but cannot be opened right now." },
  "delivery.proof.keep.notSent": { en: "The mail did not go out, so there is no text." },
  "delivery.proof.keep.waiting": { en: "The text is saved as soon as the mail goes out." },
  "delivery.proof.keep.untilNotSent": {
    en: "The mail did not go out. This is the text of the attempt. Nobody can change this entry in the app. The entry and its text are kept until {date}; if the person deletes their account, the text disappears earlier.",
  },
  "delivery.proof.next.bounced": {
    en: "Look at the address. Another address or the post is the next step. This page sends nothing again.",
  },
  "delivery.proof.next.spam": {
    en: "The recipient marked this mail as spam. Ask them to take it out of the spam folder, or reach them another way.",
  },
  "delivery.proof.next.blocked": {
    en: "Next step: another address or the post. The block can be looked at under “Blocked addresses”. This page sends nothing again.",
  },
  "delivery.proof.viewAddress": { en: "View the address" },
  "delivery.proof.print": { en: "Print" },
  "delivery.log.onBehalf": { en: "Substitute for {name}" },
  "delivery.log.onBehalfUnknown": { en: "Substitute for a person" },
  "delivery.log.col.note": { en: "Note" },
  "delivery.log.subject": { en: "Concerns: {subject}" },
  "delivery.log.facet.result": { en: "Result" },
  "delivery.log.facet.notArrived": { en: "Not arrived" },
  "delivery.log.facet.when": { en: "Time" },
  "delivery.log.search": { en: "Person or kind" },
  "delivery.log.openProof": { en: "Open details" },
};
