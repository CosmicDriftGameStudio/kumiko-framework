---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Mail choice "collected": a person (or a team default) can have notices arrive twice a day in one email per workspace instead of one by one. Marketing mails, mail-only notices, urgent mail, alarms and security mails are never collected. A line takes title and text from the notification's own mail template and never from the in-app list: `templates.email` as it returns them (no title: the name of its kind, no text: none), `template`/`localizedTemplate` only `data.title` when `variables` declares `title` and `data.body` when it declares `body`; only a type without any mail template uses the in-app wording, then the call; the link always comes from `data.url` or `data.target`. The collection job also runs for the platform tenant. The settings data carries `collectedMail` with `hours`, `nextAtByTenant`, `lastAtByTenant` and `timeZoneByTenant`; `collectedWhenText` of `@cosmicdrift/kumiko-types` words such a time. The delivery log rows carry `collectedNextAt`, `collectedTimeZone` and `collectedCount`. The `unsubscribe` option of `runProdApp` and `runDevApp` takes a `settingsUrl`, the address the footer link "change notification settings" points at. Job handlers read the app's default locale as `ctx.defaultLocale`. An app without a mail renderer (`renderer-mail-html`) does not offer the choice and still boots: `r.notification({ optionalTemplate: true })` marks a mail template a feature works without.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Collected email for notices
detail: DeliveryMode gains "collected" (strength: never, collected, when-unread, immediate). set-preference and set-policy accept it only for the email of notices that also have another channel, with a lifetime of at least the largest gap between the collection times plus two hours (typed error collected_not_possible otherwise; marketing and mail-only notices never); critical priority, alarms and security mails ignore it and go out at once. The send job stores the sealed message in the event-less table store_delivery_collected_items and logs the attempt as queued with code collected. The quarter-hourly job delivery:collected-mail (per tenant) sends, at 9:00 and 15:00 in the tenant zone (option collectedMailHours), one mail per person with the type delivery:collected-mail; every item is re-checked first (expired, withdrawn, read, not a member, switched to never, operator hold, unsubscribed address). Each included attempt ends as skipped with reason collected_into and collectedIntoAttemptId, which the log query returns together with the status of the collected mail. Deleting a person or a tenant removes waiting items.
migration: Apps that mount delivery run `kumiko-schema generate` and ship the migration that adds the table `store_delivery_collected_items`, the column `collected` to `read_notification_preferences` and `collected_into_attempt_id` to `store_delivery_attempts`, plus the index `store_delivery_attempts_tenant_id_collected_into_idx`. Code that builds NotificationPreferenceRow or SettingsCategory by hand adds `collected` and `collectedChannels`.
-->
