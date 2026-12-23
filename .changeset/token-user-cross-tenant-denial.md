---
"@cosmicdrift/kumiko-framework": patch
---

A token user outside a request gets a denial instead of an internal error from a handler with crossTenantReads.

<!-- kumiko-changes
feature: framework
type: fix
title: crossTenantReads answers a token user with access_denied everywhere
detail: A handler with the `crossTenantReads` grant refused a token user that was dispatched outside a request (a job, a script) with an internal error about a missing database. It now throws the same `access_denied` with reason `token_session_tenant_bound` as over HTTP.
migration: None.
-->
