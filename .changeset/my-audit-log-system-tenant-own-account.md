---
"@cosmicdrift/kumiko-bundled-features": patch
---

The audit log of your own account shows the content of system-tenant events only for your own user account, no longer for other tenant-agnostic aggregates you once changed as SystemAdmin.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: my-audit-log masks foreign system-tenant aggregates
detail: Events on the system tenant keep their payload and aggregate id only when the aggregate is the caller's own user account. Other system-tenant aggregates the caller changed (for example another user's account or a passkey) show only type and time, as events of former tenants do.
-->
