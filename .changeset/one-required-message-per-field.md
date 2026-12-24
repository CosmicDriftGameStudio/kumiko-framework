---
"@cosmicdrift/kumiko-renderer": patch
---

A cleared required field in `RenderEdit` shows one error instead of two when the caller passes its own `schema` with a rule for the same field.

<!-- kumiko-changes
feature: renderer
type: fix
title: One message for a cleared required field
detail: RenderEdit runs its field-derived required checks next to a caller schema and showed the messages of both at the field. When both report the same field, only the field-derived message shows now. Rules of the caller for other fields, and for a filled field, are unchanged.
migration: None.
-->
