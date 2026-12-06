---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
---

A SystemAdmin can invite with the global role SystemAdmin from the members screen; the invitee receives it on accepting.

<!-- kumiko-changes
feature: tenant
type: improvement
title: SystemAdmin can invite a platform admin from the members screen
detail: invite-create takes an optional globalRoles list, accepted only from a SystemAdmin caller (403 otherwise). The members screen gets a SystemAdmin-only "Invite platform admin" drawer.
-->
