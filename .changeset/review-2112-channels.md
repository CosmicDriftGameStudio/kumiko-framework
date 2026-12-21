---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

Review fixes for the native outbox, the WhatsApp events, the Scaleway mail feedback webhook and the
migration generator.

<!-- kumiko-changes
feature: renderer
type: fix
title: The native outbox keeps sending after network failures
detail: An entry is listed as not sent only after 5 cut-off requests in a row. Earlier attempts without network no longer count.
-->

<!-- kumiko-changes
feature: channel-whatsapp
type: fix
title: The WhatsApp events no longer stop an app update
detail: The current form of `message-received`, `status-updated` and `throttled` is declared compatible with the earlier one.
migration: Events stored earlier lack `fromUserId`, `sharedPhone` and `recipientUserId`; the payload types now mark them optional. Treat a missing value like null, as the `readWhatsapp*Pii` readers do.
-->

<!-- kumiko-changes
feature: mail-feedback-scaleway
type: fix
title: A bulk send no longer runs into the webhook limit
detail: The route accepts 6000 instead of 600 requests per minute and sender address. New option `requestsPerMinutePerIp`.
-->

<!-- kumiko-changes
feature: delivery
type: improvement
title: Roll out fully before setting role defaults
detail: Pods on the previous version do not know the column `role` and apply a default for one role to every member. Generated migrations now point to CREATE INDEX CONCURRENTLY for an index on columns that already exist.
migration: Set notification defaults for a role only after all pods run the new version. On a large `store_delivery_attempts` table, create the new indexes whose columns already exist with CREATE INDEX CONCURRENTLY under the same names before applying the migration. An index on a column the same migration adds cannot be built beforehand and blocks writes while the migration runs.
-->
