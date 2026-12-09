---
"@cosmicdrift/kumiko-framework": patch
---

Live projections on entity events get the stored event, and a recreate migration queues its rebuild in its own transaction.

<!-- kumiko-changes
feature: framework
type: fix
title: Live r.projection on entity events sees the stored event, like a rebuild
detail: The executor projected a plaintext echo without sensitive fields on create, update, restore, delete and forget, while a rebuild replays the stored event with PII ciphertext and sensitive fields. Projections now get the stored event on both paths; only hooks and the response keep the plaintext echo. A recreate migration with a rebuild marker now writes kumiko_pending_rebuilds in the same transaction as its _kumiko_migrations row (also for the dev CLI without features), a rebuild marker that exists but cannot be read now throws, the projection rebuild lifts the statement_timeout for its transaction, and seed migrations hold their advisory lock on a sibling pool without timeouts.
migration: A custom r.projection that reads a personal, encrypted or sensitive field from an entity event payload now receives ciphertext for pii and encrypted fields and the sensitive field itself, exactly as a rebuild always did. Decrypt in the apply or stop copying the field into the projection table. A hand-edited or broken NNNN_*.rebuild.json now fails the migration run instead of being ignored.
-->
