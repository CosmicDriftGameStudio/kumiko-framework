---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Notification settings, push test and unsubscribe plan agree across tenants: a membership whose tenant row cannot be read no longer counts as active, the team overview counts mails a member switched off before the categories existed, the test alarm reply leaves out devices of tenants that cannot receive it and an answer is refused unless the test was accepted, the unsubscribe plan reports "already off" only when every notification of the topic is off, and a partly failed unsubscribe offers the undo of the tenants already written. The device list text no longer promises that signing out reaches both administrations for phones without notifications.

<!-- kumiko-changes
feature: delivery
type: fix
title: Consistent tenant and topic handling in settings, push test and unsubscribe
detail: activeMemberTenantIds and activeMembershipsOf exclude memberships without a readable tenant row. delivery:query:team-notification-settings loads the email and wildcard channels and counts a member as deviating through hasOwnCategoryChoice. delivery:query:unsubscribe-plan reports already-off only when every notification of the category that allows the channel is off. A partly failed unsubscribe page (status 500) carries a resubscribe token for the tenants already written. channel-push:write:send-test leaves out devices of tenants outside activeMemberTenantIds and channel-push:write:answer-test requires lastTestOutcome accepted. OwnLiveSession and OwnDevice carry tenantId.
migration: none
-->
