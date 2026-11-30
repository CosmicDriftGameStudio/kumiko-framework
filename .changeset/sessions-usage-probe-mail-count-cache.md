---
"@cosmicdrift/kumiko-bundled-features": patch
---

The sessions usage probe caches its mail count for 60 seconds, so a polling sibling app no longer triggers a cross-tenant scan of the delivery attempts on every call.

<!-- kumiko-changes
feature: sessions
type: fix
title: usage probe caches the monthly mail count for 60 seconds
detail: The mail count scans `store_delivery_attempts` across all tenants and no index leads with `created_at`. The handler now keeps the count per process for 60 seconds, measured on the request clock. The month start uses the same clock.
-->
