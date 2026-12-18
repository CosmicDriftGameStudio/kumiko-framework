---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Mail choice "collected": a person (or a team default) can have notices and marketing mails arrive twice a day in one email per workspace instead of one by one. Urgent mail, alarms and security mails are never collected.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Collected email for notices and marketing mails
detail: DeliveryMode gains "collected" (strength: never, collected, when-unread, immediate). set-preference and set-policy accept it only for email of notices and marketing with a lifetime of at least 24 hours (typed error collected_not_possible otherwise); critical priority, alarms and security mails ignore it and go out at once. The send job stores the sealed message in the event-less table store_delivery_collected_items and logs the attempt as queued with code collected. The hourly job delivery:collected-mail (per tenant) sends, at 9:00 and 15:00 in the tenant zone (option collectedMailHours), one mail per person with the type delivery:collected-mail; every item is re-checked first (expired, withdrawn, read, not a member, switched to never). Each included attempt ends as skipped with reason collected_into and collectedIntoAttemptId, which the log query returns together with the status of the collected mail. Deleting a person or a tenant removes waiting items.
affects: createDeliveryFeature
migration: Apps that mount delivery run `kumiko-schema generate` and ship the migration that adds the table `store_delivery_collected_items`, the column `collected` to `read_notification_preferences` and `collected_into_attempt_id` to `store_delivery_attempts`. Code that builds NotificationPreferenceRow or SettingsCategory by hand adds `collected` and `collectedChannels`.
-->
