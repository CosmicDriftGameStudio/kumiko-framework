---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Delivery answers what a settings screen draws: own and team overview per category, `setPreference` for all memberships, and an unsubscribe page that names where it applies.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Notification settings overviews, all memberships, unsubscribe that tells where it applied
detail: `delivery:query:notification-settings` returns per category kind, allowed channels, the own and the effective value per membership of the signed-in person, whether a team default locks it and who set it (display name only); security categories come as their own group. `delivery:query:team-notification-settings` (admin, own tenant only) returns per category the default, the lock, the member count and up to 100 people who chose otherwise plus the total. `setPreference` takes `scope: "current" | "all-memberships"`; with all-memberships each own membership is written on its own and a tenant with a stronger locked default is reported, not written. The unsubscribe link of a notification with a catalog entry unsubscribes in every membership where the default is not locked, the page names where it works and where not and shows the address masked; with a locked default it answers `locked` instead of success (one-click still answers 200). The link switches off the whole topic (`category:<id>`, stronger single rows set to never) and the undo page restores the earlier values signed in its token; who had no choice of their own follows the team default again (`mode: "default"` on `setPreference` takes a choice back); "keep" changes nothing. Catalog mails to a person carry a footer reason (chose immediate, 15 minutes unread, or locked default with the setter) with the topic unsubscribe link; `unsubscribeLinks.settingsUrl` adds the settings link, there is none without it. A choice for a whole category also replaces the person's earlier choices for its single notifications. The link of a notification nobody can switch off answers that the mails keep coming. Catalog messages are always written in the recipient's own language (user locale, then the call, the tenant, the app default), also when the template declares no context parameter. `@cosmicdrift/kumiko-types/notification-settings` holds the answer types and rules the web and native masks share. Boot fails when a catalog category has no `delivery.category.<id>.label` and `.hint` text.
migration: Add the migration that creates `read_notification_policies` and adds `only_unread` and `follows_default` to `read_notification_preferences` and `notify_call_id` to `in_app_messages`. `kumiko-schema generate` reports a changed payload of `delivery:event:attempt`: only new skip reasons were added and stored events still fit, so run it with `--accept-event-schemas`. Every app whose features declare a catalog category must define `delivery.category.<id>.label` and `.hint` through `r.translations`; the bundled categories already have them in en, de, es, fr and it.
-->
