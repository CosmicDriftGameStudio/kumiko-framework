---
"@cosmicdrift/kumiko-framework": patch
---

A handler named `entity:verb` that is registered before its entity counts as a handler of that entity: its hooks, its transition rules and its live signals apply.

<!-- kumiko-changes
feature: framework
type: fix
title: Hooks of an entity also run for handlers registered before it
detail: `r.queryHandler({ name: "note:get" })` above `r.entity(note)` was not counted to `note`, so hooks with `target: { allOf: note }` were skipped without a message; a postQuery hook that hides rows did not hide them. The same handlers also missed the entity's transition check, the preSave hooks of extensions and the live signals for the roles of the query. For names of the form `entity:verb` the order inside `defineFeature` no longer matters.
migration: None. A hook that was skipped before runs now, and a write that breaks the entity's `transitions` is rejected.
-->
