// English copy of the proof page, harvested like en-catalog-delivery-admin.

export const deliveryProofEnCatalog: Readonly<Record<string, string>> = {
  "screen:delivery-proof-detail.title": "Proof of delivery",
  "delivery.proof.subline": "Email to {name}, {when}",
  "delivery.proof.section.send": "Delivery proof",
  "delivery.proof.section.known": "What we know",
  "delivery.proof.field.tenant": "Workspace",
  "delivery.proof.field.kind": "Kind of message",
  "delivery.proof.field.address": "Address",
  "delivery.proof.field.when": "Date and time",
  "delivery.proof.field.asOf": "Information as of",
  "delivery.proof.field.onBehalf": "Substitution",
  "delivery.proof.field.subject": "Concerns",
  "delivery.proof.subject": "{subject}",
  "delivery.proof.field.stepSent": "Sent",
  "delivery.proof.field.stepAccepted": "Accepted by the mail service",
  "delivery.proof.field.stepBounced": "Came back",
  "delivery.proof.field.read": "Read",
  "delivery.proof.field.nextStep": "What to do next",
  "delivery.proof.field.text": "Text of the mail",
  "delivery.proof.field.keep": "Kept",
  "delivery.proof.accepted.yes": "Yes. That does not yet mean it is in the inbox.",
  "delivery.proof.unknown": "We do not know",
  "delivery.proof.sent.yes": "Yes",
  "delivery.proof.sent.waiting": "Not yet, it is waiting to be sent",
  "delivery.proof.sent.failed": "No, sending failed: {reason}",
  "delivery.proof.sent.skipped": "No, it was not sent: {reason}",
  "delivery.proof.sent.skipped.address_blocked":
    "No. The address was already blocked because earlier mails came back.",
  "delivery.proof.sent.skipped.blocked_address_daily_limit":
    "No. The address was blocked because earlier mails came back, and the daily limit for such addresses was reached.",
  "delivery.proof.bounced.yes": "Yes: {reason}",
  "delivery.proof.bounced.no": "No, not so far",
  "delivery.proof.notRead": "We do not know whether the mail was read.",
  "delivery.proof.keep.until":
    "Nobody can change this entry in the app. The entry and its text are kept until {date}; if the person deletes their account, the text disappears earlier.",
  "delivery.proof.keep.none": "The text of this kind of message is not kept.",
  "delivery.proof.keep.deleted":
    "The text was deleted with the account. Kind, time and result remain.",
  "delivery.proof.keep.expired": "The text is no longer kept. Kind, time and result remain.",
  "delivery.proof.keep.missing":
    "The text was not kept for this message. Kind, time and result remain.",
  "delivery.proof.keep.locked": "The text is kept but cannot be opened right now.",
  "delivery.proof.keep.notSent": "The mail did not go out, so there is no text.",
  "delivery.proof.keep.waiting": "The text is saved as soon as the mail goes out.",
  "delivery.proof.keep.untilNotSent":
    "The mail did not go out. This is the text of the attempt. Nobody can change this entry in the app. The entry and its text are kept until {date}; if the person deletes their account, the text disappears earlier.",
  "delivery.proof.next.bounced":
    "Look at the address. Another address or the post is the next step. This page sends nothing again.",
  "delivery.proof.next.spam":
    "The recipient marked this mail as spam. Ask them to take it out of the spam folder, or reach them another way.",
  "delivery.proof.next.blocked":
    "Next step: another address or the post. The block can be looked at under “Blocked addresses”. This page sends nothing again.",
  "delivery.proof.viewAddress": "View the address",
  "delivery.proof.print": "Print",
  "delivery.log.onBehalf": "Substitute for {name}",
  "delivery.log.onBehalfUnknown": "Substitute for a person",
  "delivery.log.col.note": "Note",
  "delivery.log.subject": "Concerns: {subject}",
  "delivery.log.facet.result": "Result",
  "delivery.log.facet.notArrived": "Not arrived",
  "delivery.log.facet.when": "Time",
  "delivery.log.search": "Person or kind",
  "delivery.log.openProof": "Open details",
};
