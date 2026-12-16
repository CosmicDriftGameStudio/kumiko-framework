---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

TenantDb.advisoryXactLockByKey refuses a key that does not start with the handle's own tenant id when the handle is bound to a tenant. System handles keep taking any key.

<!-- kumiko-changes
feature: db
type: fix
title: A tenant-bound handle may only take advisory locks of its own tenant
detail: TenantDb.advisoryXactLockByKey refuses a key that does not start with the handle's own tenant id when the handle is bound to a tenant. System handles keep taking any key.
affects: advisoryXactLockByKey
migration: none
-->
