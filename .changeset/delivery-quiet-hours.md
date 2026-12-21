---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

A person can set quiet hours on the notification settings page, on web and native: notices and marketing wait until they end, alarms, security messages and critical ones arrive at once. A catalog push can carry own data fields that its push template returns under `pushData`.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Quiet hours per person, non-urgent messages wait until they end
detail: A signed-in person sets quiet hours on the notification settings page (web and native). Notifications of kind notice and marketing then wait on every channel except the in-app list and go out when the window ends, unless their time to live runs out first; switching the window off takes effect within 10 minutes. Alarms, security messages, critical priority and notifications without a catalog entry are sent at once. Without quiet hours nothing changes.
migration: New entity delivery-quiet-hours, run `kumiko-schema generate` and apply the migration. Test stacks that push delivery tables by hand also need deliveryQuietHoursTable.
-->

<!-- kumiko-changes
feature: channel-push
type: improvement
title: A catalog push carries the fields its push template returns under pushData
detail: templates.push returning { title, body, target, pushData: { screen, id } } hands those fields to the transport and into the push payload next to target. Other fields still stay on the server.
migration: None.
-->
