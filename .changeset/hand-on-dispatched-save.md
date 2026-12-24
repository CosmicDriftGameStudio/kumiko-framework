---
"@cosmicdrift/kumiko-framework": patch
---

A handler can return the result of the write it dispatched when the saved entity has file fields.

<!-- kumiko-changes
feature: framework
type: fix
title: A handler can return the result of a dispatched save with files
detail: `return ctx.dispatch.writeAs(user, "app:write:note:create", payload)` in a feature with `r.systemScope()` answered 500 when the saved entity has file fields, because the files were settled a second time on the closed database of the outer handler. A handler without systemScope answered 400 for a file from an anonymous upload, because the claim in its handle was already used up. The files are settled once now; a handler without systemScope still checks them for its own caller.
migration: None. A handler that returned `{ isSuccess: true, data: {} }` instead may return the result.
-->
