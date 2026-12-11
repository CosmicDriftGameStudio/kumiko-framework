---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

Rebuild reports column drift for projections on tables without an entity, an update event no longer keeps the old value of a secret field in `previous`, and `ctx.db.advisoryXactLockByKey` locks a verbatim key across tenants.

<!-- kumiko-changes
feature: framework
type: fix
title: Update and restore events leave secret fields out of previous
detail: An update that changes or removes a field with find "secret" (internal property sensitive) no longer stores the old value, even encrypted, in the previous section of the update event. The new value in changes is unchanged. A restore likewise no longer stores secret fields in previous. Events written before this change keep their previous section; ordinary fields stay in previous as before.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Rebuild column-drift check for projections without an entity
detail: rebuildProjection runs the live-versus-replay column comparison for every projection whose table has an id column, not only entity tables. RebuildResult.columnDriftNote names the likely cause, including event-id versus commit order when several streams feed the table, or says the check was skipped for a table without an id column.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: TenantDb.advisoryXactLockByKey
detail: ctx.db.advisoryXactLockByKey(namespace, key) takes a transaction-scoped advisory lock on the key as given, without the handle's tenant prefix and without an unsafeRaw grant, for locks that must be shared across tenants.
-->
