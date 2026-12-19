---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The "Notifications" page shows only the switches a person really receives, says the settings apply only to them, and the sender-name help no longer uses a property-management example.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Notification settings show only what the person receives
detail: A notification catalog entry takes `recipientRoles: ["TenantAdmin"]`: only members holding one of these roles in an administration see the switch there, so a member without the role no longer gets a switch that changes nothing. `delivery:query:opted-in-user-ids` lists only these members too. Who gets a notify call still follows its `to`, and the team page and the write handlers are unchanged. A person in two administrations sees a category only for those where a role matches, and a choice is never written for the others. An empty list, a role no handler declares, `audience` next to it, `SystemAdmin` in it, entries of one category with different roles, or kind "security" fails at boot. A member for whom nothing is left reads a short sentence instead of an empty page. The phone app follows the same rules. A blocked address is still named for an administration without a row. The intro of the page now says the setting applies only to the person, and the help of the sender name uses a neutral example.
migration: None.
-->
