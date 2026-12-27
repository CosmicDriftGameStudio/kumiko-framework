---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

A feature can bring its own signed callback route with `r.signatureRoute`: `verify()` is required and runs before anything is written, and `systemDispatch.allow` names the only handlers the route may run. Unlike `r.httpRoute` it may sit under `/api` (fixed path, no `:param` or `*`), and the app mounts nothing. Booting fails when the method and path are already taken by another feature, an `r.httpRoute` or one of the app's `extraRoutes`.

<!-- kumiko-changes
feature: framework
type: improvement
title: Features bring their own signed callback routes
detail: r.signatureRoute registers a route for callbacks of other servers. verify() is its only authentication, it may dispatch only the handlers in systemDispatch.allow, and it is mounted together with the app's extraRoutes, without any wiring in the app.
-->
