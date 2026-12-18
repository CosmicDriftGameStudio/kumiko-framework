---
"@cosmicdrift/kumiko-bundled-features": minor
---

WhatsApp senders who hide their phone number behind a username are accepted, can be answered by user id and can be asked for their number.

<!-- kumiko-changes
feature: channel-whatsapp
type: breaking
title: WhatsApp sender and recipient may have no phone number
detail: When a WhatsApp user hides the phone number, Meta sends only a business-scoped user id (`from_user_id`, `recipient_user_id`). Such messages and statuses are now stored instead of skipped. `from` of `message-received` and `throttled` and `recipient` of `status-updated` are nullable in the payload types, in `ReceiveMessageInput` and `RecordStatusInput`, and in the results of `readWhatsappMessagePii`, `readWhatsappThrottledPii` and `readWhatsappStatusPii`, which also return the new `fromUserId`, `sharedPhone` and `recipientUserId`. The new payload fields are encrypted like the phone number and default to null when parsing events stored earlier; stored events are not rewritten.
affects: readWhatsappMessagePii, readWhatsappStatusPii, readWhatsappThrottledPii, MessageReceivedPayload, StatusUpdatedPayload, ThrottledPayload
migration: Handle `from === null` (and `recipient === null`) in code that reads these events or payload types and use `fromUserId` (or `recipientUserId`) to identify the sender, for example as the key of a conversation. Answer such a sender with `toUserId` instead of `to`. Code that only compiles against `from: string` needs a null check. A closed list of message types needs the new `contact_shared`. An app that records event schemas in its migrations runs `kumiko schema generate <name> --accept-event-schemas`; events stored earlier stay readable.
-->

<!-- kumiko-changes
feature: channel-whatsapp
type: improvement
title: WhatsApp sends to a user id and asks for the phone number
detail: Every send of the WhatsApp client takes either `to` (phone) or `toUserId` (business-scoped user id), never both; an invalid user id is `invalid_recipient`. The new `requestContactInfo` asks a recipient to share their number; the answer arrives as the new message type `contact_shared` with `sharedPhone`, only when the sender used the request button, and a forwarded contact card stays `other`. The per-sender limit also counts senders known only by user id. The in-memory Meta test double builds messages with a user id only and shared contacts (`metaContactMessage`), and statuses with `recipientUserId`.
-->
