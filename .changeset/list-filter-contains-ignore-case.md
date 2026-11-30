---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

Entity list queries accept the filter op `containsIgnoreCase`.

<!-- kumiko-changes
feature: framework
type: improvement
title: Case-insensitive contains filter for entity lists
detail: `{ field, op: "containsIgnoreCase", value }` in `filter` or `filters` matches rows whose text field contains the value, ignoring case; LIKE wildcards in the value match literally. Non-text fields match nothing, and encrypted, personal or secret fields are rejected like every other non-equality op.
-->
