---
"@cosmicdrift/kumiko-framework": patch
---

Entity hooks run once when a handler returns the result of the write it dispatched.

<!-- kumiko-changes
feature: framework
type: fix
title: A handed-on save or delete runs the hooks of its entity once
detail: `return ctx.dispatch.write("app:write:note:create", payload)` ran the postSave, preDelete and postDelete hooks of `note` twice, once for each handler, so a notification hook sent two messages. They now run once, as the user of the dispatched write. Hooks that target the outer handler still run.
migration: None. Remove a guard against the second run where a hook has one.
-->
