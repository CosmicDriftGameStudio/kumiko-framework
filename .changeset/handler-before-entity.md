---
"@cosmicdrift/kumiko-framework": patch
---

A handler registered before its entity runs the hooks of that entity.

<!-- kumiko-changes
feature: framework
type: fix
title: Hooks of an entity also run for handlers registered before it
detail: `r.queryHandler({ name: "note:get" })` above `r.entity(note)` was not counted to `note`, so hooks with `target: { allOf: note }` were skipped without a message; a postQuery hook that hides rows did not hide them. The order inside `defineFeature` no longer matters.
migration: None. A hook that was skipped before runs now.
-->
