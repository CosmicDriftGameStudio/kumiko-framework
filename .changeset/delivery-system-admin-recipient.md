---
"@cosmicdrift/kumiko-bundled-features": patch
---

Catalog notifications to active SystemAdmins in the system tenant are no longer skipped as not_a_member.

<!-- kumiko-changes
feature: delivery
type: fix
title: Platform notifications reach SystemAdmins without a system-tenant membership
detail: A catalog notification sent in the system tenant (such as the helpdesk "new request" mail) was dropped as not_a_member when the active SystemAdmin was only a member of another tenant. The send job now accepts active SystemAdmins as recipients in the system tenant; every other recipient still needs an active membership.
-->
