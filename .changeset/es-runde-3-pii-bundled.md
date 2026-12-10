---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

In-app message texts are stored encrypted under the user's key and deleted after 12 months, waitlist entries and tenant invitations get a 12-month default retention, the pairing request keeps only the IPv4 /24, and custom fields and ledger narrations carry a no-personal-data notice.

<!-- kumiko-changes
feature: channel-in-app
type: fix
title: In-app message title, body and data are encrypted and expire after 12 months
detail: channel-in-app encrypts title, body and data of every new in_app_messages row with the recipient's user key; the inbox query and the user-data export decrypt them, and forgetting the user makes them unreadable. The daily job delete-expired-messages removes rows older than 12 months per tenant.
migration: No schema change. Rows written before the upgrade keep plaintext title, body and data and are read as before; they are not re-encrypted and stay in plaintext until the 12-month job deletes them (up to 12 months). Needs a wired subject KMS; without one (local dev with allowPlaintextPii) texts stay plaintext.
-->

<!-- kumiko-changes
feature: connectors
type: fix
title: Device pairing request stores the IPv4 /24
detail: requestIp of a pairing request is cut to the network prefix for IPv4 (203.0.113.0/24) like IPv6 (/64); IPv4-mapped IPv6 addresses too. Loopback addresses stay whole. The confirm step shows the prefix. The rate limit is unaffected, it uses the full address.
migration: Pending requests created before the upgrade keep their full IPv4 address until they are redeemed or swept; no action needed.
-->

<!-- kumiko-changes
feature: waitlist
type: fix
title: Waitlist entries are deleted after 12 months by default
detail: Without the retention option, createWaitlistFeature now declares keepFor "12m" counted from createdAt with hardDelete (was: no retention). Pass retention: { keepFor } to change it. The data-retention feature must be mounted for the cleanup job to run.
migration: Existing entries older than 12 months are deleted by the next data-retention run once the app is upgraded. Export or purge entries you still need first, or set retention: { keepFor } to a longer period.
-->

<!-- kumiko-changes
feature: tenant
type: fix
title: Tenant invitations are deleted 12 months after their last change
detail: The tenant-invitation entity declares retention keepFor "12m", strategy hardDelete, reference updatedAt, so cancelled, expired and accepted invitations and their encrypted email address no longer stay forever. Tenant or preset overrides of the data-retention feature apply as for any entity.
migration: Existing invitations not changed for 12 months are deleted by the next data-retention run after the upgrade. Mount the data-retention feature to run the cleanup.
-->

<!-- kumiko-changes
feature: custom-fields
type: improvement
title: Notice that custom field values are stored unencrypted
detail: The define and update handlers for custom field definitions carry the description "Keine Personendaten eintragen. Die Werte werden unverschlüsselt gespeichert." in en, de, es, fr and it, and the feature description says values are plaintext in the event log. Values remain plaintext.
-->

<!-- kumiko-changes
feature: ledger
type: improvement
title: Ledger narration is marked as plaintext business data
detail: The description fields of transaction and schedule carry the field description "Do not enter personal data." and the feature description explains that narrations stay plaintext because of statutory retention.
-->
