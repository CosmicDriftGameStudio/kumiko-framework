---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-dev-server": patch
---

A feature can check what only the running server has, above all credentials, with `r.startCheck`: every entrypoint and the dev server run it before they start, `validateBoot` and `kumiko check` do not.

<!-- kumiko-changes
feature: framework
type: improvement
title: Features check their credentials when the server starts
detail: r.startCheck(fn) runs when a server process starts, with or without a job runner; a throw aborts the start. validateBoot, kumiko check and schema runs never call it, so they need no secrets. A test stack does not run it either.
-->
