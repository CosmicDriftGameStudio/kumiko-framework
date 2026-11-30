---
"@cosmicdrift/kumiko-dev-server": patch
---

`kumiko sync-managed` and `kumiko check managed` skip `.github/workflows` and `.husky` for an app below another repo's git root.

<!-- kumiko-changes
feature: dev-server
type: fix
title: sync-managed leaves out .github and .husky in a monorepo subfolder
detail: Git and GitHub read `.husky` and `.github` only at the repo root. An app in a monorepo subfolder (a `.git` above the app, none in it) no longer gets those files written by `kumiko sync-managed --write`, and `kumiko check managed` no longer reports them missing. `kumiko new app` still writes them, also inside a parent checkout. Delete `.github/workflows` and `.husky/pre-push` that an earlier sync wrote into such an app folder; nothing reads them there.
-->
