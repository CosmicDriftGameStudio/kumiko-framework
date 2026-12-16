---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-types": patch
---

TenantDb.advisoryXactLockByKey refuses a key that does not start with the handle's own tenant id when the handle is bound to a tenant. System handles keep taking any key.

<!-- kumiko-changes
feature: framework
type: breaking
title: A tenant-bound handle may only take advisory locks of its own tenant
detail: TenantDb.advisoryXactLockByKey refuses a key that does not start with the handle's own tenant id when the handle is bound to a tenant. System handles keep taking any key.
affects: advisoryXactLockByKey
migration: Calls of `advisoryXactLockByKey` on a tenant-bound handle build the key from the handle's own tenant id as prefix; a lock that spans tenants is taken on a system handle.
-->
