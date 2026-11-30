---
"@cosmicdrift/kumiko-bundled-features": patch
---

A late touch of a storage refusal can no longer set the storage-full flag after a newer acceptance. The device row now remembers when the last acceptance was decided. Apps regenerate their schema migration (`bun kumiko-schema generate`) for the new nullable `quotaAcceptedAt` column.

<!-- kumiko-changes
feature: connectors
type: fix
title: storage-full flag follows the last upload decision in any touch order
detail: The device entity gains a nullable `quotaAcceptedAt` timestamp. Acceptances stamp it forward only, and a refusal sets the storage-full flag only when it was decided after the last acceptance, so out-of-order touches end in the state of the last decision. Apps regenerate their schema migration with `bun kumiko-schema generate`.
-->
