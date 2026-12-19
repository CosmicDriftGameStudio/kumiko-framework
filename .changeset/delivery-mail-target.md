---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Single mails open the app with one button, and "Deliveries" shows which record an undeliverable mail concerns.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Open in the app from a mail, what a mail concerns in the delivery log
detail: The delivery option `collectedMailLinkFor` is now `notificationLinkFor` and also builds the button "Open in the app" of a single catalog mail to a person with an account (below the text, above the reason; the plain text version gets a line). A `data.url` wins, a mail that already links the address gets no second button, security mails and mails to an address without an account get none. The new option `notificationSubjectFor(target, { tenantId, db })` names the record a notification is about: the attempt stores the `screenId` and `entityId` of `data.target` (never text or filter), "Deliveries" shows "Concerns: <name>" in the column "Note" and the proof page has the field "Concerns", linked through `notificationLinkFor`. At most one call per target and page, with a database limited to that row's administration.
migration: Rename the option `collectedMailLinkFor` to `notificationLinkFor` and the type `CollectedMailLinkFor` to `NotificationLinkFor`. Run `kumiko schema generate <name> --accept-event-schemas`: it adds the columns `target_screen_id` and `target_entity_id` of `store_delivery_attempts` and records the new optional fields of the event `delivery:event:attempt` (stored events still fit); without the flag `kumiko schema validate` reports event schema drift.
-->
