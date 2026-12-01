---
"@cosmicdrift/kumiko-bundled-features": patch
---

Connector inbound moves are version-checked and idempotent.

<!-- kumiko-changes
feature: connectors
type: fix
title: Inbound item moves and the duplicate merge no longer race
detail: Redelivery with sub-millisecond source times writes no update, the duplicate merge re-reads each group and moves only against the version it read, a vanished upload answers a retryable 409, and folders emptied by a move disappear from the tree.
-->
