---
"@cosmicdrift/kumiko-dev-server": patch
---

Monorepo apps get the framework's runtime pins from a hoisted `node_modules`, a missing pin fails the server build instead of writing `*`, and scoped overrides in the seed `bun.lock` no longer abort the build.

<!-- kumiko-changes
feature: dev-server
type: fix
title: Server bundle pins runtime dependencies in hoisted monorepos and accepts scoped overrides
detail: `buildServerBundle` now walks up from the app to find the installed `@cosmicdrift/kumiko-framework` and `kumiko-bundled-features`, so Bun monorepo apps get the framework's pins (for example bullmq 5.x). A runtime dependency without any pin aborts the build with all missing names instead of being written as `*`; an app where `@cosmicdrift/kumiko-bundled-features` cannot be found must declare `sharp` and `@node-rs/argon2` itself. The server lockfile writer accepts scoped overrides such as `"xcode": { "uuid": "11.1.1" }` and carries them into the server package, so apps no longer strip them from `bun.lock` before building.
-->
