---
"@cosmicdrift/kumiko-framework": patch
---

Reads no longer fail with "cached plan must not change result type" when a deploy adds a column while the previous version still serves requests.

<!-- kumiko-changes
feature: framework-db
type: fix
title: Concurrent reads survive a column added by a rolling deploy
detail: Bun.SQL replans a lone statement after DDL from another connection, but surfaces SQLSTATE 0A000 when several statements run on the connection at once. Pooled reads (unsafeReadRetrying and the helpers on it) now retry that error like a closed connection. Reads inside a transaction are not retried, because Postgres has already aborted it.
migration: None.
-->
