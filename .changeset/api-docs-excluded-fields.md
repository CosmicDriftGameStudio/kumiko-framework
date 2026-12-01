---
"@cosmicdrift/kumiko-bundled-features": patch
---

Generated API docs leave out fields a handler excludes.

<!-- kumiko-changes
feature: agent-tools
type: fix
title: API docs leave out fields a handler excludes
detail: A field named in `excludeFields` is no longer a row of type `any` in the field table and no longer part of the example payload, which the handler rejected. A nullable type names `null` once. Run `bun kumiko api-docs` after the upgrade.
-->
