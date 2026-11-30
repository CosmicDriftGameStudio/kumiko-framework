---
"@cosmicdrift/kumiko-bundled-features": patch
---

A delivered file is identified by connector and SHA-256, not by path. The same content under a new path stores no bytes and no second created event: the existing item moves to the new path and its folders. A satellite whose source folder moved no longer uploads everything again and fills the storage quota. The `merge-duplicate-items` job collapses items older versions stored once per path. Apps regenerate their schema migration (`bun kumiko-schema generate`) for the new index on `connectorId` and `sha256`.

<!-- kumiko-changes
feature: connectors
type: fix
title: connector items are keyed by connector and hash; a new path moves the item instead of storing it again
detail: Receiving a file whose connector and SHA-256 already exist answers `200 duplicate`, writes no bytes and no created event, and moves the existing item to the delivered path (the folder chain is created, the folder tree follows). Item ids no longer contain the path; older streams keep theirs. The per-tenant job `merge-duplicate-items` (runs once on boot, and as `merge-duplicate-items-rerun` on demand) keeps the oldest item per connector and hash, gives it the newest item's path and deletes the others with their bytes, which frees the quota; items in folders being deleted are left alone and the run logs only counts. The inbound-item entity gains an index on `connectorId` and `sha256`: apps regenerate their schema migration with `bun kumiko-schema generate`.
-->
