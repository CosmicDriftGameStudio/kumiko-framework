---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A notification can declare a catalog entry (kind, category, channels, time to live) that delivery enforces, also when the queued job sends.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Notification catalog entry enforced at delivery
detail: `r.notification({ catalog: { kind, category, channels, timeToLiveMinutes } })` with kind `security`, `alarm`, `notice` or `marketing`. Only `security` overrides an opt-out or an address unsubscribe, whatever priority the caller sends; a channel missing from the entry is skipped (`channel_not_allowed`); a channel set to "off" needs the person's setting; marketing needs explicit consent for the name or the category. Preferences can be stored per category as `category:<id>` (exact name beats category beats wildcard); `setPreference` refuses unknown and security categories and switching off in-app for a notice. Before a queued send opens its content it checks again: expired (`expired`), recipient deleted (`recipient_deleted`), recipient left the tenant (`not_a_member`), opted out meanwhile (`preference_disabled`). The kill switch now also stops direct sends (`channel_disabled`), for every notification. The keys `mailSettingsUrl` and `mailFooterNote` are reserved: `notify()` drops them from the data of a caller or template. Boot fails on a malformed entry or one category under two kinds.
migration: None for notifications without `catalog`. Locale packages add `delivery.error.channel_not_allowed`, `.expired`, `.not_a_member` and `.recipient_deleted`; DELIVERY_SKIP_REASONS gains the same four values, so an exhaustive switch over it needs four more cases. Direct sends with a disabled channel are now skipped.
-->
