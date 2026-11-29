---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
---

Notifications can go to the members of a tenant that hold given roles.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Notify tenant members by role
detail: `ctx.notify` takes `to: { tenant, roles?: string[] }`. With `roles`, only members holding at least one of them are reached; without it every member, as before. An empty `roles` array throws instead of sending to nobody. The default `tenant:query:resolve-user-ids` filters the tenant's memberships by role via a new optional `roles` payload field; roles work only with that standard query; with a custom `tenantUserIdsQuery`, `roles` throws instead of mailing everyone.
-->
