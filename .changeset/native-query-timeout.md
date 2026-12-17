---
"@cosmicdrift/kumiko-renderer": patch
---

Native queries end after 20 seconds without an answer, so pages show their error and "Try again".

<!-- kumiko-changes
feature: renderer
type: fix
title: A hanging server no longer keeps native pages loading forever
detail: The native app's queries (`/api/query`, `/api/query-batch`) end as a network error after 20 seconds without an answer, and lists and detail pages show their error text with "Try again". Writes, `/api/batch`, files and the live stream keep no time limit, and a caller's own abort signal still cancels as before.
migration: None.
-->
