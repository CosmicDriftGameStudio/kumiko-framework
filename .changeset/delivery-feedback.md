---
"@cosmicdrift/kumiko-bundled-features": minor
---

Delivery records mail provider feedback on the attempt, blocks bounced addresses per tenant, finds attempts by address and can hold and release queued sending.

<!-- kumiko-changes
feature: delivery
type: breaking
title: Mail feedback, address block, address search and delivery hold
detail: Mails carry an X-Kumiko-Attempt header; a provider report (delivered, undeliverable, mailbox full, spam) is recorded on the attempt via delivery:write:record-mail-feedback. Undeliverable addresses are blocked per tenant (security mails still go out, at most 3 per day). The log filters by address hash, channel, recipient and time; delivery:write:look-up-address turns an address into its hash. SystemAdmins can hold queued sending per tenant, channel or notification type and release it with send or discard. The notification settings on the web and in the native app tell a person when mails to their own address came back (emailBlocked per tenant in delivery:query:notification-settings).
affects: createDeliveryFeature
migration: Apps that mount delivery run `kumiko-schema generate` and ship the migration that adds the nullable column `address_hash` to `store_delivery_attempts` and the new tables `read_notification_address_blocks` and `read_delivery_holds`. Nothing else to change; provider feedback stays off until a route such as mail-feedback-scaleway is mounted.
-->
