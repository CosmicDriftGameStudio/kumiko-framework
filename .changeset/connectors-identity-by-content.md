---
"@cosmicdrift/kumiko-bundled-features": patch
---

A delivered file is identified by connector and SHA-256, not by path. The same content under a new path stores no bytes and no second created event: the existing item moves to the new path and its folders. A satellite whose source folder moved no longer uploads everything again and fills the storage quota. A move arrives as an `inbound-item` updated event (`INBOUND_ITEM_UPDATED_EVENT`), so consumers that depend on the path react to it as well. Real copies of one file in two folders are now one item that shows the path delivered last. The `merge-duplicate-items` job collapses items older versions stored once per path. Apps regenerate their schema migration (`bun kumiko-schema generate`) for the new index on `connectorId` and `sha256`.

<!-- kumiko-changes
feature: connectors
type: fix
title: connector items are keyed by connector and hash; a new path moves the item instead of storing it again
detail: Receiving a file whose connector and SHA-256 already exist answers `200 duplicate`, writes no bytes and no created event, and moves the existing item to the delivered path (the folder chain is created, the folder tree follows). Item ids no longer contain the path; older streams keep theirs. The per-tenant job `merge-duplicate-items` (runs once on boot; a manual dispatch restarts it) keeps the oldest item per connector and hash, gives it the path of the most recently touched item and deletes the others with their bytes, which frees the quota; items in folders being deleted are left alone and the run logs only counts. A move is an `inbound-item.updated` event (`INBOUND_ITEM_UPDATED_EVENT`), not a second created one; consumers that depend on the path react to it and stay idempotent. Real copies of one file in two folders become one item showing the path delivered last; the merge job joins existing ones. The inbound-item entity gains an index on `connectorId` and `sha256`: apps regenerate their schema migration with `bun kumiko-schema generate`.
-->
