---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A message that always goes out can name who receives it, so "Always arrives by email" no longer lists mails a person never gets.

<!-- kumiko-changes
feature: delivery
type: improvement
title: recipientRoles also for kind "security"
detail: A catalog entry of kind "security" takes `recipientRoles`, for example for plan and contract mails that only administrators receive. The "Notifications" page lists such a category under "Always arrives by email" only for members holding one of the roles in any of their administrations. Sending is unchanged: the mail still always goes to whoever the notify call names and cannot be switched off. Entries without `recipientRoles` are listed for everyone as before.
migration: None.
-->
