---
"@cosmicdrift/kumiko-framework": patch
---

A systemScope handler can return the result of the write it dispatched.

<!-- kumiko-changes
feature: framework
type: fix
title: A systemScope handler can return the result of a dispatched save
detail: `return ctx.dispatch.writeAs(user, "app:write:note:create", payload)` in a feature with `r.systemScope()` answered 500 when the saved entity has file fields, because the files were settled a second time on the closed database of the outer handler. They are settled once now.
migration: None. A handler that returned `{ isSuccess: true, data: {} }` instead may return the result.
-->
