---
"@cosmicdrift/kumiko-dev-server": minor
---

Apps below another git root no longer need a `prepare` script, scaffolded apps require Bun 1.4.5, and the server bundle error names the pin sources that are missing.

<!-- kumiko-changes
feature: dev-server
type: fix
title: Monorepo subfolder apps need no prepare script and the pin error names the missing sources
detail: `checkAppScripts` takes `atGitRoot` and does not require `prepare` below another git root, where `.husky` is not managed; `isAppAtGitRoot` is exported next to it. Scaffolded apps declare `engines.bun >=1.4.5`. A failed server build names only the pin sources that are not installed.
-->

<!-- kumiko-changes
feature: dev-server
type: breaking
title: The server bundle build fails for a runtime dependency without a version pin (since 0.427.0)
detail: A runtime dependency no source pins used to get the range "*"; since 0.427.0 the build stops and names every package without a pin, which that release listed only as a fix. The pin sources are the installed @cosmicdrift/kumiko-framework and @cosmicdrift/kumiko-bundled-features and the app's package.json. sharp and @node-rs/argon2 are always runtime externals and only bundled-features pins them, so an app without @cosmicdrift/kumiko-bundled-features fails even when it imports neither. A package named in `kumiko.extraRuntimeExternals` that the app lists only transitively or in devDependencies fails the same way.
migration: Declare every package the build names in `dependencies` of the app's package.json, including each package of `kumiko.extraRuntimeExternals`, and add sharp and @node-rs/argon2 if the app does not depend on @cosmicdrift/kumiko-bundled-features.
affects: all
-->
